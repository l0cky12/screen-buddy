//! Global capture shortcut. It only notifies the main window; the frontend runs
//! `invoke('capture_screen')` so the shortcut and the button share one path.

use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::app_windows;

pub const CAPTURE_REQUESTED_EVENT: &str = "capture-requested";

fn capture_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space)
}

pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                if let Err(error) = app.emit_to(app_windows::MAIN, CAPTURE_REQUESTED_EVENT, ()) {
                    eprintln!("screen-buddy: could not emit {CAPTURE_REQUESTED_EVENT}: {error}");
                }
            }
        })
        .build()
}

/// Registers Ctrl+Shift+Space. Another app may already own it, which must not
/// stop the app from starting: the capture button still works.
pub fn register(app: &AppHandle) -> ShortcutAvailable {
    if let Err(error) = app.global_shortcut().register(capture_shortcut()) {
        eprintln!("screen-buddy: could not register Ctrl+Shift+Space: {error}");
        return ShortcutAvailable(false);
    }
    ShortcutAvailable(true)
}

pub struct ShortcutAvailable(bool);

#[tauri::command]
pub fn shortcut_available(available: tauri::State<'_, ShortcutAvailable>) -> bool {
    available.0
}
