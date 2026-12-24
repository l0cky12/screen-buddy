use std::time::Duration;

use image::RgbImage;

use crate::capture::CaptureError;
use crate::monitor::MonitorGeometry;

pub const WINDOW_HIDE_SETTLE: Duration = Duration::from_millis(0);

pub fn capture(_geometry: &MonitorGeometry) -> Result<RgbImage, CaptureError> {
    Err(CaptureError::Failed(
        "screen capture is not supported on this operating system".into(),
    ))
}
