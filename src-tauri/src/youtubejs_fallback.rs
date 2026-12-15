//! Desktop-only YouTube.js (`youtubei.js` v18+) extraction worker client.
//! Manages a warm local Node process bound to 127.0.0.1:<ephemeral> so
//! Innertube session + player JS deciphering stays hot in memory across calls.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use serde::de::DeserializeOwned;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;
use youtube_core::{
    ChannelDto, HomeDto, MusicHomeDto, PlayerStreamsDto, SearchDto, SongDto, VideoDetailsDto,
};

struct WorkerHandle {
    port: u16,
    client: reqwest::Client,
    _child: Child,
    _stdin: ChildStdin,
}

static WORKER: OnceLock<Mutex<Option<Arc<WorkerHandle>>>> = OnceLock::new();
static WORKER_PATH: OnceLock<Option<PathBuf>> = OnceLock::new();

fn worker_slot() -> &'static Mutex<Option<Arc<WorkerHandle>>> {
    WORKER.get_or_init(|| Mutex::new(None))
}

fn find_worker_script() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("TUBEORA_YOUTUBEJS_WORKER") {
        let pb = PathBuf::from(p);
        if pb.is_file() {
            return Some(pb);
        }
    }

    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("youtubejs-core/worker.mjs"));
        candidates.push(cwd.join("../youtubejs-core/worker.mjs"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("youtubejs-core/worker.mjs"));
            candidates.push(dir.join("../youtubejs-core/worker.mjs"));
            candidates.push(dir.join("../../youtubejs-core/worker.mjs"));
        }
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../youtubejs-core/worker.mjs"),
    );

    candidates.into_iter().find(|p| p.is_file())
}

fn worker_script_path() -> Option<PathBuf> {
    WORKER_PATH.get_or_init(find_worker_script).clone()
}

pub fn has_youtubejs() -> bool {
    static NODE_OK: OnceLock<bool> = OnceLock::new();
    let node_ok = *NODE_OK.get_or_init(|| {
        std::process::Command::new("node")
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    });
    node_ok && worker_script_path().is_some()
}

async fn spawn_worker(script: PathBuf) -> Result<Arc<WorkerHandle>, String> {
    let mut child = Command::new("node")
        .arg(&script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("youtubejs spawn failed: {e}"))?;

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "youtubejs missing stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "youtubejs missing stdout".to_string())?;

    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    let read_res = tokio::time::timeout(Duration::from_secs(15), reader.read_line(&mut line))
        .await
        .map_err(|_| "youtubejs startup timed out".to_string())?
        .map_err(|e| format!("youtubejs startup read: {e}"))?;

    if read_res == 0 {
        return Err("youtubejs exited before reporting port".to_string());
    }
    let port: u16 = line
        .trim()
        .strip_prefix("READY ")
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| format!("youtubejs unexpected handshake: {}", line.trim()))?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(18))
        .build()
        .map_err(|e| format!("youtubejs http client: {e}"))?;

    Ok(Arc::new(WorkerHandle {
        port,
        client,
        _child: child,
        _stdin: stdin,
    }))
}

async fn ensure_worker() -> Result<Arc<WorkerHandle>, String> {
    let script = worker_script_path()
        .ok_or_else(|| "youtubejs worker script not found".to_string())?;
    let mut guard = worker_slot().lock().await;
    if let Some(h) = guard.as_ref() {
        return Ok(h.clone());
    }
    let h = spawn_worker(script).await?;
    *guard = Some(h.clone());
    Ok(h)
}

async fn invalidate_worker(bad_port: u16) {
    let mut guard = worker_slot().lock().await;
    if guard.as_ref().is_some_and(|h| h.port == bad_port) {
        *guard = None;
    }
}

async fn get_json<T: DeserializeOwned>(path: &str, query: &[(&str, &str)]) -> Result<T, String> {
    if !has_youtubejs() {
        return Err("youtube.js runtime unavailable".to_string());
    }

    for attempt in 0..2 {
        let worker = ensure_worker().await?;
        let url = format!("http://127.0.0.1:{}{path}", worker.port);
        let resp = worker.client.get(&url).query(query).send().await;
        match resp {
            Ok(r) if r.status().is_success() => {
                return r
                    .json::<T>()
                    .await
                    .map_err(|e| format!("youtubejs decode {path}: {e}"));
            }
            Ok(r) => {
                let status = r.status();
                let text = r.text().await.unwrap_or_default();
                if attempt == 0 && status.is_server_error() && text.is_empty() {
                    invalidate_worker(worker.port).await;
                    continue;
                }
                return Err(format!("youtubejs {status}: {text}"));
            }
            Err(e) => {
                invalidate_worker(worker.port).await;
                if attempt == 1 {
                    return Err(format!("youtubejs request failed: {e}"));
                }
            }
        }
    }
    Err("youtubejs retries exhausted".to_string())
}

pub async fn search_suggestions(query: &str) -> Result<Vec<String>, String> {
    get_json("/suggestions", &[("q", query)]).await
}

pub async fn home_feed_page(next_page: Option<&str>) -> Result<HomeDto, String> {
    match next_page {
        Some(n) => get_json("/home", &[("next", n)]).await,
        None => get_json("/home", &[]).await,
    }
}

pub async fn search_page(
    query: &str,
    filter: &str,
    next_page: Option<&str>,
) -> Result<SearchDto, String> {
    match next_page {
        Some(n) => get_json("/search", &[("q", query), ("filter", filter), ("next", n)]).await,
        None => get_json("/search", &[("q", query), ("filter", filter)]).await,
    }
}

pub async fn video_details(id: &str) -> Result<VideoDetailsDto, String> {
    get_json("/details", &[("id", id)]).await
}

pub async fn fetch_streams(id: &str) -> Result<PlayerStreamsDto, String> {
    get_json("/streams", &[("id", id)]).await
}

pub async fn channel_videos_page(
    id: &str,
    next_page: Option<&str>,
) -> Result<ChannelDto, String> {
    match next_page {
        Some(n) => get_json("/channel", &[("id", id), ("next", n)]).await,
        None => get_json("/channel", &[("id", id)]).await,
    }
}

pub async fn music_home(seeds: Option<&str>) -> Result<MusicHomeDto, String> {
    match seeds.filter(|s| !s.trim().is_empty()) {
        Some(s) => get_json("/music/home", &[("seeds", s)]).await,
        None => get_json("/music/home", &[]).await,
    }
}

pub async fn music_search(query: &str) -> Result<Vec<SongDto>, String> {
    get_json("/music/search", &[("q", query)]).await
}

pub async fn music_recommend(seeds: &str) -> Result<Vec<SongDto>, String> {
    get_json("/music/recommend", &[("seeds", seeds)]).await
}
