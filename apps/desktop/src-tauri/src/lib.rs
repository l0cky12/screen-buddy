//! Screen Buddy native host: the Buddy window with the lessons, a floating pill,
//! a click-through annotation overlay, a global capture shortcut, native screen
//! capture and key storage.
//!
//! Each window loads its own page of the bundled frontend; see [`app_windows`]
//! for the labels and the commands module for the IPC surface.

pub mod ai;
pub mod app_windows;
pub mod ask;
pub mod capture;
pub mod cli;
pub mod commands;
pub mod connection;
pub mod desktop;
pub mod dictation;
pub mod error;
pub mod keys;
pub mod monitor;
pub mod overlay;
pub mod panel;
pub mod placement;
pub mod search_path;
pub mod setup;
pub mod shortcut;
pub mod state;
pub mod visuals;
pub mod workspace;

use std::sync::Arc;

use tauri::{Manager, WindowEvent};

pub fn run() {
    let builder = tauri::Builder::default();
    // Must come first. Starting the app again brings the running one forward.
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Err(error) = panel::set_visible(app, true).and(app_windows::open_main(app)) {
            eprintln!("screen-buddy: could not bring the app forward: {error}");
        }
        desktop::broadcast(app);
    }));
    builder
        .plugin(shortcut::plugin())
        .manage(state::AppState::default())
        .manage(ask::Requests::default())
        .manage(Arc::new(dictation::Dictation::default()))
        .setup(|app| {
            shortcut::enable(app.handle());
            app_windows::create_all(app.handle())?;
            if setup::needs_wizard(app.handle()) {
                setup::open_wizard(app.handle())?;
            } else {
                workspace::open(app.handle())?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                WindowEvent::CloseRequested { api, .. }
                    if app_windows::keeps_app_running(window.label()) =>
                {
                    if app_windows::hide_instead_of_closing(app, window.label()) {
                        api.prevent_close();
                    } else {
                        app.exit(0);
                    }
                    desktop::broadcast(app);
                }
                WindowEvent::Focused(true) if window.label() == app_windows::MAIN => {
                    app_windows::main_focused(app);
                }
                WindowEvent::Destroyed if window.label() == setup::SETUP => {
                    setup::wizard_closed(app);
                    workspace::open_later(app);
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_desktop,
            commands::capture_screen,
            commands::show_annotations,
            commands::hide_annotations,
            commands::set_panel_open,
            commands::set_pill_visible,
            commands::open_main,
            commands::enable_shortcut,
            commands::use_provider,
            commands::forget_key,
            commands::ask_provider,
            commands::cancel_request,
            commands::dictate,
            commands::stop_dictation,
            commands::quit_app,
            setup::setup_mode,
            setup::log_step,
            setup::finish_setup,
            setup::find_clis,
            setup::detect_clis,
            setup::install_options,
            setup::open_link,
            ai::prepare_dirs,
            ai::run_cli,
            ai::cancel_cli,
            setup::start_sign_in,
            setup::install_cli,
            visuals::synthesize_speech,
            visuals::take_generated_image,
            workspace::open_workspace,
            workspace::open_setup,
            workspace::workspace_read_text,
            workspace::workspace_write_text,
            workspace::workspace_read_bytes,
            workspace::workspace_write_bytes,
            workspace::workspace_list,
            workspace::workspace_remove_tree,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Screen Buddy");
}
