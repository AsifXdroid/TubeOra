mod stream_proxy;

use std::path::PathBuf;
use std::sync::Mutex;

#[cfg(feature = "rust-backend")]
use std::sync::Arc;

use stream_proxy::StreamProxy;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_tubeora_core::TubeoraCoreExt;

#[cfg(feature = "rust-backend")]
use youtube_core::{ChannelDto, Core, HomeDto, PlayerStreamsDto, SearchDto, VideoDetailsDto};

/// DTO mirrors used only when the Rust core is compiled out
/// (`--no-default-features`): the NewPipe router still needs the
/// frontend JSON contract types to deserialize plugin responses.
/// Field-for-field identical to youtube-core's DTOs; keep in sync.
#[cfg(not(feature = "rust-backend"))]
mod dto_mirrors {
    use serde::{Deserialize, Serialize};

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct VideoDto {
        pub id: String,
        pub title: String,
        pub thumbnail: Option<String>,
        pub duration_secs: Option<u32>,
        pub channel_id: Option<String>,
        pub channel_name: Option<String>,
        pub channel_avatar: Option<String>,
        pub view_count: Option<u64>,
        pub published_text: Option<String>,
        pub is_live: bool,
        pub is_short: bool,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct HomeDto {
        pub videos: Vec<VideoDto>,
        pub source: String,
        #[serde(default)]
        pub next_page: Option<String>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct ChannelHitDto {
        pub id: String,
        pub name: String,
        pub handle: Option<String>,
        pub avatar: Option<String>,
        pub subscriber_count: Option<u64>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct SearchDto {
        pub videos: Vec<VideoDto>,
        pub channels: Vec<ChannelHitDto>,
        pub corrected_query: Option<String>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct VideoDetailsDto {
        pub id: String,
        pub title: String,
        pub description: String,
        pub channel_id: String,
        pub channel_name: String,
        pub channel_avatar: Option<String>,
        pub subscriber_count: Option<u64>,
        pub view_count: u64,
        pub like_count: Option<u32>,
        pub published_text: Option<String>,
        pub is_live: bool,
        pub recommended: Vec<VideoDto>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct StreamDto {
        pub url: String,
        pub itag: u32,
        pub quality: String,
        pub width: u32,
        pub height: u32,
        pub fps: u8,
        pub mime: String,
        pub bitrate: u32,
        pub has_audio: bool,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct AudioStreamDto {
        pub url: String,
        pub mime: String,
        pub bitrate: u32,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct PlayerStreamsDto {
        pub progressive: Option<StreamDto>,
        pub video_streams: Vec<StreamDto>,
        pub video_only_streams: Vec<StreamDto>,
        pub audio_streams: Vec<AudioStreamDto>,
        pub hls_manifest_url: Option<String>,
        pub expires_in_seconds: u32,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct ChannelDto {
        pub id: String,
        pub name: String,
        pub handle: Option<String>,
        pub avatar: Option<String>,
        pub banner: Option<String>,
        pub subscriber_count: Option<u64>,
        pub video_count: Option<u64>,
        pub description: String,
        pub videos: Vec<VideoDto>,
    }
}

#[cfg(not(feature = "rust-backend"))]
use dto_mirrors::{ChannelDto, HomeDto, PlayerStreamsDto, SearchDto, VideoDetailsDto};

/// Which extraction engine serves the data commands.
/// NewPipe (Kotlin NewPipeExtractor via the tubeora-core plugin) is
/// the Android default after the 2026-12-13 core switch; the Rust
/// (RustyPipe) core stays selectable and is the desktop default.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Backend {
    NewPipe,
    Rust,
}

impl Backend {
    fn as_str(self) -> &'static str {
        match self {
            Backend::NewPipe => "newpipe",
            Backend::Rust => "rust",
        }
    }
}

pub struct AppState {
    #[cfg(feature = "rust-backend")]
    core: Arc<Core>,
    proxy: StreamProxy,
    backend: Mutex<Backend>,
    data_dir: PathBuf,
}

fn backend_file(data_dir: &PathBuf) -> PathBuf {
    data_dir.join("backend.txt")
}

fn load_backend(data_dir: &PathBuf) -> Backend {
    if let Ok(saved) = std::fs::read_to_string(backend_file(data_dir)) {
        match saved.trim() {
            // A persisted NewPipe choice is meaningless off Android
            // (the plugin's desktop methods all error) — fall through
            // to the platform default instead of honouring it.
            "newpipe" if cfg!(target_os = "android") => return Backend::NewPipe,
            "rust" => return Backend::Rust,
            _ => {}
        }
    }
    if cfg!(target_os = "android") {
        Backend::NewPipe
    } else {
        Backend::Rust
    }
}

fn current_backend(state: &AppState) -> Backend {
    *state.backend.lock().expect("backend mutex poisoned")
}

/// Decode one NewPipe plugin response into the frontend DTO. The
/// plugin's async methods already run `run_mobile_plugin` on a
/// blocking thread internally (see its mobile.rs `call`), so the
/// router simply awaits them — no second spawn_blocking here.
/// Errors carry a `newpipe:` prefix so the UI (and Asif's diagnosis)
/// can tell which engine failed. No silent fallback to the Rust
/// core: an extraction/bot failure surfaces as an honest error
/// (coordinator may revisit).
fn decode_newpipe<T: serde::de::DeserializeOwned>(
    result: Result<serde_json::Value, tauri_plugin_tubeora_core::Error>,
) -> Result<T, String> {
    let value = result.map_err(|e| format!("newpipe: {e}"))?;
    serde_json::from_value(value).map_err(|e| format!("newpipe: decode: {e}"))
}

#[cfg(feature = "rust-backend")]
fn rust_err<T>(r: youtube_core::CoreResult<T>) -> Result<T, String> {
    r.map_err(|e| format!("rust: {e}"))
}

#[cfg(not(feature = "rust-backend"))]
fn rust_excluded<T>() -> Result<T, String> {
    Err("rust: Rust core excluded from this build".to_string())
}

#[tauri::command]
async fn search_suggestions(
    app: AppHandle,
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<String>, String> {
    match current_backend(&state) {
        Backend::Rust => {
            #[cfg(feature = "rust-backend")]
            {
                rust_err(state.core.search_suggestions(&query).await)
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            // The plugin already unwraps Kotlin's {"suggestions": [...]}
            // to a bare array; handle both shapes defensively so the
            // frontend always receives Vec<String>.
            let value = app
                .tubeora_core()
                .search_suggestions(&query)
                .await
                .map_err(|e| format!("newpipe: {e}"))?;
            let list = match &value {
                serde_json::Value::Object(map) => map
                    .get("suggestions")
                    .cloned()
                    .ok_or_else(|| "newpipe: decode: missing \"suggestions\"".to_string())?,
                serde_json::Value::Array(_) => value.clone(),
                _ => return Err("newpipe: decode: suggestions payload is not an object".to_string()),
            };
            serde_json::from_value(list).map_err(|e| format!("newpipe: decode: {e}"))
        }
    }
}

#[tauri::command]
async fn search(app: AppHandle, state: State<'_, AppState>, query: String, filter: Option<String>) -> Result<SearchDto, String> {
    let filter = filter.unwrap_or_else(|| "all".to_string());
    match current_backend(&state) {
        Backend::Rust => {
            #[cfg(feature = "rust-backend")]
            {
                rust_err(state.core.search(&query, &filter).await)
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            decode_newpipe(app.tubeora_core().search(&query, &filter).await)
        }
    }
}

#[tauri::command]
async fn trending(
    app: AppHandle,
    state: State<'_, AppState>,
    next_page: Option<String>,
) -> Result<HomeDto, String> {
    match current_backend(&state) {
        Backend::Rust => {
            #[cfg(feature = "rust-backend")]
            {
                rust_err(state.core.home_feed_page(next_page.as_deref()).await)
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            decode_newpipe(app.tubeora_core().home_feed(next_page.as_deref()).await)
        }
    }
}

#[tauri::command]
async fn video_details(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<VideoDetailsDto, String> {
    match current_backend(&state) {
        Backend::Rust => {
            #[cfg(feature = "rust-backend")]
            {
                rust_err(state.core.video_details(&id).await)
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            decode_newpipe(app.tubeora_core().video_details(&id).await)
        }
    }
}

#[tauri::command]
async fn player_streams(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<PlayerStreamsDto, String> {
    match current_backend(&state) {
        Backend::Rust => {
            #[cfg(feature = "rust-backend")]
            {
                rust_err(state.core.player_streams(&id).await)
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            decode_newpipe(app.tubeora_core().player_streams(&id).await)
        }
    }
}

#[tauri::command]
async fn channel_videos(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<ChannelDto, String> {
    match current_backend(&state) {
        Backend::Rust => {
            #[cfg(feature = "rust-backend")]
            {
                rust_err(state.core.channel_videos(&id).await)
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            decode_newpipe(app.tubeora_core().channel_videos(&id).await)
        }
    }
}

#[tauri::command]
fn get_backend(state: State<'_, AppState>) -> String {
    current_backend(&state).as_str().to_string()
}

#[tauri::command]
fn set_backend(state: State<'_, AppState>, backend: String) -> Result<String, String> {
    let next = match backend.trim() {
        "newpipe" => {
            if cfg!(target_os = "android") {
                Backend::NewPipe
            } else {
                return Err("NewPipe core is Android-only".to_string());
            }
        }
        "rust" => Backend::Rust,
        other => return Err(format!("unknown backend: {other}")),
    };
    let _ = std::fs::create_dir_all(&state.data_dir);
    std::fs::write(backend_file(&state.data_dir), next.as_str())
        .map_err(|e| format!("persist backend: {e}"))?;
    *state.backend.lock().expect("backend mutex poisoned") = next;
    Ok(next.as_str().to_string())
}

/// Register an upstream stream URL with the local proxy and return the
/// 127.0.0.1 URL the <video> element should load.
#[tauri::command]
async fn proxy_url(state: State<'_, AppState>, url: String) -> Result<String, String> {
    Ok(state.proxy.url_for(&url).await)
}

/// Register a video-only + audio-only pair for on-the-fly ffmpeg remuxing
/// and return the 127.0.0.1 URL the <video> element should load.
/// `start_secs` (Fix A) remuxes from that offset — seek/resume for
/// muxed streams; omitted/0 starts at the beginning.
#[tauri::command]
async fn mux_url(
    state: State<'_, AppState>,
    video_url: String,
    audio_url: String,
    start_secs: Option<f64>,
) -> Result<String, String> {
    Ok(state
        .proxy
        .mux_url_for(&video_url, &audio_url, start_secs.unwrap_or(0.0))
        .await)
}

// ---------- Native player commands (Step 2 wiring) ----------
// Step 1 registers these as honest stubs so the frontend bridge and
// the invoke surface are stable before the Media3 phase lands. The
// WebView <video> + proxy/mux path remains the only playback path
// until Step 2 delegates these to the plugin's player_* methods.

fn player_pending<T>() -> Result<T, String> {
    Err("Media3 playback phase pending (Step 2)".to_string())
}

#[tauri::command]
fn player_play(
    video_url: Option<String>,
    audio_url: Option<String>,
    hls_url: Option<String>,
) -> Result<(), String> {
    let _ = (video_url, audio_url, hls_url);
    player_pending()
}

#[tauri::command]
fn player_pause() -> Result<(), String> {
    player_pending()
}

#[tauri::command]
fn player_resume() -> Result<(), String> {
    player_pending()
}

#[tauri::command]
fn player_seek(position_ms: u64) -> Result<(), String> {
    let _ = position_ms;
    player_pending()
}

#[tauri::command]
fn player_stop() -> Result<(), String> {
    player_pending()
}

#[tauri::command]
fn player_set_rect(x: f64, y: f64, width: f64, height: f64, visible: bool) -> Result<(), String> {
    let _ = (x, y, width, height, visible);
    player_pending()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_haptics::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_tubeora_core::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("tubeora"));
            #[cfg(feature = "rust-backend")]
            let core = Core::new(Some(data_dir.join("rustypipe-cache")))
                .expect("youtube-core init");
            let backend = load_backend(&data_dir);
            let proxy = StreamProxy::default();
            let proxy_clone = proxy.clone();
            tauri::async_runtime::spawn(async move {
                match proxy_clone.start().await {
                    Ok(port) => println!("TubeOra stream proxy on 127.0.0.1:{port}"),
                    Err(e) => eprintln!("stream proxy failed to start: {e}"),
                }
            });
            app.manage(AppState {
                #[cfg(feature = "rust-backend")]
                core: Arc::new(core),
                proxy,
                backend: Mutex::new(backend),
                data_dir,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            search_suggestions,
            search,
            trending,
            video_details,
            player_streams,
            channel_videos,
            get_backend,
            set_backend,
            proxy_url,
            mux_url,
            player_play,
            player_pause,
            player_resume,
            player_seek,
            player_stop,
            player_set_rect
        ])
        .run(tauri::generate_context!())
        .expect("error while running TubeOra");
}
