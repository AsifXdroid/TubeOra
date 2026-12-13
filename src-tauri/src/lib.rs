mod stream_proxy;

use std::sync::Arc;

use stream_proxy::StreamProxy;
use tauri::{Manager, State};
use youtube_core::{
    ChannelDto, Core, HomeDto, PlayerStreamsDto, SearchDto, VideoDetailsDto,
};

pub struct AppState {
    core: Arc<Core>,
    proxy: StreamProxy,
}

fn err<T>(r: youtube_core::CoreResult<T>) -> Result<T, String> {
    r.map_err(|e| e.to_string())
}

#[tauri::command]
async fn search_suggestions(state: State<'_, AppState>, query: String) -> Result<Vec<String>, String> {
    err(state.core.search_suggestions(&query).await)
}

#[tauri::command]
async fn search(state: State<'_, AppState>, query: String) -> Result<SearchDto, String> {
    err(state.core.search(&query).await)
}

#[tauri::command]
async fn trending(state: State<'_, AppState>) -> Result<HomeDto, String> {
    err(state.core.home_feed().await)
}

#[tauri::command]
async fn video_details(state: State<'_, AppState>, id: String) -> Result<VideoDetailsDto, String> {
    err(state.core.video_details(&id).await)
}

#[tauri::command]
async fn player_streams(state: State<'_, AppState>, id: String) -> Result<PlayerStreamsDto, String> {
    err(state.core.player_streams(&id).await)
}

#[tauri::command]
async fn channel_videos(state: State<'_, AppState>, id: String) -> Result<ChannelDto, String> {
    err(state.core.channel_videos(&id).await)
}

/// Register an upstream stream URL with the local proxy and return the
/// 127.0.0.1 URL the <video> element should load.
#[tauri::command]
async fn proxy_url(state: State<'_, AppState>, url: String) -> Result<String, String> {
    Ok(state.proxy.url_for(&url).await)
}

/// Register a video-only + audio-only pair for on-the-fly ffmpeg remuxing
/// and return the 127.0.0.1 URL the <video> element should load.
#[tauri::command]
async fn mux_url(
    state: State<'_, AppState>,
    video_url: String,
    audio_url: String,
) -> Result<String, String> {
    Ok(state.proxy.mux_url_for(&video_url, &audio_url).await)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_haptics::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("tubeora"));
            let core = Core::new(Some(data_dir.join("rustypipe-cache")))
                .expect("youtube-core init");
            let proxy = StreamProxy::default();
            let proxy_clone = proxy.clone();
            tauri::async_runtime::spawn(async move {
                match proxy_clone.start().await {
                    Ok(port) => println!("TubeOra stream proxy on 127.0.0.1:{port}"),
                    Err(e) => eprintln!("stream proxy failed to start: {e}"),
                }
            });
            app.manage(AppState {
                core: Arc::new(core),
                proxy,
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
            proxy_url,
            mux_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running TubeOra");
}
