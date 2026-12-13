//! LocalStreamProxy — TubeOra's tiny 127.0.0.1 stream server, following
//! Playora's stream_proxy pattern.
//!
//! Two modes:
//! - `/stream/{token}` — range-forwarding proxy for a single upstream URL
//!   (progressive streams, HLS manifests).
//! - `/mux/{token}` — YouTube now serves most videos as separate
//!   video-only + audio-only streams. This endpoint remuxes the pair on
//!   the fly with ffmpeg (`-c copy`, fragmented MP4) so a plain HTML5
//!   <video> can play it. The mux response is a live pipe, not
//!   range-addressable, so seeking/resuming a muxed stream re-muxes
//!   from a start offset (Fix A: ffmpeg input seeking); progressive
//!   streams keep full range/seek support.
//!
//! The frontend only ever sees tokenised 127.0.0.1 URLs.

use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use futures::StreamExt;
use reqwest::header::{CONTENT_RANGE, CONTENT_TYPE, RANGE};
use reqwest::Client;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::RwLock;

#[derive(Clone)]
enum Entry {
    Direct(String),
    Mux { video: String, audio: String, start_secs: f64 },
}

#[derive(Clone, Default)]
pub struct StreamProxy {
    port: Arc<RwLock<u16>>,
    entries: Arc<RwLock<HashMap<String, Entry>>>,
}

static TOKEN_SEQ: AtomicU64 = AtomicU64::new(1);

pub const UPSTREAM_UA: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

impl StreamProxy {
    pub async fn start(&self) -> std::io::Result<u16> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let port = listener.local_addr()?.port();
        *self.port.write().await = port;
        let entries = self.entries.clone();
        tokio::spawn(async move {
            // googlevideo 403s unknown agents (ffmpeg's default Lavf UA
            // fails); a browser UA returns 206 — verified 2026-12-13.
            let client = Client::builder()
                .user_agent(UPSTREAM_UA)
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

    pub async fn url_for(&self, upstream: &str) -> String {
        let token = format!("s{}", TOKEN_SEQ.fetch_add(1, Ordering::Relaxed));
        self.entries
            .write()
            .await
            .insert(token.clone(), Entry::Direct(upstream.to_string()));
        let port = *self.port.read().await;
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
        let port = *self.port.read().await;
        format!("http://127.0.0.1:{port}/mux/{token}")
    }
}

async fn handle(
    socket: TcpStream,
    entries: Arc<RwLock<HashMap<String, Entry>>>,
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

    let path = request_line.split_whitespace().nth(1).unwrap_or("");
    let (kind, token) = if let Some(t) = path.strip_prefix("/mux/") {
        ("mux", t.split('?').next().unwrap_or(""))
    } else {
        ("stream", path.trim_start_matches("/stream/").split('?').next().unwrap_or(""))
    };
    let entry = entries.read().await.get(token).cloned();

    match entry {
        Some(Entry::Direct(upstream)) if kind == "stream" => {
            serve_direct(&mut write_half, &client, &upstream, range.as_deref()).await
        }
        Some(Entry::Mux { video, audio, start_secs }) if kind == "mux" => {
            serve_mux(&mut write_half, &entries, port, &video, &audio, start_secs).await
        }
        _ => {
            write_half
                .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await?;
            Ok(())
        }
    }
}

/// googlevideo caps Range sizes (verified 2026-12-13: 1 MiB ranges return
/// 206, 8 MiB ranges and open-ended ranges return 403). So the proxy never
/// forwards a client range as-is: it fetches upstream in 1 MiB ranged
/// chunks and streams them out, whatever range the client asked for.
const CHUNK: u64 = 1024 * 1024;

fn parse_range(header: Option<&str>, total: u64) -> (u64, u64) {
    // Returns inclusive (start, end). Falls back to the full file.
    let Some(h) = header else { return (0, total.saturating_sub(1)) };
    let Some(spec) = h.trim().strip_prefix("bytes=") else { return (0, total.saturating_sub(1)) };
    let mut parts = spec.splitn(2, '-');
    let a = parts.next().unwrap_or("");
    let b = parts.next().unwrap_or("");
    if a.is_empty() {
        // suffix range: last N bytes
        if let Ok(n) = b.parse::<u64>() {
            return (total.saturating_sub(n), total.saturating_sub(1));
        }
        return (0, total.saturating_sub(1));
    }
    let start: u64 = a.parse().unwrap_or(0);
    let end: u64 = if b.is_empty() {
        total.saturating_sub(1)
    } else {
        b.parse().unwrap_or(total.saturating_sub(1))
    };
    (start.min(total.saturating_sub(1)), end.min(total.saturating_sub(1)))
}

async fn serve_direct(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    client: &Client,
    upstream: &str,
    range: Option<&str>,
) -> std::io::Result<()> {
    // Probe total size + content type with a 1-byte ranged request.
    let probe = client
        .get(upstream)
        .header(RANGE, "bytes=0-0")
        .send()
        .await;
    let probe = match probe {
        Ok(r) if r.status().is_success() => r,
        _ => {
            write_half
                .write_all(b"HTTP/1.1 502 Bad Gateway
Content-Length: 0
Connection: close

")
                .await?;
            return Ok(());
        }
    };
    let content_type = probe
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let total: u64 = probe
        .headers()
        .get(CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit('/').next().and_then(|t| t.parse().ok()))
        .unwrap_or(0);
    if total == 0 {
        write_half
            .write_all(b"HTTP/1.1 502 Bad Gateway
Content-Length: 0
Connection: close

")
            .await?;
        return Ok(());
    }

    let (start, end) = parse_range(range, total);
    let len = end - start + 1;
    let mut head = if range.is_some() {
        format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{total}\r\n"
        )
    } else {
        "HTTP/1.1 200 OK\r\n".to_string()
    };
    head.push_str(&format!(
        "Accept-Ranges: bytes\r\nContent-Type: {content_type}\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n"
    ));
    write_half.write_all(head.as_bytes()).await?;

    let mut pos = start;
    'chunks: while pos <= end {
        let chunk_end = (pos + CHUNK - 1).min(end);
        // Fix A (2026-12-13): a single failed upstream chunk used to
        // truncate the whole stream — ffmpeg saw EOF mid-video and the
        // player died with a decode/"corrupt" error. Retry the chunk
        // (refetching only the bytes not yet written) before giving up.
        let mut written: u64 = 0;
        let mut attempt = 0;
        loop {
            attempt += 1;
            let from = pos + written;
            let resp = client
                .get(upstream)
                .header(RANGE, format!("bytes={from}-{chunk_end}"))
                .send()
                .await;
            let resp = match resp {
                Ok(r) if r.status().is_success() => r,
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
        pos = chunk_end + 1;
    }
    let _ = write_half.flush().await;
    Ok(())
}

async fn serve_mux(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    entries: &Arc<RwLock<HashMap<String, Entry>>>,
    port: u16,
    video: &str,
    audio: &str,
    start_secs: f64,
) -> std::io::Result<()> {
    // Feed ffmpeg through our own chunked direct proxy: ffmpeg's HTTP
    // client asks googlevideo for open-ended ranges and gets 403, while
    // the direct proxy fetches upstream in capped 1 MiB ranges.
    let vtok = format!("s{}", TOKEN_SEQ.fetch_add(1, Ordering::Relaxed));
    let atok = format!("s{}", TOKEN_SEQ.fetch_add(1, Ordering::Relaxed));
    {
        let mut map = entries.write().await;
        map.insert(vtok.clone(), Entry::Direct(video.to_string()));
        map.insert(atok.clone(), Entry::Direct(audio.to_string()));
    }
    let vurl = format!("http://127.0.0.1:{port}/stream/{vtok}");
    let aurl = format!("http://127.0.0.1:{port}/stream/{atok}");
    // Fix A (2026-12-13): input seeking (`-ss` before each input) lets
    // the player resume/remux from any position — the recovery path
    // for a remux pipe that stalls or ends early, and the seek path
    // for muxed streams. The direct proxy below is range-capable, so
    // ffmpeg's seek reads are served in capped chunks as usual.
    let ss = format!("{:.3}", start_secs.max(0.0));
    let mut cmd = tokio::process::Command::new("ffmpeg");
    cmd.args(["-hide_banner", "-loglevel", "error"]);
    if start_secs > 0.0 {
        cmd.args(["-ss", &ss]);
    }
    cmd.args(["-i", &vurl]);
    if start_secs > 0.0 {
        cmd.args(["-ss", &ss]);
    }
    cmd.args([
        "-i", &aurl,
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c", "copy",
        "-avoid_negative_ts", "make_zero",
        "-movflags", "frag_keyframe+empty_moov+default_base_moof",
        "-f", "mp4",
        "pipe:1",
    ]);
    let mut child = match cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
    {
        Ok(c) => c,
        Err(_) => {
            write_half
                .write_all(b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await?;
            return Ok(());
        }
    };

    write_half
        .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nConnection: close\r\n\r\n")
        .await?;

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
