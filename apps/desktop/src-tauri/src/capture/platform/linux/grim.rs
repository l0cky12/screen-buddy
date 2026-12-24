//! Wayland capture with `grim` (wlroots compositors, Sway, Hyprland, and others
//! that implement wlr-screencopy).

use std::time::Duration;

use image::RgbImage;

use super::tools::{self, TempPng};
use crate::monitor::MonitorGeometry;

const TIMEOUT: Duration = Duration::from_secs(10);

/// `grim -g` takes logical (compositor) coordinates; the output image is at the
/// output's native resolution.
fn region_argument(geometry: &MonitorGeometry) -> String {
    let scale = geometry.scale_factor.max(1.0);
    let logical = |physical: f64| (physical / scale).round() as i64;
    format!(
        "{},{} {}x{}",
        logical(f64::from(geometry.position.x)),
        logical(f64::from(geometry.position.y)),
        logical(f64::from(geometry.size.width)),
        logical(f64::from(geometry.size.height)),
    )
}

pub fn capture(geometry: &MonitorGeometry) -> Result<RgbImage, String> {
    let file = TempPng::new();
    let path = file.path().to_string_lossy();
    tools::run("grim", &["-g", &region_argument(geometry), &path], TIMEOUT)?;
    file.read_rgb()
}

#[cfg(test)]
mod tests {
    use tauri::{PhysicalPosition, PhysicalSize};

    use super::*;

    #[test]
    fn converts_the_physical_monitor_rectangle_to_logical_coordinates() {
        let geometry = MonitorGeometry {
            position: PhysicalPosition::new(3840, 0),
            size: PhysicalSize::new(3840, 2160),
            scale_factor: 2.0,
        };
        assert_eq!(region_argument(&geometry), "1920,0 1920x1080");
    }
}
