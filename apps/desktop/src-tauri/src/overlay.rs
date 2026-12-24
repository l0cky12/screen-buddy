//! The click-through annotation overlay ('overlay' window).

use serde_json::Value;
use tauri::{AppHandle, Emitter};

use crate::app_windows;
use crate::error::AppError;
use crate::monitor;
use crate::state::AppState;

pub const ANNOTATIONS_EVENT: &str = "annotations";

/// Covers the captured monitor exactly, then hands the annotations to the
/// overlay's own JS, which validates and renders them.
pub fn show(app: &AppHandle, state: &AppState, annotations: Vec<Value>) -> Result<(), AppError> {
    let overlay = app_windows::get(app, app_windows::OVERLAY)?;
    let geometry = match state.captured_monitor() {
        Some(geometry) => geometry,
        None => monitor::primary(app)?,
    };

    overlay.set_position(geometry.position)?;
    overlay.set_size(geometry.size)?;
    overlay.set_always_on_top(true)?;
    // Emit before showing so the overlay never flashes stale annotations.
    app.emit_to(app_windows::OVERLAY, ANNOTATIONS_EVENT, &annotations)?;
    // Windows already has an HWND. Set click-through before the first frame
    // so a full-screen overlay cannot intercept a click as it appears.
    #[cfg(windows)]
    overlay.set_ignore_cursor_events(true)?;
    overlay.show()?;
    // On Linux, tao needs the realized GDK window before setting its input shape.
    #[cfg(not(windows))]
    if let Err(error) = overlay.set_ignore_cursor_events(true) {
        // A full-screen window must never trap input if click-through fails.
        overlay.hide()?;
        return Err(error.into());
    }

    // Re-asserting topmost on the pill raises it above the overlay.
    app_windows::get(app, app_windows::MAIN)?.set_always_on_top(true)?;
    Ok(())
}

/// Clears the overlay's drawing, then hides it.
pub fn hide(app: &AppHandle) -> Result<(), AppError> {
    let overlay = app_windows::get(app, app_windows::OVERLAY)?;
    overlay.hide()?;
    app.emit_to(app_windows::OVERLAY, ANNOTATIONS_EVENT, Vec::<Value>::new())?;
    Ok(())
}
