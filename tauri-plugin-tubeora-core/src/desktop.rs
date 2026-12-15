// SPDX-License-Identifier: GPL-3.0-or-later

use serde::de::DeserializeOwned;
use serde_json::Value;
use tauri::{AppHandle, Runtime, plugin::PluginApi};

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<TubeoraCore<R>> {
    Ok(TubeoraCore(app.clone()))
}

/// Desktop stub: extraction lives in the Android Kotlin plugin
/// (NewPipeExtractor). Desktop builds use the Rust core; every call here
/// returns [`crate::Error::Unsupported`].
pub struct TubeoraCore<R: Runtime>(AppHandle<R>);

impl<R: Runtime> Clone for TubeoraCore<R> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

fn unsupported<T>() -> crate::Result<T> {
    Err(crate::Error::Unsupported(
        "NewPipeExtractor core runs on Android only".to_string(),
    ))
}

impl<R: Runtime> TubeoraCore<R> {
    pub async fn search_suggestions(&self, _query: &str) -> crate::Result<Value> {
        unsupported()
    }

    pub async fn search(
        &self,
        _query: &str,
        _filter: &str,
        _next_page: Option<&str>,
    ) -> crate::Result<Value> {
        unsupported()
    }

    pub async fn home_feed(&self, _next_page: Option<&str>) -> crate::Result<Value> {
        unsupported()
    }

    pub async fn video_details(&self, _id: &str) -> crate::Result<Value> {
        unsupported()
    }

    pub async fn player_streams(&self, _id: &str) -> crate::Result<Value> {
        unsupported()
    }

    pub async fn channel_videos(
        &self,
        _id: &str,
        _next_page: Option<&str>,
    ) -> crate::Result<Value> {
        unsupported()
    }
}
