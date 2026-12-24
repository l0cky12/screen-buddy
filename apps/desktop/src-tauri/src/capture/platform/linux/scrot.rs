//! X11 capture with `scrot`. It grabs the whole X screen, which spans every
//! monitor, so the result is cropped to the captured monitor.

use std::time::Duration;

use image::RgbImage;

use super::crop_to_monitor;
use super::tools::{self, TempPng};
use crate::monitor::MonitorGeometry;

const TIMEOUT: Duration = Duration::from_secs(10);

pub fn capture(geometry: &MonitorGeometry) -> Result<RgbImage, String> {
    let file = TempPng::new();
    let path = file.path().to_string_lossy();
    tools::run("scrot", &["-o", "-z", &path], TIMEOUT)?;
    Ok(crop_to_monitor(file.read_rgb()?, geometry))
}
