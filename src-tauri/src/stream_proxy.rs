//! LocalStreamProxy — TubeOra's 127.0.0.1 stream server.
//!
//! Two modes:
//! - `/stream/{token}` — range-forwarding proxy for a single upstream URL
//!   (progressive streams, audio-only/video-only streams, HLS manifests).
//! - `/mux/{token}` — remuxes separate video-only + audio-only streams on
//!   the fly with ffmpeg (`-c copy`, fragmented MP4) so a plain HTML5
//!   `<video>` can play it.
//!
//! The frontend only ever sees tokenised 127.0.0.1 URLs.

use std::collections::{HashMap, VecDeque};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

use futures::StreamExt;
use reqwest::header::{CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, RANGE};
use reqwest::Client;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, RwLock};

const MAX_ENTRIES: usize = 512;
const INITIAL_CHUNK: u64 = 4 * 1024 * 1024;
const MIN_CHUNK: u64 = 64 * 1024;

#[derive(Clone)]
struct StreamMeta {
    total: u64,
    content_type: String,
}

#[derive(Clone)]
enum Entry {
    Direct(String),
    Mux {
        video: String,
        audio: String,
        start_secs: f64,
    },
    Hls(String),
}

#[derive(Default)]
struct EntryStore {
    map: HashMap<String, Entry>,
    meta: HashMap<String, StreamMeta>,
    direct_tokens: HashMap<String, String>,
    order: VecDeque<String>,
}

impl EntryStore {
    fn insert(&mut self, token: String, entry: Entry) {
        if let Entry::Direct(ref url) = entry {
            self.direct_tokens.insert(url.clone(), token.clone());
        }
        if !self.map.contains_key(&token) {
            while self.order.len() >= MAX_ENTRIES {
                if let Some(oldest) = self.order.pop_front() {
                    if let Some(Entry::Direct(old_u)) = self.map.remove(&oldest) {
                        self.direct_tokens.remove(&old_u);
                    }
                    self.meta.remove(&oldest);
                }
            }
            self.order.push_back(token.clone());
        }
        self.map.insert(token, entry);
    }

    fn get(&self, token: &str) -> Option<Entry> {
        self.map.get(token).cloned()
    }

    fn get_meta(&self, token: &str) -> Option<StreamMeta> {
        self.meta.get(token).cloned()
    }

    fn set_meta(&mut self, token: &str, meta: StreamMeta) {
        if self.map.contains_key(token) {
            self.meta.insert(token.to_string(), meta);
        }
    }

    fn token_for_direct(&self, url: &str) -> Option<String> {
        self.direct_tokens.get(url).cloned()
    }

    fn remove(&mut self, token: &str) {
        if let Some(Entry::Direct(u)) = self.map.remove(token) {
            self.direct_tokens.remove(&u);
        }
        self.meta.remove(token);
        self.order.retain(|t| t != token);
    }
}

#[derive(Clone)]
pub struct StreamProxy {
    port_tx: Arc<watch::Sender<u16>>,
    port_rx: watch::Receiver<u16>,
    entries: Arc<RwLock<EntryStore>>,
}

impl Default for StreamProxy {
    fn default() -> Self {
        let (port_tx, port_rx) = watch::channel(0u16);
        Self {
            port_tx: Arc::new(port_tx),
            port_rx,
            entries: Arc::new(RwLock::new(EntryStore::default())),
        }
    }
}

static TOKEN_SEQ: AtomicU64 = AtomicU64::new(1);

pub const UPSTREAM_UA: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

pub fn has_ffmpeg() -> bool {
    static FFMPEG_OK: OnceLock<bool> = OnceLock::new();
    *FFMPEG_OK.get_or_init(|| {
        std::process::Command::new("ffmpeg")
            .arg("-version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    })
}

impl StreamProxy {
    pub async fn start(&self) -> std::io::Result<u16> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let port = listener.local_addr()?.port();
        let _ = self.port_tx.send(port);
        let entries = self.entries.clone();
        tokio::spawn(async move {
            // googlevideo 403s unknown agents (ffmpeg's default Lavf UA
            // fails); a browser UA returns 206.
            let client = Client::builder()
                .user_agent(UPSTREAM_UA)
                .connect_timeout(std::time::Duration::from_secs(10))
                .read_timeout(std::time::Duration::from_secs(15))
                .build()
                .expect("reqwest client");
            loop {
                match listener.accept().await {
                    Ok((socket, _)) => {
                        let entries = entries.clone();
                        let client = client.clone();
                        tokio::spawn(async move {
                            let _ = handle(socket, entries, client, port).await;
                        });
                    }
                    Err(_) => break,
                }
            }
        });
        Ok(port)
    }

    pub async fn port(&self) -> u16 {
        let mut rx = self.port_rx.clone();
        if *rx.borrow() != 0 {
            return *rx.borrow();
        }
        let _ = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            rx.wait_for(|&p| p != 0),
        )
        .await;
        let port = *rx.borrow();
        port
    }

    pub async fn url_for(&self, upstream: &str) -> String {
        if let Some(existing) = self.entries.read().await.token_for_direct(upstream) {
            let port = self.port().await;
            return format!("http://127.0.0.1:{port}/stream/{existing}");
        }
        let token = format!("s{}", TOKEN_SEQ.fetch_add(1, Ordering::Relaxed));
        self.entries
            .write()
            .await
            .insert(token.clone(), Entry::Direct(upstream.to_string()));
        let port = self.port().await;
        format!("http://127.0.0.1:{port}/stream/{token}")
    }

    pub async fn mux_url_for(&self, video: &str, audio: &str, start_secs: f64) -> String {
        let token = format!("m{}", TOKEN_SEQ.fetch_add(1, Ordering::Relaxed));
        self.entries.write().await.insert(
            token.clone(),
            Entry::Mux {
                video: video.to_string(),
                audio: audio.to_string(),
                start_secs: start_secs.max(0.0),
            },
        );
        let port = self.port().await;
        format!("http://127.0.0.1:{port}/mux/{token}")
    }

    pub async fn hls_url_for(&self, manifest: &str) -> String {
        let token = format!("h{}", TOKEN_SEQ.fetch_add(1, Ordering::Relaxed));
        self.entries
            .write()
            .await
            .insert(token.clone(), Entry::Hls(manifest.to_string()));
        let port = self.port().await;
        format!("http://127.0.0.1:{port}/hls/{token}")
    }
}

const CORS_HEADERS: &str = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Content-Type\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\n";

async fn handle(
    socket: TcpStream,
    entries: Arc<RwLock<EntryStore>>,
    client: Client,
    port: u16,
) -> std::io::Result<()> {
    let (read_half, mut write_half) = socket.into_split();
    let mut reader = BufReader::new(read_half);

    let mut request_line = String::new();
    reader.read_line(&mut request_line).await?;
    let mut range: Option<String> = None;
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).await?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some(v) = line.to_lowercase().strip_prefix("range:") {
            range = Some(v.trim().to_string());
        }
    }

    let mut req_parts = request_line.split_whitespace();
    let method = req_parts.next().unwrap_or("GET").to_uppercase();
    let path = req_parts.next().unwrap_or("");

    if method == "OPTIONS" {
        let resp = format!(
            "HTTP/1.1 204 No Content\r\n{CORS_HEADERS}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        write_half.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let (kind, token) = if let Some(t) = path.strip_prefix("/mux/") {
        ("mux", t.split('?').next().unwrap_or(""))
    } else if let Some(t) = path.strip_prefix("/hls/") {
        ("hls", t.split('?').next().unwrap_or(""))
    } else if let Some(t) = path.strip_prefix("/stream/") {
        ("stream", t.split('?').next().unwrap_or(""))
    } else {
        ("", "")
    };

    let entry = entries.read().await.get(token);

    match entry {
        Some(Entry::Direct(upstream)) if kind == "stream" => {
            serve_direct(
                &mut write_half,
                &entries,
                token,
                &client,
                &upstream,
                range.as_deref(),
                method == "HEAD",
            )
            .await
        }
        Some(Entry::Mux {
            video,
            audio,
            start_secs,
        }) if kind == "mux" => {
            serve_mux(&mut write_half, &entries, port, &video, &audio, start_secs).await
        }
        Some(Entry::Hls(manifest)) if kind == "hls" => {
            serve_hls(&mut write_half, &manifest).await
        }
        _ => {
            let resp = format!(
                "HTTP/1.1 404 Not Found\r\n{CORS_HEADERS}Content-Length: 0\r\nConnection: close\r\n\r\n"
            );
            write_half.write_all(resp.as_bytes()).await?;
            Ok(())
        }
    }
}

fn parse_range(header: Option<&str>, total: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let Some(h) = header else {
        return Some((0, total - 1));
    };
    let Some(spec) = h.trim().strip_prefix("bytes=") else {
        return Some((0, total - 1));
    };
    let mut parts = spec.splitn(2, '-');
    let a = parts.next().unwrap_or("").trim();
    let b = parts.next().unwrap_or("").trim();
    if a.is_empty() {
        let n = b.parse::<u64>().ok()?;
        if n == 0 {
            return None;
        }
        return Some((total.saturating_sub(n), total - 1));
    }
    let start: u64 = a.parse().ok()?;
    if start >= total {
        return None;
    }
    let end: u64 = if b.is_empty() {
        total - 1
    } else {
        b.parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

async fn write_error_response(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    status: &str,
) -> std::io::Result<()> {
    let resp = format!(
        "HTTP/1.1 {status}\r\n{CORS_HEADERS}Content-Length: 0\r\nConnection: close\r\n\r\n"
    );
    write_half.write_all(resp.as_bytes()).await
}

fn parse_requested_start(header: Option<&str>) -> Option<(u64, Option<u64>)> {
    let spec = header?.trim().strip_prefix("bytes=")?;
    let mut parts = spec.splitn(2, '-');
    let a = parts.next()?.trim();
    if a.is_empty() {
        return None;
    }
    let start: u64 = a.parse().ok()?;
    let b = parts.next().unwrap_or("").trim();
    let end = if b.is_empty() { None } else { b.parse::<u64>().ok() };
    Some((start, end))
}

async fn send_range_headers(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    has_range: bool,
    start: u64,
    end: u64,
    total: u64,
    content_type: &str,
) -> std::io::Result<()> {
    let len = end - start + 1;
    let mut head = if has_range {
        format!("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{total}\r\n")
    } else {
        "HTTP/1.1 200 OK\r\n".to_string()
    };
    head.push_str(&format!(
        "{CORS_HEADERS}Accept-Ranges: bytes\r\nContent-Type: {content_type}\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n"
    ));
    write_half.write_all(head.as_bytes()).await
}

async fn serve_direct(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    entries: &Arc<RwLock<EntryStore>>,
    token: &str,
    client: &Client,
    upstream: &str,
    range: Option<&str>,
    head_only: bool,
) -> std::io::Result<()> {
    let cached_meta = entries.read().await.get_meta(token);
    let mut preloaded_resp: Option<(reqwest::Response, u64, u64)> = None;

    let (total, content_type) = if let Some(m) = cached_meta {
        (m.total, m.content_type)
    } else if !head_only {
        if let Some((req_start, req_end_opt)) = parse_requested_start(range) {
            let fetch_end = req_end_opt
                .unwrap_or(req_start + INITIAL_CHUNK - 1)
                .min(req_start + INITIAL_CHUNK - 1);
            if fetch_end >= req_start {
                if let Ok(r) = client
                    .get(upstream)
                    .header(RANGE, format!("bytes={req_start}-{fetch_end}"))
                    .send()
                    .await
                {
                    let ct = r
                        .headers()
                        .get(CONTENT_TYPE)
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("application/octet-stream")
                        .to_string();
                    let cr_info = r
                        .headers()
                        .get(CONTENT_RANGE)
                        .and_then(|v| v.to_str().ok())
                        .and_then(|v| {
                            let rest = v.strip_prefix("bytes ")?;
                            let (span, tot_str) = rest.split_once('/')?;
                            let (s_str, e_str) = span.split_once('-')?;
                            Some((
                                s_str.trim().parse::<u64>().ok()?,
                                e_str.trim().parse::<u64>().ok()?,
                                tot_str.trim().parse::<u64>().ok()?,
                            ))
                        });
                    if r.status() == reqwest::StatusCode::PARTIAL_CONTENT {
                        if let Some((got_s, got_e, tot)) = cr_info {
                            if got_s == req_start && tot > 0 {
                                entries.write().await.set_meta(
                                    token,
                                    StreamMeta {
                                        total: tot,
                                        content_type: ct.clone(),
                                    },
                                );
                                preloaded_resp = Some((r, got_s, got_e));
                                (tot, ct)
                            } else {
                                // Unexpected range span; fall back to standard probe below.
                                return serve_direct_probed(
                                    write_half, entries, token, client, upstream, range, head_only,
                                )
                                .await;
                            }
                        } else {
                            return serve_direct_probed(
                                write_half, entries, token, client, upstream, range, head_only,
                            )
                            .await;
                        }
                    } else if r.status() == reqwest::StatusCode::OK && req_start == 0 {
                        return stream_ok_response(write_half, r, &ct, false).await;
                    } else {
                        return serve_direct_probed(
                            write_half, entries, token, client, upstream, range, head_only,
                        )
                        .await;
                    }
                } else {
                    return serve_direct_probed(
                        write_half, entries, token, client, upstream, range, head_only,
                    )
                    .await;
                }
            } else {
                return serve_direct_probed(
                    write_half, entries, token, client, upstream, range, head_only,
                )
                .await;
            }
        } else {
            return serve_direct_probed(
                write_half, entries, token, client, upstream, range, head_only,
            )
            .await;
        }
    } else {
        return serve_direct_probed(
            write_half, entries, token, client, upstream, range, head_only,
        )
        .await;
    };

    let Some((start, end)) = parse_range(range, total) else {
        let resp = format!(
            "HTTP/1.1 416 Range Not Satisfiable\r\n{CORS_HEADERS}Content-Range: bytes */{total}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        return write_half.write_all(resp.as_bytes()).await;
    };

    send_range_headers(write_half, range.is_some(), start, end, total, &content_type).await?;
    if head_only {
        let _ = write_half.flush().await;
        return Ok(());
    }

    let mut pos = start;
    if let Some((resp, got_s, got_e)) = preloaded_resp {
        if got_s == start && got_e <= end {
            let mut written = 0u64;
            let expected = got_e - got_s + 1;
            let mut stream = resp.bytes_stream();
            while let Some(chunk) = stream.next().await {
                match chunk {
                    Ok(bytes) => {
                        let remain = expected.saturating_sub(written) as usize;
                        let take = bytes.len().min(remain);
                        if take > 0 && write_half.write_all(&bytes[..take]).await.is_err() {
                            return Ok(());
                        }
                        written += take as u64;
                        if written >= expected {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
            pos = start + written;
        }
    }

    stream_remaining_chunks(write_half, client, upstream, pos, end).await
}

async fn serve_direct_probed(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    entries: &Arc<RwLock<EntryStore>>,
    token: &str,
    client: &Client,
    upstream: &str,
    range: Option<&str>,
    head_only: bool,
) -> std::io::Result<()> {
    let probe = client
        .get(upstream)
        .header(RANGE, "bytes=0-0")
        .send()
        .await;

    let probe = match probe {
        Ok(r) if r.status().is_success() => r,
        _ => return serve_passthrough(write_half, client, upstream, head_only).await,
    };

    let content_type = probe
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let total_from_range = probe
        .headers()
        .get(CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit('/').next().and_then(|t| t.parse::<u64>().ok()));

    let total_from_len = if probe.status() == reqwest::StatusCode::OK {
        probe
            .headers()
            .get(CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok())
    } else {
        None
    };

    let Some(total) = total_from_range.or(total_from_len).filter(|&n| n > 0) else {
        if probe.status() == reqwest::StatusCode::OK {
            return stream_ok_response(write_half, probe, &content_type, head_only).await;
        }
        return write_error_response(write_half, "502 Bad Gateway").await;
    };

    entries.write().await.set_meta(
        token,
        StreamMeta {
            total,
            content_type: content_type.clone(),
        },
    );

    if probe.status() == reqwest::StatusCode::OK && range.is_none() {
        return stream_ok_response(write_half, probe, &content_type, head_only).await;
    }

    let Some((start, end)) = parse_range(range, total) else {
        let resp = format!(
            "HTTP/1.1 416 Range Not Satisfiable\r\n{CORS_HEADERS}Content-Range: bytes */{total}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        return write_half.write_all(resp.as_bytes()).await;
    };

    send_range_headers(write_half, range.is_some(), start, end, total, &content_type).await?;
    if head_only {
        let _ = write_half.flush().await;
        return Ok(());
    }
    stream_remaining_chunks(write_half, client, upstream, start, end).await
}

async fn stream_remaining_chunks(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    client: &Client,
    upstream: &str,
    mut pos: u64,
    end: u64,
) -> std::io::Result<()> {
    let mut chunk_size = INITIAL_CHUNK;
    'chunks: while pos <= end {
        let mut written: u64 = 0;
        let mut attempt = 0;
        let mut target_end;
        loop {
            attempt += 1;
            let from = pos + written;
            target_end = (from + chunk_size - 1).min(end);
            let resp = client
                .get(upstream)
                .header(RANGE, format!("bytes={from}-{target_end}"))
                .send()
                .await;
            let resp = match resp {
                Ok(r) if r.status().is_success() => r,
                Ok(r)
                    if (r.status() == reqwest::StatusCode::FORBIDDEN
                        || r.status() == reqwest::StatusCode::RANGE_NOT_SATISFIABLE)
                        && chunk_size > MIN_CHUNK =>
                {
                    chunk_size = (chunk_size / 2).max(MIN_CHUNK);
                    continue;
                }
                _ => {
                    if attempt >= 3 {
                        break 'chunks;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(300 * attempt)).await;
                    continue;
                }
            };
            let mut stream = resp.bytes_stream();
            let mut failed = false;
            while let Some(chunk) = stream.next().await {
                match chunk {
                    Ok(bytes) => {
                        written += bytes.len() as u64;
                        if write_half.write_all(&bytes).await.is_err() {
                            break 'chunks;
                        }
                    }
                    Err(_) => {
                        failed = true;
                        break;
                    }
                }
            }
            if !failed {
                break;
            }
            if attempt >= 3 {
                break 'chunks;
            }
            tokio::time::sleep(std::time::Duration::from_millis(300 * attempt)).await;
        }
        if written == 0 {
            break 'chunks;
        }
        pos += written;
    }
    let _ = write_half.flush().await;
    Ok(())
}

async fn serve_passthrough(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    client: &Client,
    upstream: &str,
    head_only: bool,
) -> std::io::Result<()> {
    let resp = match client.get(upstream).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => return write_error_response(write_half, "502 Bad Gateway").await,
    };
    let content_type = resp
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    stream_ok_response(write_half, resp, &content_type, head_only).await
}

async fn stream_ok_response(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    resp: reqwest::Response,
    content_type: &str,
    head_only: bool,
) -> std::io::Result<()> {
    let len_header = resp
        .headers()
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .map(|v| format!("Content-Length: {v}\r\n"))
        .unwrap_or_default();
    let head = format!(
        "HTTP/1.1 200 OK\r\n{CORS_HEADERS}Content-Type: {content_type}\r\n{len_header}Connection: close\r\n\r\n"
    );
    write_half.write_all(head.as_bytes()).await?;
    if head_only {
        let _ = write_half.flush().await;
        return Ok(());
    }
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        match chunk {
            Ok(bytes) => {
                if write_half.write_all(&bytes).await.is_err() {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let _ = write_half.flush().await;
    Ok(())
}

async fn serve_mux(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    entries: &Arc<RwLock<EntryStore>>,
    port: u16,
    video: &str,
    audio: &str,
    start_secs: f64,
) -> std::io::Result<()> {
    if !has_ffmpeg() {
        return write_error_response(write_half, "503 Service Unavailable").await;
    }

    let vtok = format!("s{}", TOKEN_SEQ.fetch_add(1, Ordering::Relaxed));
    let atok = format!("s{}", TOKEN_SEQ.fetch_add(1, Ordering::Relaxed));
    {
        let mut map = entries.write().await;
        map.insert(vtok.clone(), Entry::Direct(video.to_string()));
        map.insert(atok.clone(), Entry::Direct(audio.to_string()));
    }
    let vurl = format!("http://127.0.0.1:{port}/stream/{vtok}");
    let aurl = format!("http://127.0.0.1:{port}/stream/{atok}");

    let ss = format!("{:.3}", start_secs.max(0.0));
    let mut cmd = tokio::process::Command::new("ffmpeg");
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-probesize",
        "131072",
        "-analyzeduration",
        "500000",
        "-fflags",
        "+nobuffer",
    ]);
    if start_secs > 0.0 {
        cmd.args(["-ss", &ss]);
    }
    cmd.args(["-i", &vurl, "-probesize", "131072", "-analyzeduration", "500000", "-fflags", "+nobuffer"]);
    if start_secs > 0.0 {
        cmd.args(["-ss", &ss]);
    }
    cmd.args([
        "-i",
        &aurl,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c",
        "copy",
        "-avoid_negative_ts",
        "make_zero",
        "-movflags",
        "frag_keyframe+empty_moov+default_base_moof",
        "-flush_packets",
        "1",
        "-f",
        "mp4",
        "pipe:1",
    ]);

    let child_res = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn();

    let mut child = match child_res {
        Ok(c) => c,
        Err(_) => {
            let mut map = entries.write().await;
            map.remove(&vtok);
            map.remove(&atok);
            return write_error_response(write_half, "503 Service Unavailable").await;
        }
    };

    let head = format!(
        "HTTP/1.1 200 OK\r\n{CORS_HEADERS}Content-Type: video/mp4\r\nConnection: close\r\n\r\n"
    );
    write_half.write_all(head.as_bytes()).await?;

    if let Some(mut stdout) = child.stdout.take() {
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            match stdout.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    if write_half.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    }
    let _ = write_half.flush().await;

    let mut map = entries.write().await;
    map.remove(&vtok);
    map.remove(&atok);
    Ok(())
}

async fn serve_hls(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    manifest: &str,
) -> std::io::Result<()> {
    if !has_ffmpeg() {
        return write_error_response(write_half, "503 Service Unavailable").await;
    }

    let mut cmd = tokio::process::Command::new("ffmpeg");
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-user_agent",
        UPSTREAM_UA,
        "-rw_timeout",
        "6000000",
        "-probesize",
        "262144",
        "-analyzeduration",
        "800000",
        "-fflags",
        "+nobuffer",
        "-i",
        manifest,
        "-c",
        "copy",
        "-movflags",
        "frag_keyframe+empty_moov+default_base_moof",
        "-flush_packets",
        "1",
        "-f",
        "mp4",
        "pipe:1",
    ]);

    let mut child = match cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
    {
        Ok(c) => c,
        Err(_) => return write_error_response(write_half, "503 Service Unavailable").await,
    };

    let head = format!(
        "HTTP/1.1 200 OK\r\n{CORS_HEADERS}Content-Type: video/mp4\r\nConnection: close\r\n\r\n"
    );
    write_half.write_all(head.as_bytes()).await?;

    if let Some(mut stdout) = child.stdout.take() {
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            match stdout.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    if write_half.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    }
    let _ = write_half.flush().await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_range_handles_standard_and_edge_cases() {
        assert_eq!(parse_range(None, 100), Some((0, 99)));
        assert_eq!(parse_range(Some("bytes=0-9"), 100), Some((0, 9)));
        assert_eq!(parse_range(Some("bytes=50-"), 100), Some((50, 99)));
        assert_eq!(parse_range(Some("bytes=-10"), 100), Some((90, 99)));
        assert_eq!(parse_range(Some("bytes=0-999"), 100), Some((0, 99)));
        assert_eq!(parse_range(Some("bytes=100-110"), 100), None);
        assert_eq!(parse_range(Some("bytes=10-5"), 100), None);
        assert_eq!(parse_range(None, 0), None);
    }

    #[test]
    fn entry_store_evicts_oldest_when_full() {
        let mut store = EntryStore::default();
        for i in 0..(MAX_ENTRIES + 5) {
            store.insert(format!("t{i}"), Entry::Direct(format!("https://ex/{i}")));
        }
        assert_eq!(store.map.len(), MAX_ENTRIES);
        assert!(store.get("t0").is_none());
        assert!(store.get("t4").is_none());
        assert!(store.get("t5").is_some());
        assert!(store.get(&format!("t{}", MAX_ENTRIES + 4)).is_some());
    }

    #[tokio::test]
    async fn proxy_serves_ranged_and_non_ranged_streams() {
        let upstream = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let up_port = upstream.local_addr().unwrap().port();
        tokio::spawn(async move {
            let payload = b"0123456789ABCDEF";
            loop {
                let Ok((mut sock, _)) = upstream.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut reader = BufReader::new(&mut sock);
                    let mut req_line = String::new();
                    let _ = reader.read_line(&mut req_line).await;
                    let mut range = None;
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).await.unwrap_or(0) == 0
                            || line == "\r\n"
                            || line == "\n"
                        {
                            break;
                        }
                        if let Some(v) = line.to_lowercase().strip_prefix("range:") {
                            range = Some(v.trim().to_string());
                        }
                    }
                    let path = req_line.split_whitespace().nth(1).unwrap_or("");
                    if path == "/manifest.m3u8" {
                        let body = b"#EXTM3U\n#EXT-X-VERSION:3\n";
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = sock.write_all(resp.as_bytes()).await;
                        let _ = sock.write_all(body).await;
                    } else if let Some(r) = range {
                        let (s, e) = parse_range(Some(&r), payload.len() as u64).unwrap();
                        let slice = &payload[s as usize..=e as usize];
                        let resp = format!(
                            "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {s}-{e}/{}\r\nContent-Type: video/mp4\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            payload.len(),
                            slice.len()
                        );
                        let _ = sock.write_all(resp.as_bytes()).await;
                        let _ = sock.write_all(slice).await;
                    }
                });
            }
        });

        let proxy = StreamProxy::default();
        proxy.start().await.unwrap();

        let video_url = proxy.url_for(&format!("http://127.0.0.1:{up_port}/video.mp4")).await;
        let client = Client::new();
        let res = client
            .get(&video_url)
            .header(RANGE, "bytes=4-9")
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(res.bytes().await.unwrap().as_ref(), b"456789");

        let hls_url = proxy.url_for(&format!("http://127.0.0.1:{up_port}/manifest.m3u8")).await;
        let hls_res = client.get(&hls_url).send().await.unwrap();
        assert_eq!(hls_res.status(), reqwest::StatusCode::OK);
        assert!(hls_res.text().await.unwrap().contains("#EXTM3U"));
    }
}
