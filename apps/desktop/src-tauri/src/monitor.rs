//! Monitor geometry in physical pixels, and the geometry maths shared by the
//! panel and the overlay.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize};

use crate::app_windows;
use crate::error::AppError;

/// A monitor's rectangle in the virtual desktop, in physical pixels. The
/// frontend holds on to the one it captured and hands it back to place marks.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub struct MonitorGeometry {
    pub position: PhysicalPosition<i32>,
    pub size: PhysicalSize<u32>,
    pub scale_factor: f64,
}

impl MonitorGeometry {
    /// Whether both cover the same pixels. The scale does not affect alignment.
    pub fn same_place(&self, other: &Self) -> bool {
        self.position == other.position && self.size == other.size
    }

    fn contains(&self, point: PhysicalPosition<f64>) -> bool {
        let inside = |value: f64, origin: i32, length: u32| {
            (f64::from(origin)..f64::from(origin) + f64::from(length)).contains(&value)
        };
        inside(point.x, self.position.x, self.size.width)
            && inside(point.y, self.position.y, self.size.height)
    }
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

/// The primary monitor, falling back to the pill's monitor and then to any
/// monitor (some Wayland compositors do not report a primary one).
pub fn primary_monitor(app: &AppHandle) -> Result<Monitor, AppError> {
    app.primary_monitor()?
        .or_else(|| {
            app.get_webview_window(app_windows::PILL)
                .and_then(|window| window.current_monitor().ok().flatten())
        })
        .or_else(|| {
            app.available_monitors()
                .ok()
                .and_then(|monitors| monitors.into_iter().next())
        })
        .ok_or(AppError::NoMonitor)
}

pub fn all(app: &AppHandle) -> Result<Vec<MonitorGeometry>, AppError> {
    Ok(app
        .available_monitors()?
        .iter()
        .map(MonitorGeometry::from)
        .collect())
}

/// The monitor to capture: the one with the mouse pointer. For a button that is
/// the button's own screen; for the shortcut it is where the student is working.
pub fn under_pointer(app: &AppHandle) -> Result<MonitorGeometry, AppError> {
    let pointed = app
        .cursor_position()
        .ok()
        .and_then(|pointer| find(&all(app).ok()?, pointer));
    match pointed {
        Some(monitor) => Ok(monitor),
        None => Ok(MonitorGeometry::from(&primary_monitor(app)?)),
    }
}

fn find(monitors: &[MonitorGeometry], point: PhysicalPosition<f64>) -> Option<MonitorGeometry> {
    monitors
        .iter()
        .copied()
        .find(|monitor| monitor.contains(point))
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
    fn finds_the_monitor_under_the_pointer_across_mixed_scales() {
        // A 4K laptop panel at 200%, with a 1080p monitor to its left and one above.
        let mut laptop = monitor(0, 0, 3840, 2160);
        laptop.scale_factor = 2.0;
        let left = monitor(-1920, 540, 1920, 1080);
        let above = monitor(960, -1080, 1920, 1080);
        let desk = [laptop, left, above];
        let at = |x, y| find(&desk, PhysicalPosition::new(x, y));
        assert_eq!(at(0.0, 0.0), Some(laptop));
        assert_eq!(at(3839.0, 2159.0), Some(laptop));
        assert_eq!(at(-1.0, 600.0), Some(left));
        assert_eq!(at(1000.0, -1.0), Some(above));
        // The gap above the left monitor belongs to no screen.
        assert_eq!(at(-1.0, 100.0), None);
    }

    #[test]
    fn a_capture_still_matches_its_monitor_after_a_trip_through_the_frontend() {
        let mut captured = monitor(-2560, -200, 2560, 1440);
        captured.scale_factor = 1.75;
        let text = serde_json::to_string(&captured).unwrap();
        let returned: MonitorGeometry = serde_json::from_str(&text).unwrap();
        assert!(returned.same_place(&captured));
        assert!(!returned.same_place(&monitor(0, 0, 2560, 1440)));
        assert!(!returned.same_place(&monitor(-2560, -200, 1920, 1080)));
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
