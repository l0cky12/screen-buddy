use serde::{Serialize, Serializer};

use crate::capture::CaptureError;

/// Error returned from every command. Serialized as a plain message string so
/// `invoke(...)` rejects with a readable `string` on the JS side. Messages never
/// contain a key, a question or a provider's reply.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("A screen capture is already in progress.")]
    CaptureBusy,
    #[error("No display is available.")]
    NoMonitor,
    #[error("Your displays changed since this screenshot. Capture the screen again.")]
    DisplayChanged,
    #[error("The marks couldn’t be placed over your screen. Try capturing again.")]
    OverlayMisplaced,
    #[error("window '{0}' does not exist")]
    MissingWindow(&'static str),
    #[error("Enter a key to use this provider.")]
    MissingKey,
    #[error("The key couldn’t be stored: {0}")]
    KeyStore(String),
    #[error("Your settings couldn’t be saved: {0}")]
    Settings(#[from] std::io::Error),
    #[error("The provider couldn’t be reached.")]
    Unreachable,
    #[error("The provider’s reply was too large.")]
    ReplyTooLarge,
    #[error("The request was cancelled.")]
    Cancelled,
    #[error("{0}")]
    Dictation(&'static str),
    #[error("background task failed: {0}")]
    TaskFailed(String),
    #[error("{0}")]
    Setup(String),
    #[error(transparent)]
    Capture(#[from] CaptureError),
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}
