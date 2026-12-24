//! The IPC surface called by the frontend with `invoke`.

use std::thread;

use serde_json::Value;
use tauri::{AppHandle, Manager, State};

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

    let task_app = app.clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        hide_for_capture(&task_app);
        thread::sleep(capture::WINDOW_HIDE_SETTLE);
        capture::capture_monitor(&geometry)
    })
    .await;
    restore_pill(&app);

    let captured = outcome.map_err(|error| AppError::TaskFailed(error.to_string()))??;
    state.set_captured_monitor(geometry);
    Ok(captured)
}

fn hide_for_capture(app: &AppHandle) {
    for label in [app_windows::MAIN, app_windows::OVERLAY] {
        if let Some(window) = app.get_webview_window(label) {
            if let Err(error) = window.hide() {
                eprintln!("screen-buddy: could not hide '{label}': {error}");
            }
        }
    }
}

fn restore_pill(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(app_windows::MAIN) {
        if let Err(error) = window.show() {
            eprintln!("screen-buddy: could not restore the pill window: {error}");
        }
    }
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
