//! The IPC surface called by the frontend with `invoke`.

use std::thread;

use serde_json::Value;
use tauri::{AppHandle, State};

use crate::capture::{self, CapturedScreen};
use crate::error::AppError;
use crate::monitor;
use crate::state::AppState;
use crate::{app_windows, overlay, panel};

/// Hides the pill and the overlay, captures the primary monitor and always
/// brings the pill back, whether the capture worked or not.
#[tauri::command]
pub async fn capture_screen(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CapturedScreen, AppError> {
    let _busy = state.begin_capture()?;
    let geometry = monitor::primary(&app)?;

    let pill = app_windows::get(&app, app_windows::MAIN)?;
    let position = pill.outer_position().ok();
    app_windows::get(&app, app_windows::OVERLAY)?.hide()?;
    pill.hide()?;
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        thread::sleep(capture::WINDOW_HIDE_SETTLE);
        capture::capture_monitor(&geometry)
    })
    .await;
    // X11 window managers can discard placement and stacking when unmapping.
    pill.show()?;
    if let Some(position) = position {
        pill.set_position(position)?;
    }
    pill.set_always_on_top(true)?;

    let captured = outcome.map_err(|error| AppError::TaskFailed(error.to_string()))??;
    state.set_captured_monitor(geometry);
    Ok(captured)
}

#[tauri::command]
pub fn set_panel_open(
    app: AppHandle,
    state: State<'_, AppState>,
    open: bool,
) -> Result<(), AppError> {
    panel::set_open(&app, &state, open)
}

#[tauri::command]
pub fn show_annotations(
    app: AppHandle,
    state: State<'_, AppState>,
    annotations: Vec<Value>,
) -> Result<(), AppError> {
    overlay::show(&app, &state, annotations)
}

#[tauri::command]
pub fn hide_annotations(app: AppHandle) -> Result<(), AppError> {
    overlay::hide(&app)
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}
