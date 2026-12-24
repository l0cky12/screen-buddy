//! Screen Buddy native host: a floating pill window, a click-through annotation
//! overlay, a global capture shortcut and native screen capture.
//!
//! The frontend (one `index.html` shared by both windows) distinguishes the
//! windows by label; see [`app_windows`] for the labels and the commands module for
//! the IPC surface.

pub mod app_windows;
pub mod capture;
pub mod commands;
pub mod error;
pub mod monitor;
pub mod overlay;
pub mod panel;
pub mod shortcut;
pub mod state;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(shortcut::plugin())
        .plugin(tauri_plugin_http::init())
        .manage(state::AppState::default())
        .setup(|app| {
            let handle = app.handle();
            #[cfg(target_os = "linux")]
            app_windows::prepare_gtk(handle)?;
            panel::place_initially(handle);
            handle.manage(shortcut::register(handle));
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == app_windows::MAIN && matches!(event, tauri::WindowEvent::Destroyed)
            {
                window.app_handle().exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            shortcut::shortcut_available,
            commands::capture_screen,
            commands::set_panel_open,
            commands::show_annotations,
            commands::hide_annotations,
            commands::quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Screen Buddy");
}
