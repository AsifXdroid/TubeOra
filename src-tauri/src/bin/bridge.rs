//! Local HTTP bridge exposing `youtube-core` + `StreamProxy` + `ytdlp_fallback`
//! on 127.0.0.1:1421 (or `TUBEORA_BRIDGE_PORT`) for Live Lab & Vite preview.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tubeora_lib::engines;
use tubeora_lib::stream_proxy::{has_ffmpeg, StreamProxy};
use tubeora_lib::youtubejs_fallback::has_youtubejs;
use tubeora_lib::ytdlp_fallback::has_ytdlp;
use youtube_core::Core;

struct BridgeState {
    core: Core,
    proxy: StreamProxy,
}

#[tokio::main]
async fn main() {
    let port: u16 = std::env::var("TUBEORA_BRIDGE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1421);

    let cache_dir = std::env::temp_dir().join("tubeora-bridge-cache");
    let core = Core::new(Some(cache_dir)).expect("youtube-core init");
    let proxy = StreamProxy::default();
    let proxy_port = proxy.start().await.expect("stream proxy start");
    println!("TubeOra stream proxy on 127.0.0.1:{proxy_port}");

    let listener = TcpListener::bind(("127.0.0.1", port))
        .await
        .expect("bind bridge port");
    println!("TubeOra Live Lab bridge on http://127.0.0.1:{port}");

    let state = Arc::new(BridgeState { core, proxy });
    loop {
        match listener.accept().await {
            Ok((sock, _)) => {
                let st = state.clone();
                tokio::spawn(async move {
                    let _ = handle_conn(sock, st).await;
                });
            }
            Err(e) => {
                eprintln!("accept error: {e}");
                break;
            }
        }
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
            out.push(bytes[i]);
            i += 1;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query(qs: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in qs.split('&') {
        if pair.is_empty() {
            continue;
        }
        let mut it = pair.splitn(2, '=');
        let k = percent_decode(it.next().unwrap_or(""));
        let v = percent_decode(it.next().unwrap_or(""));
        map.insert(k, v);
    }
    map
}

const CORS: &str = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, Range\r\n";

async fn send_json(sock: &mut TcpStream, status: &str, body: &Value) -> std::io::Result<()> {
    let bytes = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let head = format!(
        "HTTP/1.1 {status}\r\n{CORS}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        bytes.len()
    );
    sock.write_all(head.as_bytes()).await?;
    sock.write_all(&bytes).await?;
    sock.flush().await
}

async fn send_redirect(sock: &mut TcpStream, location: &str) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 307 Temporary Redirect\r\n{CORS}Location: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    sock.write_all(head.as_bytes()).await?;
    sock.flush().await
}

async fn handle_conn(mut sock: TcpStream, state: Arc<BridgeState>) -> std::io::Result<()> {
    let mut reader = BufReader::new(&mut sock);
    let mut req_line = String::new();
    if reader.read_line(&mut req_line).await? == 0 {
        return Ok(());
    }
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).await?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
    }

    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_uppercase();
    let target = parts.next().unwrap_or("/");

    if method == "OPTIONS" {
        let head = format!("HTTP/1.1 204 No Content\r\n{CORS}Content-Length: 0\r\nConnection: close\r\n\r\n");
        sock.write_all(head.as_bytes()).await?;
        return Ok(());
    }

    let (path, qs) = match target.split_once('?') {
        Some((p, q)) => (p, q),
        None => (target, ""),
    };
    let params = parse_query(qs);

    match path {
        "/api/health" => send_json(&mut sock, "200 OK", &json!({ "ok": true, "backend": "rust" })).await,
        "/api/fixed" => send_json(&mut sock, "200 OK", &json!([])).await,
        "/api/capabilities" => {
            let port = state.proxy.port().await;
            send_json(
                &mut sock,
                "200 OK",
                &json!({
                    "has_ffmpeg": has_ffmpeg(),
                    "has_ytdlp": has_ytdlp(),
                    "has_youtubejs": has_youtubejs(),
                    "port": port
                }),
            )
            .await
        }
        "/api/suggestions" => {
            let q = params.get("q").map(String::as_str).unwrap_or("");
            match engines::search_suggestions(&state.core, q).await {
                Ok(v) => send_json(&mut sock, "200 OK", &json!(v)).await,
                Err(e) => send_json(&mut sock, "502 Bad Gateway", &json!({ "error": e })).await,
            }
        }
        "/api/home" => {
            let next = params.get("next").map(String::as_str);
            match engines::home_feed_page(&state.core, next).await {
                Ok(v) => send_json(&mut sock, "200 OK", &json!(v)).await,
                Err(e) => send_json(&mut sock, "502 Bad Gateway", &json!({ "error": e })).await,
            }
        }
        "/api/search" => {
            let q = params.get("q").map(String::as_str).unwrap_or("");
            let filter = params.get("filter").map(String::as_str).unwrap_or("all");
            let next = params.get("next").map(String::as_str);
            match engines::search_page(&state.core, q, filter, next).await {
                Ok(v) => send_json(&mut sock, "200 OK", &json!(v)).await,
                Err(e) => send_json(&mut sock, "502 Bad Gateway", &json!({ "error": e })).await,
            }
        }
        "/api/details" => {
            let id = params.get("id").map(String::as_str).unwrap_or("");
            match engines::video_details(&state.core, id).await {
                Ok(v) => send_json(&mut sock, "200 OK", &json!(v)).await,
                Err(e) => send_json(&mut sock, "502 Bad Gateway", &json!({ "error": e })).await,
            }
        }
        "/api/streams" => {
            let id = params.get("id").map(String::as_str).unwrap_or("");
            let prefer_fallback = params
                .get("fallback")
                .is_some_and(|v| v == "1" || v == "true");
            match engines::player_streams_with_opts(&state.core, id, prefer_fallback).await {
                Ok(p) => send_json(&mut sock, "200 OK", &json!(p)).await,
                Err(e) => send_json(&mut sock, "502 Bad Gateway", &json!({ "error": e })).await,
            }
        }
        "/api/channel" => {
            let id = params.get("id").map(String::as_str).unwrap_or("");
            let next = params.get("next").map(String::as_str);
            match engines::channel_videos_page(&state.core, id, next).await {
                Ok(v) => send_json(&mut sock, "200 OK", &json!(v)).await,
                Err(e) => send_json(&mut sock, "502 Bad Gateway", &json!({ "error": e })).await,
            }
        }
        "/api/music/home" => {
            let seeds: Vec<String> = params
                .get("seeds")
                .map(|s| s.split(',').filter(|x| !x.is_empty()).map(str::to_string).collect())
                .unwrap_or_default();
            match engines::music_home(&state.core, &seeds).await {
                Ok(v) => send_json(&mut sock, "200 OK", &json!(v)).await,
                Err(e) => send_json(&mut sock, "502 Bad Gateway", &json!({ "error": e })).await,
            }
        }
        "/api/music/search" => {
            let q = params.get("q").map(String::as_str).unwrap_or("");
            match engines::music_search(&state.core, q).await {
                Ok(v) => send_json(&mut sock, "200 OK", &json!(v)).await,
                Err(e) => send_json(&mut sock, "502 Bad Gateway", &json!({ "error": e })).await,
            }
        }
        "/api/music/recommend" => {
            let seeds: Vec<String> = params
                .get("seeds")
                .map(|s| s.split(',').filter(|x| !x.is_empty()).map(str::to_string).collect())
                .unwrap_or_default();
            match engines::music_recommend(&state.core, &seeds).await {
                Ok(v) => send_json(&mut sock, "200 OK", &json!(v)).await,
                Err(e) => send_json(&mut sock, "502 Bad Gateway", &json!({ "error": e })).await,
            }
        }
        "/api/proxy" => {
            let Some(url) = params.get("url") else {
                return send_json(&mut sock, "400 Bad Request", &json!({ "error": "missing url" })).await;
            };
            let target = state.proxy.url_for(url).await;
            send_redirect(&mut sock, &target).await
        }
        "/api/mux" => {
            let (Some(video), Some(audio)) = (params.get("video"), params.get("audio")) else {
                return send_json(&mut sock, "400 Bad Request", &json!({ "error": "missing video/audio" })).await;
            };
            let start = params
                .get("start")
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            let target = state.proxy.mux_url_for(video, audio, start).await;
            send_redirect(&mut sock, &target).await
        }
        "/api/hls" => {
            let Some(url) = params.get("url") else {
                return send_json(&mut sock, "400 Bad Request", &json!({ "error": "missing url" })).await;
            };
            let target = state.proxy.hls_url_for(url).await;
            send_redirect(&mut sock, &target).await
        }
        _ => send_json(&mut sock, "404 Not Found", &json!({ "error": "not found" })).await,
    }
}
