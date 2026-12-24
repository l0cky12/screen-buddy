//! Window labels and lookup helpers shared by every module.

use tauri::{AppHandle, Manager, WebviewWindow};

use crate::error::AppError;

pub const MAIN: &str = "main";
pub const OVERLAY: &str = "overlay";

pub fn get(app: &AppHandle, label: &'static str) -> Result<WebviewWindow, AppError> {
    app.get_webview_window(label)
        .ok_or(AppError::MissingWindow(label))
}
