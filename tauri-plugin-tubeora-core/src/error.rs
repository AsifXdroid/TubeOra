// SPDX-License-Identifier: GPL-3.0-or-later

use serde::{Serialize, ser::Serializer};

/// Alias for a [`std::result::Result`] with the error type [`Error`].
pub type Result<T> = std::result::Result<T, Error>;

/// Errors returned by the tubeora-core APIs.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// The call to the Android plugin implementation failed, either because the
    /// arguments could not be serialized, the response could not be deserialized, or the
    /// native side rejected the call (extraction errors surface here verbatim).
    /// Only produced on Android.
    #[cfg(mobile)]
    #[error(transparent)]
    PluginInvoke(#[from] tauri::plugin::mobile::PluginInvokeError),

    /// Extraction is only implemented on Android (NewPipeExtractor runs in the
    /// Kotlin plugin). Desktop builds use the Rust core instead.
    #[error("tubeora-core extraction is Android-only: {0}")]
    Unsupported(String),
}

impl Serialize for Error {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(self.to_string().as_ref())
    }
}
