//! Monitor geometry in physical pixels, and the geometry maths shared by the
//! panel and the overlay.

use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize};

use crate::app_windows;
use crate::error::AppError;

/// A monitor's rectangle in the virtual desktop, in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MonitorGeometry {
    pub position: PhysicalPosition<i32>,
    pub size: PhysicalSize<u32>,
    pub scale_factor: f64,
}

impl From<&Monitor> for MonitorGeometry {
    fn from(monitor: &Monitor) -> Self {
        Self {
            position: *monitor.position(),
            size: *monitor.size(),
            scale_factor: monitor.scale_factor(),
        }
    }
}

/// The primary monitor, falling back to the main window's monitor and then to
/// any monitor (some Wayland compositors do not report a primary one).
pub fn primary_monitor(app: &AppHandle) -> Result<Monitor, AppError> {
    app.primary_monitor()?
        .or_else(|| {
            app.get_webview_window(app_windows::MAIN)
                .and_then(|window| window.current_monitor().ok().flatten())
        })
        .or_else(|| {
            app.available_monitors()
                .ok()
                .and_then(|monitors| monitors.into_iter().next())
        })
        .ok_or(AppError::NoMonitor)
}

pub fn primary(app: &AppHandle) -> Result<MonitorGeometry, AppError> {
    Ok(MonitorGeometry::from(&primary_monitor(app)?))
}

/// Reserve the taskbar for the panel, but include it in captures and marks.
pub fn work_area(monitor: &Monitor) -> MonitorGeometry {
    MonitorGeometry {
        position: monitor.work_area().position,
        size: monitor.work_area().size,
        scale_factor: monitor.scale_factor(),
    }
}

/// Shrinks `size` to fit `bounds` and moves `position` so the window lies
/// entirely inside it.
pub fn fit_within(
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    bounds: &MonitorGeometry,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let size = PhysicalSize::new(
        size.width.min(bounds.size.width),
        size.height.min(bounds.size.height),
    );
    let clamp = |value: i32, origin: i32, window: u32, available: u32| {
        // `size` was clamped above, so the upper bound is never below `origin`.
        let max = origin.saturating_add((available - window) as i32);
        value.clamp(origin, max)
    };
    let position = PhysicalPosition::new(
        clamp(position.x, bounds.position.x, size.width, bounds.size.width),
        clamp(
            position.y,
            bounds.position.y,
            size.height,
            bounds.size.height,
        ),
    );
    (position, size)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(x: i32, y: i32, width: u32, height: u32) -> MonitorGeometry {
        MonitorGeometry {
            position: PhysicalPosition::new(x, y),
            size: PhysicalSize::new(width, height),
            scale_factor: 1.0,
        }
    }

    #[test]
    fn leaves_a_contained_window_alone() {
        let (pos, size) = fit_within(
            PhysicalPosition::new(100, 100),
            PhysicalSize::new(410, 600),
            &monitor(0, 0, 1920, 1080),
        );
        assert_eq!(
            (pos.x, pos.y, size.width, size.height),
            (100, 100, 410, 600)
        );
    }

    #[test]
    fn pulls_a_window_back_from_the_bottom_right_edge() {
        let (pos, _) = fit_within(
            PhysicalPosition::new(1800, 1000),
            PhysicalSize::new(410, 600),
            &monitor(0, 0, 1920, 1080),
        );
        assert_eq!((pos.x, pos.y), (1510, 480));
    }

    #[test]
    fn respects_a_monitor_with_a_negative_origin() {
        let (pos, _) = fit_within(
            PhysicalPosition::new(-5000, -50),
            PhysicalSize::new(310, 62),
            &monitor(-1920, 0, 1920, 1080),
        );
        assert_eq!((pos.x, pos.y), (-1920, 0));
    }

    #[test]
    fn shrinks_a_window_larger_than_the_monitor() {
        let (pos, size) = fit_within(
            PhysicalPosition::new(10, 10),
            PhysicalSize::new(410, 600),
            &monitor(0, 0, 800, 480),
        );
        assert_eq!((pos.x, pos.y, size.width, size.height), (10, 0, 410, 480));
    }
}
