#[cfg(feature = "rust-backend")]
pub mod engines;
pub mod stream_proxy;
#[cfg(all(feature = "rust-backend", not(target_os = "android")))]
pub mod youtubejs_fallback;
#[cfg(all(feature = "rust-backend", not(target_os = "android")))]
pub mod ytdlp_fallback;

use std::path::PathBuf;
use std::sync::Mutex;

#[cfg(feature = "rust-backend")]
use std::sync::Arc;

use stream_proxy::{has_ffmpeg, StreamProxy};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_tubeora_core::TubeoraCoreExt;

#[cfg(feature = "rust-backend")]
use youtube_core::{
    ChannelDto, Core, HomeDto, MusicHomeDto, MusicSectionDto, PlayerStreamsDto, SearchDto,
    SongDto,
    VideoDetailsDto,
};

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
        #[serde(default)]
        pub next_page: Option<String>,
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
        #[serde(default)]
        pub language: Option<String>,
        #[serde(default = "default_true")]
        pub is_original: bool,
        #[serde(default = "default_true")]
        pub is_default: bool,
    }

    fn default_true() -> bool {
        true
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct PlayerStreamsDto {
        pub progressive: Option<StreamDto>,
        pub video_streams: Vec<StreamDto>,
        pub video_only_streams: Vec<StreamDto>,
        pub audio_streams: Vec<AudioStreamDto>,
        pub hls_manifest_url: Option<String>,
        pub expires_in_seconds: u32,
        #[serde(default)]
        pub duration_secs: Option<u32>,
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
        #[serde(default)]
        pub next_page: Option<String>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct SongDto {
        pub id: String,
        pub title: String,
        pub artist: String,
        pub artist_id: Option<String>,
        pub album: Option<String>,
        pub thumbnail: Option<String>,
        pub duration_secs: Option<u32>,
        pub plays_text: Option<String>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct MusicSectionDto {
        pub title: String,
        pub songs: Vec<SongDto>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    pub struct MusicHomeDto {
        pub sections: Vec<MusicSectionDto>,
    }
}

#[cfg(all(not(feature = "rust-backend"), target_os = "android"))]
use dto_mirrors::MusicSectionDto;
#[cfg(not(feature = "rust-backend"))]
use dto_mirrors::{
    ChannelDto, HomeDto, MusicHomeDto, PlayerStreamsDto, SearchDto, SongDto, VideoDetailsDto,
};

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

#[cfg(not(feature = "rust-backend"))]
fn rust_excluded<T>() -> Result<T, String> {
    Err("rust: Rust core excluded from this build".to_string())
}

async fn newpipe_suggestions(app: &AppHandle, query: &str) -> Result<Vec<String>, String> {
    let value = app
        .tubeora_core()
        .search_suggestions(query)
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
                let res = engines::search_suggestions(&state.core, &query).await;
                if res.as_ref().is_ok_and(|v| !v.is_empty()) || !cfg!(target_os = "android") {
                    return res;
                }
                if let Ok(np) = newpipe_suggestions(&app, &query).await {
                    return Ok(np);
                }
                Ok(Vec::new())
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                if cfg!(target_os = "android") {
                    return Ok(newpipe_suggestions(&app, &query).await.unwrap_or_default());
                }
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            if let Ok(np) = newpipe_suggestions(&app, &query).await {
                if !np.is_empty() || query.trim().is_empty() {
                    return Ok(np);
                }
            }
            #[cfg(feature = "rust-backend")]
            {
                return Ok(engines::search_suggestions(&state.core, &query)
                    .await
                    .unwrap_or_default());
            }
            #[cfg(not(feature = "rust-backend"))]
            Ok(Vec::new())
        }
    }
}

#[tauri::command]
async fn search(
    app: AppHandle,
    state: State<'_, AppState>,
    query: String,
    filter: Option<String>,
    next_page: Option<String>,
) -> Result<SearchDto, String> {
    let filter = filter.unwrap_or_else(|| "all".to_string());
    match current_backend(&state) {
        Backend::Rust => {
            #[cfg(feature = "rust-backend")]
            {
                match engines::search_page(&state.core, &query, &filter, next_page.as_deref()).await
                {
                    Ok(v) => Ok(v),
                    Err(e) => {
                        if cfg!(target_os = "android") && next_page.is_none() {
                            if let Ok(fb) = decode_newpipe(
                                app.tubeora_core().search(&query, &filter, None).await,
                            ) {
                                return Ok(fb);
                            }
                        }
                        Err(e)
                    }
                }
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                if cfg!(target_os = "android") {
                    return decode_newpipe(
                        app.tubeora_core()
                            .search(&query, &filter, next_page.as_deref())
                            .await,
                    );
                }
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            let np = decode_newpipe::<SearchDto>(
                app.tubeora_core()
                    .search(&query, &filter, next_page.as_deref())
                    .await,
            );
            match np {
                Ok(v) if !v.videos.is_empty() || !v.channels.is_empty() || next_page.is_some() => {
                    Ok(v)
                }
                Ok(empty) => {
                    #[cfg(feature = "rust-backend")]
                    {
                        if let Ok(fb) = engines::search_page(&state.core, &query, &filter, None).await {
                            if !fb.videos.is_empty() || !fb.channels.is_empty() {
                                return Ok(fb);
                            }
                        }
                    }
                    Ok(empty)
                }
                Err(np_err) => {
                    #[cfg(feature = "rust-backend")]
                    {
                        if next_page.is_none() {
                            if let Ok(fb) =
                                engines::search_page(&state.core, &query, &filter, None).await
                            {
                                return Ok(fb);
                            }
                        }
                    }
                    Err(np_err)
                }
            }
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
                match engines::home_feed_page(&state.core, next_page.as_deref()).await {
                    Ok(v) => Ok(v),
                    Err(e) => {
                        if cfg!(target_os = "android") && next_page.is_none() {
                            if let Ok(fb) = decode_newpipe(app.tubeora_core().home_feed(None).await) {
                                return Ok(fb);
                            }
                        }
                        Err(e)
                    }
                }
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                if cfg!(target_os = "android") {
                    return decode_newpipe(app.tubeora_core().home_feed(next_page.as_deref()).await);
                }
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            let np = decode_newpipe::<HomeDto>(
                app.tubeora_core().home_feed(next_page.as_deref()).await,
            );
            match np {
                Ok(v) if !v.videos.is_empty() => Ok(v),
                Ok(_) | Err(_) if next_page.is_none() => {
                    #[cfg(feature = "rust-backend")]
                    {
                        if let Ok(fb) = engines::home_feed_page(&state.core, None).await {
                            if !fb.videos.is_empty() {
                                return Ok(fb);
                            }
                        }
                    }
                    np
                }
                _ => np,
            }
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
                match engines::video_details(&state.core, &id).await {
                    Ok(v) => Ok(v),
                    Err(e) => {
                        if cfg!(target_os = "android") {
                            if let Ok(fb) = decode_newpipe(app.tubeora_core().video_details(&id).await) {
                                return Ok(fb);
                            }
                        }
                        Err(e)
                    }
                }
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                if cfg!(target_os = "android") {
                    return decode_newpipe(app.tubeora_core().video_details(&id).await);
                }
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            let np = decode_newpipe::<VideoDetailsDto>(app.tubeora_core().video_details(&id).await);
            match np {
                Ok(v) => Ok(v),
                Err(np_err) => {
                    #[cfg(feature = "rust-backend")]
                    {
                        if let Ok(fb) = engines::video_details(&state.core, &id).await {
                            return Ok(fb);
                        }
                    }
                    Err(np_err)
                }
            }
        }
    }
}

#[tauri::command]
async fn player_streams(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    prefer_fallback: Option<bool>,
) -> Result<PlayerStreamsDto, String> {
    let fallback = prefer_fallback.unwrap_or(false);
    let np_first = match current_backend(&state) {
        Backend::NewPipe => !fallback,
        Backend::Rust => fallback && cfg!(target_os = "android"),
    };

    if np_first {
        let np = decode_newpipe::<PlayerStreamsDto>(app.tubeora_core().player_streams(&id).await);
        match np {
            Ok(v)
                if v.progressive.is_some()
                    || !v.video_streams.is_empty()
                    || (!v.video_only_streams.is_empty() && !v.audio_streams.is_empty())
                    || v.hls_manifest_url.as_deref().is_some_and(|u| !u.is_empty()) =>
            {
                return Ok(v);
            }
            _ => {
                #[cfg(feature = "rust-backend")]
                {
                    if let Ok(fb) = engines::player_streams_with_opts(&state.core, &id, fallback).await {
                        return Ok(fb);
                    }
                }
                return np;
            }
        }
    }

    #[cfg(feature = "rust-backend")]
    {
        match engines::player_streams_with_opts(&state.core, &id, fallback).await {
            Ok(v) => Ok(v),
            Err(e) => {
                if cfg!(target_os = "android") {
                    if let Ok(fb) = decode_newpipe(app.tubeora_core().player_streams(&id).await) {
                        return Ok(fb);
                    }
                }
                Err(e)
            }
        }
    }
    #[cfg(not(feature = "rust-backend"))]
    {
        if cfg!(target_os = "android") {
            return decode_newpipe(app.tubeora_core().player_streams(&id).await);
        }
        rust_excluded()
    }
}

#[tauri::command]
async fn channel_videos(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    next_page: Option<String>,
) -> Result<ChannelDto, String> {
    match current_backend(&state) {
        Backend::Rust => {
            #[cfg(feature = "rust-backend")]
            {
                match engines::channel_videos_page(&state.core, &id, next_page.as_deref()).await {
                    Ok(v) => Ok(v),
                    Err(e) => {
                        if cfg!(target_os = "android") && next_page.is_none() {
                            if let Ok(fb) = decode_newpipe(
                                app.tubeora_core().channel_videos(&id, None).await,
                            ) {
                                return Ok(fb);
                            }
                        }
                        Err(e)
                    }
                }
            }
            #[cfg(not(feature = "rust-backend"))]
            {
                if cfg!(target_os = "android") {
                    return decode_newpipe(
                        app.tubeora_core()
                            .channel_videos(&id, next_page.as_deref())
                            .await,
                    );
                }
                rust_excluded()
            }
        }
        Backend::NewPipe => {
            let np = decode_newpipe::<ChannelDto>(
                app.tubeora_core()
                    .channel_videos(&id, next_page.as_deref())
                    .await,
            );
            match np {
                Ok(v) if !v.videos.is_empty() || next_page.is_some() => Ok(v),
                _ if next_page.is_none() => {
                    #[cfg(feature = "rust-backend")]
                    {
                        if let Ok(fb) = engines::channel_videos_page(&state.core, &id, None).await {
                            return Ok(fb);
                        }
                    }
                    np
                }
                _ => np,
            }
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

#[derive(serde::Serialize)]
struct ProxyCapabilities {
    has_ffmpeg: bool,
    port: u16,
}

#[tauri::command]
async fn proxy_capabilities(state: State<'_, AppState>) -> Result<ProxyCapabilities, String> {
    Ok(ProxyCapabilities {
        has_ffmpeg: has_ffmpeg(),
        port: state.proxy.port().await,
    })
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

#[tauri::command]
async fn hls_url(state: State<'_, AppState>, url: String) -> Result<String, String> {
    Ok(state.proxy.hls_url_for(&url).await)
}

#[tauri::command]
async fn music_home(
    app: AppHandle,
    state: State<'_, AppState>,
    seeds: Option<Vec<String>>,
) -> Result<MusicHomeDto, String> {
    let seed_list = seeds.unwrap_or_default();
    #[cfg(feature = "rust-backend")]
    {
        if let Ok(m) = engines::music_home(&state.core, &seed_list).await {
            return Ok(m);
        }
    }
    #[cfg(target_os = "android")]
    {
        if let Ok(s) = decode_newpipe::<SearchDto>(
            app.tubeora_core()
                .search("top hit songs music", "videos", None)
                .await,
        ) {
            let songs: Vec<SongDto> = s
                .videos
                .into_iter()
                .filter(|v| !v.is_short && !v.is_live)
                .map(|v| SongDto {
                    id: v.id,
                    title: v.title,
                    artist: v.channel_name.unwrap_or_else(|| "Artist".to_string()),
                    artist_id: v.channel_id,
                    album: None,
                    thumbnail: v.thumbnail,
                    duration_secs: v.duration_secs,
                    plays_text: v.published_text,
                })
                .collect();
            if !songs.is_empty() {
                return Ok(MusicHomeDto {
                    sections: vec![MusicSectionDto {
                        title: "Quick Picks".to_string(),
                        songs,
                    }],
                });
            }
        }
    }
    let _ = (app, state, seed_list);
    Err("music home unavailable".to_string())
}

#[tauri::command]
async fn music_search(
    app: AppHandle,
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<SongDto>, String> {
    #[cfg(feature = "rust-backend")]
    {
        if let Ok(songs) = engines::music_search(&state.core, &query).await {
            if !songs.is_empty() {
                return Ok(songs);
            }
        }
    }
    #[cfg(target_os = "android")]
    {
        let q = if query.to_lowercase().contains("song") {
            query.clone()
        } else {
            format!("{query} song")
        };
        if let Ok(s) = decode_newpipe::<SearchDto>(
            app.tubeora_core().search(&q, "videos", None).await,
        ) {
            return Ok(s
                .videos
                .into_iter()
                .filter(|v| !v.is_short && !v.is_live)
                .map(|v| SongDto {
                    id: v.id,
                    title: v.title,
                    artist: v.channel_name.unwrap_or_else(|| "Artist".to_string()),
                    artist_id: v.channel_id,
                    album: None,
                    thumbnail: v.thumbnail,
                    duration_secs: v.duration_secs,
                    plays_text: v.published_text,
                })
                .collect());
        }
    }
    let _ = (app, state, query);
    Ok(Vec::new())
}

#[tauri::command]
async fn music_recommend(
    app: AppHandle,
    state: State<'_, AppState>,
    seeds: Option<Vec<String>>,
) -> Result<Vec<SongDto>, String> {
    let seed_list = seeds.unwrap_or_default();
    #[cfg(feature = "rust-backend")]
    {
        if let Ok(songs) = engines::music_recommend(&state.core, &seed_list).await {
            if !songs.is_empty() {
                return Ok(songs);
            }
        }
    }
    #[cfg(target_os = "android")]
    {
        if let Some(first) = seed_list.first() {
            if let Ok(d) =
                decode_newpipe::<VideoDetailsDto>(app.tubeora_core().video_details(first).await)
            {
                return Ok(d
                    .recommended
                    .into_iter()
                    .filter(|v| !v.is_short && !v.is_live)
                    .map(|v| SongDto {
                        id: v.id,
                        title: v.title,
                        artist: v.channel_name.unwrap_or_else(|| "Artist".to_string()),
                        artist_id: v.channel_id,
                        album: None,
                        thumbnail: v.thumbnail,
                        duration_secs: v.duration_secs,
                        plays_text: None,
                    })
                    .collect());
            }
        }
    }
    let _ = (app, state, seed_list);
    Ok(Vec::new())
}

#[tauri::command]
async fn bg_service_update(
    app: AppHandle,
    title: String,
    artist: String,
    playing: bool,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        app.tubeora_core()
            .bg_service_update(&title, &artist, playing)
            .await
            .map_err(|e| format!("bg_service: {e}"))?;
    }
    let _ = (app, title, artist, playing);
    Ok(())
}

#[tauri::command]
async fn bg_service_stop(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        app.tubeora_core()
            .bg_service_stop()
            .await
            .map_err(|e| format!("bg_service: {e}"))?;
    }
    let _ = app;
    Ok(())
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
            proxy_capabilities,
            proxy_url,
            mux_url,
            hls_url,
            music_home,
            music_search,
            music_recommend,
            bg_service_update,
            bg_service_stop,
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
