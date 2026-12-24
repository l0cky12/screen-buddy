//! X11 capture with `scrot`. It grabs the whole X screen, which spans every
//! monitor, so the result is cropped to the captured monitor.

use std::time::Duration;

use image::RgbImage;

use super::crop_to_monitor;
use super::tools;
use crate::monitor::MonitorGeometry;

const TIMEOUT: Duration = Duration::from_secs(10);

pub fn capture(geometry: &MonitorGeometry) -> Result<RgbImage, String> {
    let file = tools::temp_png()?;
    let path = file.path().to_string_lossy();
    tools::run("scrot", &["-o", "-z", &path], TIMEOUT)?;
    Ok(crop_to_monitor(tools::read_png(file.path())?, geometry))
}
