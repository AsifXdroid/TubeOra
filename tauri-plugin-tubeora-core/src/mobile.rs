// SPDX-License-Identifier: GPL-3.0-or-later

use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;
use tauri::{
    AppHandle, Runtime,
    plugin::{PluginApi, PluginHandle},
};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.tubeora.core";

// initializes the Kotlin plugin class
pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<TubeoraCore<R>> {
    #[cfg(target_os = "android")]
    {
        let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "TubeoraCorePlugin")?;
        Ok(TubeoraCore(handle))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = api;
        // iOS has no tubeora-core implementation; the router falls back to
        // the Rust core there. `register_android_plugin` is Android-only, so
        // this branch only exists to keep the crate compiling on iOS.
        Err(crate::Error::Unsupported(
            "no native tubeora-core plugin on this platform".to_string(),
        ))
    }
}

/// Access to the tubeora-core extraction APIs.
///
/// Every method returns the DTO JSON exactly as the frontend contract defines
/// it (`app/src/api/youtube.ts`). Calls block on native extraction, so they
/// run on a blocking thread pool via [`tauri::async_runtime::spawn_blocking`]
/// and are safe to await from async Tauri commands.
pub struct TubeoraCore<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Clone for TubeoraCore<R> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

impl<R: Runtime> TubeoraCore<R> {
    /// Runs a mobile plugin command on a blocking thread and returns its JSON.
    async fn call<P: Serialize + Send + 'static>(
        &self,
        command: &'static str,
        payload: P,
    ) -> crate::Result<Value> {
        let handle = self.0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            handle
                .run_mobile_plugin::<Value>(command, payload)
                .map_err(crate::Error::from)
        })
        .await
        .map_err(|e| crate::Error::Unsupported(format!("extraction task failed: {e}")))?
    }

    /// Search suggestions for `query`. Returns a JSON array of strings.
    ///
    /// The Kotlin side resolves with `{"suggestions": [...]}` because Tauri
    /// Android invokes resolve with a JSObject; this method unwraps it.
    pub async fn search_suggestions(&self, query: &str) -> crate::Result<Value> {
        let value = self
            .call(
                "searchSuggestions",
                QueryPayload {
                    query: query.to_string(),
                },
            )
            .await?;
        Ok(value
            .get("suggestions")
            .cloned()
            .unwrap_or(Value::Array(Vec::new())))
    }

    /// Search YouTube for `query` with a filter chip id. Returns a `SearchDto` JSON object.
    pub async fn search(
        &self,
        query: &str,
        filter: &str,
        next_page: Option<&str>,
    ) -> crate::Result<Value> {
        self.call(
            "search",
            SearchPayload {
                query: query.to_string(),
                filter: filter.to_string(),
                next_page: next_page.map(str::to_string),
            },
        )
        .await
    }

    /// Home feed (trending kiosk, discover fallback). Returns a `HomeDto`.
    /// `next_page` continues a feed session started by an earlier call.
    pub async fn home_feed(&self, next_page: Option<&str>) -> crate::Result<Value> {
        self.call(
            "homeFeed",
            HomePayload {
                next_page: next_page.map(str::to_string),
            },
        )
        .await
    }

    /// Video details + recommendations. Returns a `VideoDetailsDto`.
    pub async fn video_details(&self, id: &str) -> crate::Result<Value> {
        self.call(
            "videoDetails",
            IdPayload {
                id: id.to_string(),
            },
        )
        .await
    }

    /// Playable streams for a video. Returns a `PlayerStreamsDto`
    /// (stream objects include the Rust-side `itag` field).
    pub async fn player_streams(&self, id: &str) -> crate::Result<Value> {
        self.call(
            "playerStreams",
            IdPayload {
                id: id.to_string(),
            },
        )
        .await
    }

    /// Channel metadata + latest videos. Returns a `ChannelDto`.
    pub async fn channel_videos(
        &self,
        id: &str,
        next_page: Option<&str>,
    ) -> crate::Result<Value> {
        self.call(
            "channelVideos",
            ChannelPayload {
                id: id.to_string(),
                next_page: next_page.map(str::to_string),
            },
        )
        .await
    }

    pub async fn bg_service_update(
        &self,
        title: &str,
        artist: &str,
        playing: bool,
    ) -> crate::Result<()> {
        let _ = self
            .call(
                "bgServiceUpdate",
                BgMediaPayload {
                    title: title.to_string(),
                    artist: artist.to_string(),
                    playing,
                },
            )
            .await?;
        Ok(())
    }

    pub async fn bg_service_stop(&self) -> crate::Result<()> {
        let _ = self.call("bgServiceStop", EmptyPayload {}).await?;
        Ok(())
    }
}

#[derive(Serialize)]
struct QueryPayload {
    query: String,
}

#[derive(Serialize)]
struct SearchPayload {
    query: String,
    filter: String,
    next_page: Option<String>,
}

#[derive(Serialize)]
struct IdPayload {
    id: String,
}

#[derive(Serialize)]
struct ChannelPayload {
    id: String,
    next_page: Option<String>,
}

#[derive(Serialize)]
struct HomePayload {
    next_page: Option<String>,
}

#[derive(Serialize)]
struct BgMediaPayload {
    title: String,
    artist: String,
    playing: bool,
}

#[derive(Serialize)]
struct EmptyPayload {}
