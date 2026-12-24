//! The IPC surface called by the frontend with `invoke`. `src/native.ts` has the
//! matching TypeScript types.

use std::sync::Arc;
use std::thread;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::app_windows::{self, MAIN, PILL};
use crate::ask::{Reply, Requests};
use crate::capture::{self, CapturedScreen};
use crate::connection::{self, Provider};
use crate::desktop::{self, Desktop};
use crate::dictation::Dictation;
use crate::error::AppError;
use crate::keys::{self, ApiKey};
use crate::monitor::{self, MonitorGeometry};
use crate::state::AppState;
use crate::{overlay, panel, placement, shortcut};

pub const OPEN_MAIN_EVENT: &str = "open-main";

/// Our windows, off the screen until this is dropped, whatever happens to the capture.
struct Concealed(Vec<WebviewWindow>);

impl Concealed {
    fn new(app: &AppHandle) -> Result<Self, AppError> {
        let mut concealed = Self(Vec::new());
        for label in [MAIN, PILL] {
            let window = app_windows::get(app, label)?;
            if window.is_visible()? && !window.is_minimized()? {
                placement::conceal(&window)?;
                concealed.0.push(window);
            }
        }
        Ok(concealed)
    }
}

impl Drop for Concealed {
    fn drop(&mut self) {
        for window in &self.0 {
            if let Err(error) = placement::reveal(window) {
                eprintln!("screen-buddy: could not bring a window back: {error}");
            }
        }
    }
}

#[derive(Serialize)]
pub struct Capture {
    #[serde(flatten)]
    image: CapturedScreen,
    display: MonitorGeometry,
}

/// Captures the display with the mouse pointer, without any of our windows on
/// it, then returns focus to the window that asked.
#[tauri::command]
pub async fn capture_screen(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Capture, AppError> {
    let _busy = state.begin_capture()?;
    let display = monitor::under_pointer(&app)?;
    overlay::hide(&app)?;
    let concealed = Concealed::new(&app)?;
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        thread::sleep(capture::WINDOW_HIDE_SETTLE);
        capture::capture_monitor(&display)
    })
    .await;
    drop(concealed);
    if window.label() == PILL {
        // The shortcut also works while the pill is hidden.
        panel::set_visible(&app, true)?;
    }
    window.set_focus()?;
    desktop::broadcast(&app);
    let image = outcome.map_err(|error| AppError::TaskFailed(error.to_string()))??;
    Ok(Capture { image, display })
}

#[tauri::command]
pub async fn show_annotations(
    app: AppHandle,
    window: WebviewWindow,
    annotations: Vec<Value>,
    display: MonitorGeometry,
) -> Result<(), AppError> {
    if window.label() == MAIN {
        // The marks point at the app behind the Buddy window.
        window.minimize()?;
    }
    let shown = overlay::show(&app, &display, annotations);
    if shown.is_err() && window.label() == MAIN {
        // Come back so the student can read what went wrong.
        app_windows::open_main(&app)?;
    }
    desktop::broadcast(&app);
    shown
}

#[tauri::command]
pub async fn hide_annotations(app: AppHandle) -> Result<(), AppError> {
    overlay::hide(&app)?;
    desktop::broadcast(&app);
    Ok(())
}

#[tauri::command]
pub async fn set_panel_open(
    app: AppHandle,
    state: State<'_, AppState>,
    open: bool,
) -> Result<(), AppError> {
    panel::set_open(&app, &state, open)
}

#[tauri::command]
pub async fn set_pill_visible(app: AppHandle, visible: bool) -> Result<(), AppError> {
    panel::set_visible(&app, visible)?;
    desktop::broadcast(&app);
    Ok(())
}

/// Opens the Buddy window, optionally with something the pill was working on.
#[tauri::command]
pub async fn open_main(app: AppHandle, study: Option<Value>) -> Result<(), AppError> {
    app_windows::open_main(&app)?;
    if let Some(study) = study {
        app.emit_to(MAIN, OPEN_MAIN_EVENT, study)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn load_desktop(app: AppHandle) -> Desktop {
    desktop::snapshot(&app)
}

#[tauri::command]
pub async fn enable_shortcut(app: AppHandle) {
    shortcut::enable(&app);
    desktop::broadcast(&app);
}

#[tauri::command]
pub async fn use_provider(
    app: AppHandle,
    provider: Option<Provider>,
    api_key: Option<ApiKey>,
) -> Result<(), AppError> {
    connection::choose(&app, provider, api_key)?;
    desktop::broadcast(&app);
    Ok(())
}

#[tauri::command]
pub async fn forget_key(app: AppHandle, provider: Provider) -> Result<(), AppError> {
    connection::forget(&app, provider)?;
    desktop::broadcast(&app);
    Ok(())
}

#[tauri::command]
pub async fn ask_provider(
    requests: State<'_, Requests>,
    id: String,
    provider: Provider,
    body: String,
) -> Result<Reply, AppError> {
    let key = keys::read(provider)?.ok_or(AppError::MissingKey)?;
    requests.send(id, provider, &key, body).await
}

#[tauri::command]
pub fn cancel_request(requests: State<'_, Requests>, id: String) {
    requests.cancel(&id);
}

#[tauri::command]
pub async fn dictate(dictation: State<'_, Arc<Dictation>>) -> Result<String, AppError> {
    let dictation = dictation.inner().clone();
    tauri::async_runtime::spawn_blocking(move || dictation.listen())
        .await
        .map_err(|error| AppError::TaskFailed(error.to_string()))?
}

#[tauri::command]
pub async fn stop_dictation(dictation: State<'_, Arc<Dictation>>) -> Result<(), AppError> {
    dictation.stop();
    Ok(())
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}
