//! The floating pill ('pill' window): placement, visibility and expand/collapse.

use tauri::{AppHandle, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::app_windows::{self, PILL};
use crate::error::AppError;
use crate::monitor::{self, MonitorGeometry};
use crate::placement;
use crate::state::AppState;

// The same width, so the buttons stay under the pointer when the panel opens.
const COLLAPSED_LOGICAL: (f64, f64) = (410.0, 62.0);
const EXPANDED_LOGICAL: (f64, f64) = (410.0, 600.0);
const MARGIN_LOGICAL: f64 = 24.0;

fn physical_size(logical: (f64, f64), scale_factor: f64) -> PhysicalSize<u32> {
    PhysicalSize::new(
        (logical.0 * scale_factor).round() as u32,
        (logical.1 * scale_factor).round() as u32,
    )
}

/// The bottom right corner, clear of the title bars and the middle of the screen.
fn initial_origin(bounds: &MonitorGeometry) -> PhysicalPosition<i32> {
    let pill = physical_size(COLLAPSED_LOGICAL, bounds.scale_factor);
    let margin = (MARGIN_LOGICAL * bounds.scale_factor).round() as i32;
    let right = bounds.position.x + bounds.size.width as i32;
    let bottom = bounds.position.y + bounds.size.height as i32;
    PhysicalPosition::new(
        right - pill.width as i32 - margin,
        bottom - pill.height as i32 - margin,
    )
}

fn place(
    window: &WebviewWindow,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
) -> Result<(), AppError> {
    #[cfg(target_os = "linux")]
    {
        // GTK uses the requested size as the natural size of a fixed window.
        // Leaving it unspecified gives even a collapsed pill a 200px minimum.
        use gtk::prelude::WidgetExt;
        let logical = size.to_logical::<i32>(window.scale_factor()?);
        window
            .gtk_window()?
            .set_size_request(logical.width, logical.height);
    }
    window.set_size(size)?;
    window.set_position(position)?;
    Ok(())
}

/// Puts the collapsed pill in the corner of the primary monitor and shows it.
pub fn place_initially(app: &AppHandle) {
    let result = (|| -> Result<(), AppError> {
        let window = app_windows::get(app, PILL)?;
        let bounds = monitor::work_area(&monitor::primary_monitor(app)?);
        let size = physical_size(COLLAPSED_LOGICAL, bounds.scale_factor);
        let (position, size) = monitor::fit_within(initial_origin(&bounds), size, &bounds);
        place(&window, position, size)?;
        window.show()?;
        Ok(())
    })();
    if let Err(error) = result {
        eprintln!("screen-buddy: could not place the pill window: {error}");
    }
}

/// Shows the pill above everything else, moving it back onto a screen if the one
/// it was on is gone, or hides it.
pub fn set_visible(app: &AppHandle, visible: bool) -> Result<(), AppError> {
    let window = app_windows::get(app, PILL)?;
    if !visible {
        window.hide()?;
        return Ok(());
    }
    let bounds = current_work_area(app, &window)?;
    let (current, size) = (window.outer_position()?, window.outer_size()?);
    let (position, size) = monitor::fit_within(current, size, &bounds);
    if position != current {
        place(&window, position, size)?;
    }
    if !window.is_visible()? {
        window.show()?;
    }
    placement::raise(&window)
}

fn current_work_area(app: &AppHandle, window: &WebviewWindow) -> Result<MonitorGeometry, AppError> {
    Ok(monitor::work_area(&match window.current_monitor()? {
        Some(monitor) => monitor,
        None => monitor::primary_monitor(app)?,
    }))
}

/// Where the window goes after resizing: expanding remembers the collapsed
/// origin; collapsing restores it if the user has not moved the window since.
fn target_origin(
    state: &AppState,
    open: bool,
    current: PhysicalPosition<i32>,
) -> PhysicalPosition<i32> {
    let mut anchor = state.panel();
    if open {
        anchor.collapsed_origin.get_or_insert(current);
        return current;
    }
    let collapsed = anchor.collapsed_origin.take();
    let expanded = anchor.expanded_origin.take();
    match (collapsed, expanded) {
        (Some(collapsed), Some(expanded)) if expanded == current => collapsed,
        _ => current,
    }
}

pub fn set_open(app: &AppHandle, state: &AppState, open: bool) -> Result<(), AppError> {
    let window = app_windows::get(app, PILL)?;
    let bounds = current_work_area(app, &window)?;
    let logical = if open {
        EXPANDED_LOGICAL
    } else {
        COLLAPSED_LOGICAL
    };
    let size = physical_size(logical, window.scale_factor()?);
    let origin = target_origin(state, open, window.outer_position()?);
    let (position, size) = monitor::fit_within(origin, size, &bounds);

    place(&window, position, size)?;
    if open {
        state.panel().expanded_origin = Some(position);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(x: i32, y: i32) -> PhysicalPosition<i32> {
        PhysicalPosition::new(x, y)
    }

    #[test]
    fn the_default_panel_leaves_the_centre_clear_at_high_dpi() {
        let bounds = MonitorGeometry {
            position: at(-2560, 0),
            size: PhysicalSize::new(2560, 1440),
            scale_factor: 2.0,
        };
        let corner = initial_origin(&bounds);
        assert_eq!(corner, at(-868, 1268));
        let expanded = physical_size(EXPANDED_LOGICAL, bounds.scale_factor);
        let (position, _) = monitor::fit_within(corner, expanded, &bounds);
        assert_eq!(position, at(-868, 240));
        assert!(position.x > bounds.position.x + bounds.size.width as i32 / 2);
    }

    #[test]
    fn collapsing_restores_the_origin_when_the_window_was_not_moved() {
        let state = AppState::default();
        assert_eq!(target_origin(&state, true, at(100, 900)), at(100, 900));
        state.panel().expanded_origin = Some(at(100, 480));
        assert_eq!(target_origin(&state, false, at(100, 480)), at(100, 900));
    }

    #[test]
    fn collapsing_keeps_the_position_after_the_user_dragged_the_window() {
        let state = AppState::default();
        target_origin(&state, true, at(100, 900));
        state.panel().expanded_origin = Some(at(100, 480));
        assert_eq!(target_origin(&state, false, at(300, 200)), at(300, 200));
    }

    #[test]
    fn expanding_twice_keeps_the_first_collapsed_origin() {
        let state = AppState::default();
        target_origin(&state, true, at(100, 900));
        target_origin(&state, true, at(100, 480));
        assert_eq!(state.panel().collapsed_origin, Some(at(100, 900)));
    }
}
