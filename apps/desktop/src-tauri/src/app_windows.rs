//! Window labels and lookup helpers shared by every module.

use tauri::{AppHandle, Manager, WebviewWindow};

use crate::error::AppError;

pub const MAIN: &str = "main";
pub const OVERLAY: &str = "overlay";

pub fn get(app: &AppHandle, label: &'static str) -> Result<WebviewWindow, AppError> {
    app.get_webview_window(label)
        .ok_or(AppError::MissingWindow(label))
}

/// Runs on the GTK main thread before the overlay is mapped for the first time.
#[cfg(target_os = "linux")]
pub fn prepare_gtk(app: &AppHandle) -> Result<(), AppError> {
    use gtk::prelude::*;

    let overlay = get(app, OVERLAY)?.gtk_window()?;
    overlay.set_accept_focus(false);
    overlay.set_focus_on_map(false);
    overlay.input_shape_combine_region(Some(&gtk::cairo::Region::create()));
    overlay.connect_realize(|widget| {
        if let Some(window) = widget.window() {
            // A reparenting X11 WM can still intercept clicks on its own frame
            // even if the webview itself ignores all pointer events.
            window.set_override_redirect(true);
            window.set_pass_through(true);
        }
    });
    Ok(())
}
