//! What the Buddy window and the pill both need to know. Rust owns this state;
//! each window reads it once and then follows `desktop-changed`.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::connection::{self, Provider};
use crate::state::AppState;
use crate::{app_windows, keys, shortcut};

pub const CHANGED_EVENT: &str = "desktop-changed";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Desktop {
    /// `None` is demo mode.
    provider: Option<Provider>,
    saved_keys: Vec<Provider>,
    /// Whether saved keys survive a restart on this system.
    keys_persist: bool,
    /// Whether Ctrl+Shift+Space belongs to this app.
    shortcut: bool,
    pill: bool,
    marks: bool,
}

pub fn snapshot(app: &AppHandle) -> Desktop {
    let saved_keys = connection::saved_keys();
    Desktop {
        provider: connection::current(app).filter(|provider| saved_keys.contains(provider)),
        saved_keys,
        keys_persist: keys::PERSISTENT,
        shortcut: shortcut::is_enabled(app),
        pill: app_windows::get(app, app_windows::PILL)
            .and_then(|pill| Ok(pill.is_visible()?))
            .unwrap_or(false),
        marks: app.state::<AppState>().marked().is_some(),
    }
}

pub fn broadcast(app: &AppHandle) {
    if let Err(error) = app.emit(CHANGED_EVENT, snapshot(app)) {
        eprintln!("screen-buddy: could not emit {CHANGED_EVENT}: {error}");
    }
}
