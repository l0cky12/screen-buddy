//! Linux capture. Backends are tried in order until one works:
//!
//! * Wayland session: `grim`, then the xdg-desktop-portal Screenshot API.
//! * X11 session: `scrot`, then the xdg-desktop-portal Screenshot API.
//!
//! Each backend is `fn(&MonitorGeometry) -> Result<RgbImage, String>` where the
//! error says what went wrong (usually "tool not installed").

mod grim;
mod portal;
mod scrot;
mod tools;

use std::time::Duration;

use image::imageops;
use image::RgbImage;

use crate::capture::CaptureError;
use crate::monitor::MonitorGeometry;

pub const WINDOW_HIDE_SETTLE: Duration = Duration::from_millis(300);

type Backend = fn(&MonitorGeometry) -> Result<RgbImage, String>;

fn is_wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some_and(|value| !value.is_empty())
        || std::env::var("XDG_SESSION_TYPE").is_ok_and(|value| value == "wayland")
}

fn backends() -> Vec<(&'static str, Backend)> {
    if is_wayland() {
        vec![
            ("grim", grim::capture),
            ("xdg-desktop-portal", portal::capture),
        ]
    } else {
        vec![
            ("scrot", scrot::capture),
            ("xdg-desktop-portal", portal::capture),
        ]
    }
}

pub fn capture(geometry: &MonitorGeometry) -> Result<RgbImage, CaptureError> {
    let mut failures = Vec::new();
    for (name, backend) in backends() {
        match backend(geometry) {
            Ok(image) => return Ok(image),
            Err(reason) => failures.push(format!("{name}: {reason}")),
        }
    }
    Err(CaptureError::Failed(format!(
        "no capture backend worked ({})",
        failures.join("; ")
    )))
}

/// Backends that grab the whole desktop are cropped to the captured monitor.
/// A capture that is not larger than the monitor is returned as it is.
fn crop_to_monitor(image: RgbImage, geometry: &MonitorGeometry) -> RgbImage {
    let (image_width, image_height) = image.dimensions();
    let (width, height) = (geometry.size.width, geometry.size.height);
    if image_width <= width && image_height <= height {
        return image;
    }
    let x = u32::try_from(geometry.position.x).unwrap_or(0);
    let y = u32::try_from(geometry.position.y).unwrap_or(0);
    let width = width.min(image_width.saturating_sub(x));
    let height = height.min(image_height.saturating_sub(y));
    if width == 0 || height == 0 {
        return image;
    }
    imageops::crop_imm(&image, x, y, width, height).to_image()
}

#[cfg(test)]
mod tests {
    use tauri::{PhysicalPosition, PhysicalSize};

    use super::*;

    fn monitor(x: i32, y: i32, width: u32, height: u32) -> MonitorGeometry {
        MonitorGeometry {
            position: PhysicalPosition::new(x, y),
            size: PhysicalSize::new(width, height),
            scale_factor: 1.0,
        }
    }

    #[test]
    fn crops_a_desktop_capture_to_the_second_monitor() {
        let desktop = RgbImage::new(3000, 1080);
        let cropped = crop_to_monitor(desktop, &monitor(1920, 0, 1080, 1080));
        assert_eq!(cropped.dimensions(), (1080, 1080));
    }

    #[test]
    fn keeps_a_capture_that_already_matches_the_monitor() {
        let image = RgbImage::new(1920, 1080);
        let kept = crop_to_monitor(image, &monitor(0, 0, 1920, 1080));
        assert_eq!(kept.dimensions(), (1920, 1080));
    }

    #[test]
    fn keeps_a_capture_when_the_monitor_lies_outside_it() {
        let image = RgbImage::new(2000, 1080);
        let kept = crop_to_monitor(image, &monitor(5000, 0, 1920, 1080));
        assert_eq!(kept.dimensions(), (2000, 1080));
    }
}
