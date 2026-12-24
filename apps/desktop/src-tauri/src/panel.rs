//! The floating pill ('main' window): initial placement and expand/collapse.

use tauri::{AppHandle, PhysicalPosition, PhysicalSize};

use crate::app_windows;
use crate::error::AppError;
use crate::monitor::{self, MonitorGeometry};
use crate::state::AppState;

const COLLAPSED_LOGICAL: (f64, f64) = (310.0, 62.0);
const EXPANDED_LOGICAL: (f64, f64) = (410.0, 600.0);
/// Gap between the pill and the top of the screen at startup.
const TOP_MARGIN_LOGICAL: f64 = 24.0;

fn physical_size(logical: (f64, f64), scale_factor: f64) -> PhysicalSize<u32> {
    PhysicalSize::new(
        (logical.0 * scale_factor).round() as u32,
        (logical.1 * scale_factor).round() as u32,
    )
}

/// Puts the collapsed pill at the top centre of the primary monitor.
pub fn place_initially(app: &AppHandle) {
    let result = (|| -> Result<(), AppError> {
        let window = app_windows::get(app, app_windows::MAIN)?;
        let bounds = monitor::primary(app)?;
        let size = physical_size(COLLAPSED_LOGICAL, bounds.scale_factor);
        let centre = bounds.position.x + (bounds.size.width as i32 - size.width as i32) / 2;
        let top = bounds.position.y + (TOP_MARGIN_LOGICAL * bounds.scale_factor).round() as i32;
        let (position, size) =
            monitor::fit_within(PhysicalPosition::new(centre, top), size, &bounds);
        window.set_size(size)?;
        window.set_position(position)?;
        Ok(())
    })();
    if let Err(error) = result {
        eprintln!("screen-buddy: could not place the pill window: {error}");
    }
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
    let window = app_windows::get(app, app_windows::MAIN)?;
    let bounds: MonitorGeometry = match window.current_monitor()? {
        Some(monitor) => MonitorGeometry::from(&monitor),
        None => monitor::primary(app)?,
    };
    let logical = if open {
        EXPANDED_LOGICAL
    } else {
        COLLAPSED_LOGICAL
    };
    let size = physical_size(logical, window.scale_factor()?);
    let origin = target_origin(state, open, window.outer_position()?);
    let (position, size) = monitor::fit_within(origin, size, &bounds);

    window.set_position(position)?;
    window.set_size(size)?;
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
