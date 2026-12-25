//! Window labels, lookup helpers and the rule for closing a window.

use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder};

use crate::error::AppError;
use crate::{desktop, overlay, panel};

/// The full Buddy window with the lessons.
pub const MAIN: &str = "main";
/// The floating, always-on-top launcher.
pub const PILL: &str = "pill";
/// The click-through annotation layer.
pub const OVERLAY: &str = "overlay";

pub const MAIN_CLOSED_EVENT: &str = "main-closed";

pub fn get(app: &AppHandle, label: &'static str) -> Result<WebviewWindow, AppError> {
    app.get_webview_window(label)
        .ok_or(AppError::MissingWindow(label))
}

/// Builds a window from its entry in `tauri.conf.json`.
fn create(app: &AppHandle, label: &'static str) -> Result<(), AppError> {
    let windows = &app.config().app.windows;
    let config = windows
        .iter()
        .find(|window| window.label == label)
        .ok_or(AppError::MissingWindow(label))?;
    WebviewWindowBuilder::from_config(app, config)?.build()?;
    Ok(())
}

/// Opens the windows. A page reads the shared state as soon as it loads, and
/// misses changes made before the event loop runs, so everything the Buddy
/// window shows has to be true before it is created.
pub fn create_all(app: &AppHandle) -> Result<(), AppError> {
    create(app, OVERLAY)?;
    #[cfg(target_os = "linux")]
    prepare_gtk(app)?;
    #[cfg(windows)]
    get(app, OVERLAY)?.set_ignore_cursor_events(true)?;
    create(app, PILL)?;
    panel::place_initially(app);
    create(app, MAIN)
}

/// Brings the Buddy window to the front from any state.
pub fn open_main(app: &AppHandle) -> Result<(), AppError> {
    let main = get(app, MAIN)?;
    main.show()?;
    main.unminimize()?;
    main.set_focus()?;
    Ok(())
}

/// The windows `create_all` opens. They are hidden rather than closed; any other
/// window, such as the setup wizard, closes normally.
pub fn keeps_app_running(label: &str) -> bool {
    matches!(label, MAIN | PILL | OVERLAY)
}

/// Hides the Buddy window. It keeps its lesson, but should not go on reading aloud.
pub fn hide_main(app: &AppHandle) -> Result<(), AppError> {
    get(app, MAIN)?.hide()?;
    Ok(app.emit_to(MAIN, MAIN_CLOSED_EVENT, ())?)
}

/// The app runs for as long as the Buddy window or the pill is open. Closing one
/// of them only hides it while the other is there to bring it back. Returns
/// `false` when `label` was the last one, so the caller lets the app quit.
pub fn hide_instead_of_closing(app: &AppHandle, label: &str) -> bool {
    let (closing, other) = match label {
        MAIN => (MAIN, PILL),
        PILL => (PILL, MAIN),
        _ => return true,
    };
    let other_is_open = get(app, other)
        .and_then(|window| Ok(window.is_visible()?))
        .unwrap_or(false);
    if !other_is_open {
        return false;
    }
    let hidden = if closing == PILL {
        panel::set_visible(app, false)
    } else {
        hide_main(app)
    };
    if let Err(error) = hidden {
        eprintln!("screen-buddy: could not hide the {closing} window: {error}");
    }
    true
}

/// Marks belong to the app underneath. Take them down when the Buddy window
/// comes to the front of the same display.
pub fn main_focused(app: &AppHandle) {
    let Some(marked) = app.state::<crate::state::AppState>().marked() else {
        return;
    };
    let same_display = get(app, MAIN)
        .ok()
        .and_then(|window| window.current_monitor().ok().flatten())
        .is_some_and(|monitor| marked.same_place(&(&monitor).into()));
    if same_display {
        if let Err(error) = overlay::hide(app) {
            eprintln!("screen-buddy: could not hide the marks: {error}");
        }
        desktop::broadcast(app);
    }
}

/// Runs on the GTK main thread before the overlay is mapped for the first time.
#[cfg(target_os = "linux")]
fn prepare_gtk(app: &AppHandle) -> Result<(), AppError> {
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
