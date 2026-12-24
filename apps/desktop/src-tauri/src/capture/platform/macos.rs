//! macOS capture through the system `screencapture` tool.
//!
//! The app needs the Screen Recording permission; without it macOS returns an
//! image of the desktop wallpaper only.

use std::fs;
use std::process::Command;
use std::time::Duration;

use image::{ImageFormat, RgbImage};

use crate::capture::CaptureError;
use crate::monitor::MonitorGeometry;

pub const WINDOW_HIDE_SETTLE: Duration = Duration::from_millis(250);

/// `-D 1` is the main display, which is the primary monitor.
pub fn capture(_geometry: &MonitorGeometry) -> Result<RgbImage, CaptureError> {
    let file = tempfile::Builder::new()
        .prefix("screen-buddy-")
        .suffix(".png")
        .tempfile()
        .map_err(|error| {
            CaptureError::Failed(format!("could not create a temporary screenshot: {error}"))
        })?;
    let path = file.path();
    let output = Command::new("screencapture")
        .args(["-x", "-t", "png", "-D", "1"])
        .arg(path)
        .output()
        .map_err(|error| CaptureError::Failed(format!("could not run screencapture: {error}")))?;

    if output.status.success() {
        fs::read(path)
            .map_err(|error| {
                CaptureError::Failed(format!("could not read the screenshot: {error}"))
            })
            .and_then(|bytes| {
                Ok(image::load_from_memory_with_format(
                    &bytes,
                    ImageFormat::Png,
                )?)
            })
            .map(|image| image.to_rgb8())
    } else {
        Err(CaptureError::Failed(format!(
            "screencapture exited with {}: {}",
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        )))
    }
}
