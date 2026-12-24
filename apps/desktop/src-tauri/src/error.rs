use serde::{Serialize, Serializer};

use crate::capture::CaptureError;

/// Error returned from every command. Serialized as a plain message string so
/// `invoke(...)` rejects with a readable `string` on the JS side.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("a screen capture is already in progress")]
    CaptureBusy,
    #[error("no monitor is available")]
    NoMonitor,
    #[error("window '{0}' does not exist")]
    MissingWindow(&'static str),
    #[error("capture task failed: {0}")]
    TaskFailed(String),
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
