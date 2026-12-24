//! Global shortcuts. Ctrl+Shift+Space only notifies the pill; the frontend runs
//! `invoke('capture_screen')` so the shortcut and the button share one path.
//! Esc is ours only while marks cover the screen.

use tauri::{AppHandle, Emitter, Wry};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::{app_windows, desktop, overlay};

pub const CAPTURE_REQUESTED_EVENT: &str = "capture-requested";

fn capture() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space)
}

fn escape() -> Shortcut {
    Shortcut::new(None, Code::Escape)
}

pub fn plugin() -> tauri::plugin::TauriPlugin<Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            if *shortcut == escape() {
                if let Err(error) = overlay::hide(app) {
                    eprintln!("screen-buddy: could not hide the marks: {error}");
                }
                desktop::broadcast(app);
            } else if let Err(error) = app.emit_to(app_windows::PILL, CAPTURE_REQUESTED_EVENT, ()) {
                eprintln!("screen-buddy: could not emit {CAPTURE_REQUESTED_EVENT}: {error}");
            }
        })
        .build()
}

fn register(app: &AppHandle, shortcut: Shortcut) {
    let shortcuts = app.global_shortcut();
    if shortcuts.is_registered(shortcut) {
        return;
    }
    // Another app may own it. Every action also has a button.
    if let Err(error) = shortcuts.register(shortcut) {
        eprintln!("screen-buddy: could not register {shortcut}: {error}");
    }
}

/// Tries to take Ctrl+Shift+Space. Can be repeated once the other app has quit.
pub fn enable(app: &AppHandle) {
    register(app, capture());
}

pub fn is_enabled(app: &AppHandle) -> bool {
    app.global_shortcut().is_registered(capture())
}

pub fn claim_escape(app: &AppHandle) {
    register(app, escape());
}

pub fn release_escape(app: &AppHandle) {
    let shortcuts = app.global_shortcut();
    if shortcuts.is_registered(escape()) {
        if let Err(error) = shortcuts.unregister(escape()) {
            eprintln!("screen-buddy: could not release Esc: {error}");
        }
    }
}
