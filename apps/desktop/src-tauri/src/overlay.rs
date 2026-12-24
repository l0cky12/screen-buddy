//! The click-through annotation overlay ('overlay' window).

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use crate::app_windows::{self, OVERLAY};
use crate::error::AppError;
use crate::monitor::{self, MonitorGeometry};
use crate::state::AppState;
use crate::{panel, placement, shortcut};

pub const ANNOTATIONS_EVENT: &str = "annotations";

/// Covers the captured display exactly, then hands the annotations to the
/// overlay's own JS, which validates and renders them. While marks are up the
/// pill is on screen with a Hide button, and Esc takes them down too.
pub fn show(
    app: &AppHandle,
    display: &MonitorGeometry,
    annotations: Vec<Value>,
) -> Result<(), AppError> {
    if !monitor::all(app)?
        .iter()
        .any(|current| current.same_place(display))
    {
        return Err(AppError::DisplayChanged);
    }
    let overlay = app_windows::get(app, OVERLAY)?;
    // Emit before showing so the overlay never flashes stale annotations.
    app.emit_to(OVERLAY, ANNOTATIONS_EVENT, &annotations)?;
    placement::cover(&overlay, display)?;
    app.state::<AppState>().set_marked(Some(*display));
    shortcut::claim_escape(app);
    panel::set_visible(app, true)
}

/// Hides the overlay and clears its drawing. Safe to call when nothing is shown.
pub fn hide(app: &AppHandle) -> Result<(), AppError> {
    placement::uncover(&app_windows::get(app, OVERLAY)?)?;
    app.state::<AppState>().set_marked(None);
    shortcut::release_escape(app);
    app.emit_to(OVERLAY, ANNOTATIONS_EVENT, Vec::<Value>::new())?;
    Ok(())
}
