// SPDX-License-Identifier: GPL-3.0-or-later

//! TubeOra extraction core plugin.
//!
//! Wraps NewPipeExtractor (GPL-3.0-or-later, TeamNewPipe) behind the exact
//! JSON DTO contract the TubeOra frontend already speaks
//! (`app/src/api/youtube.ts`). On Android the extraction runs in the Kotlin
//! plugin (`com.tubeora.core.TubeoraCorePlugin`); on desktop every call
//! returns [`Error::Unsupported`] and the app keeps using the Rust core.
//!
//! The public API returns `serde_json::Value` so the app's command router can
//! forward DTOs to the frontend without a second copy of the DTO types.

use tauri::{
    Manager, Runtime,
    plugin::{Builder, TauriPlugin},
};

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

mod error;

pub use error::{Error, Result};

#[cfg(desktop)]
pub use desktop::TubeoraCore;
#[cfg(mobile)]
pub use mobile::TubeoraCore;

/// Extensions to [`tauri::App`], [`tauri::AppHandle`], [`tauri::WebviewWindow`],
/// [`tauri::Webview`] and [`tauri::Window`] to access the tubeora-core APIs.
pub trait TubeoraCoreExt<R: Runtime> {
    /// Returns a handle to the [`TubeoraCore`] APIs.
    fn tubeora_core(&self) -> &TubeoraCore<R>;
}

impl<R: Runtime, T: Manager<R>> crate::TubeoraCoreExt<R> for T {
    fn tubeora_core(&self) -> &TubeoraCore<R> {
        self.state::<TubeoraCore<R>>().inner()
    }
}

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("tubeora-core")
        .setup(|app, api| {
            #[cfg(mobile)]
            let core = mobile::init(app, api)?;
            #[cfg(desktop)]
            let core = desktop::init(app, api)?;
            app.manage(core);
            Ok(())
        })
        .build()
}
