//! Screen capture: a per-OS backend produces raw pixels, `encode` turns them
//! into the data URL the frontend displays and sends for analysis.

pub mod encode;
mod platform;

use serde::Serialize;

use crate::monitor::MonitorGeometry;

pub use platform::WINDOW_HIDE_SETTLE;

/// Result of `capture_screen`, serialized as `{ dataUrl, width, height }`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedScreen {
    pub data_url: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, thiserror::Error)]
pub enum CaptureError {
    #[error("screen capture failed: {0}")]
    Failed(String),
    #[error("could not encode the screenshot: {0}")]
    Encode(#[from] image::ImageError),
}

/// Captures `geometry` (a monitor, in physical pixels) and encodes it.
pub fn capture_monitor(geometry: &MonitorGeometry) -> Result<CapturedScreen, CaptureError> {
    encode::encode_for_analysis(platform::capture(geometry)?)
}
