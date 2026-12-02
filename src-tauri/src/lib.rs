//! Velune — a lightweight now-playing + lyrics desktop widget.
//!
//! Backend responsibilities (everything visual lives in the webview):
//! * event-driven now-playing detection (`media`)
//! * lyrics lookup with local files + disk cache (`lyrics`)
//! * settings persistence and broadcast (`settings`)
//! * native windows: per-monitor widgets, click-through, snapping (`widgets`)
//! * tray menu + global hotkey

mod art;
mod http;
mod lyrics;
mod media;
mod settings;
mod shortcuts;
mod tray;
mod updater;
mod webview_tuning;
mod widgets;

use tauri::RunEvent;

pub fn run() {
    #[cfg(target_os = "linux")]
    webview_tuning::configure_linux_gpu();

    tauri::Builder::default()
        // A second launch just opens settings instead of spawning another widget.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            widgets::open_settings(app);
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| shortcuts::handle(app, shortcut, event))
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("art", art::protocol)
        .manage(settings::SettingsStore::default())
        .manage(media::MediaState::default())
        .manage(art::ArtStore::default())
        .manage(widgets::WidgetState::default())
        .manage(shortcuts::Registry::default())
        .manage(updater::UpdateState::default())
        .invoke_handler(tauri::generate_handler![
            settings::get_settings,
            settings::update_settings,
            media::media_state,
            media::media_control,
            lyrics::fetch_lyrics,
            widgets::widget_ready,
            widgets::open_settings_window,
            widgets::app_info,
            widgets::import_media,
            widgets::save_text_file,
            widgets::set_widgets_hidden,
            shortcuts::shortcut_status,
            updater::check_for_updates,
        ])
        .setup(|app| {
            let handle = app.handle();
            // A desktop widget, not a regular app: no Dock icon on macOS.
            #[cfg(target_os = "macos")]
            let _ = handle.set_activation_policy(tauri::ActivationPolicy::Accessory);
            settings::init(handle);
            widgets::init(handle);
            if let Err(e) = tray::init(handle) {
                eprintln!("velune: tray unavailable: {e}");
            }
            shortcuts::register_all(handle);
            media::start(handle.clone());
            updater::start(handle.clone());
            lyrics::prune_cache(handle);
            widgets::prune_media(handle);
            Ok(())
        })
        .on_window_event(widgets::on_window_event)
        .build(tauri::generate_context!())
        .expect("failed to start Velune")
        .run(|app, event| match event {
            // Closing the settings window must not quit the app.
            RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
            RunEvent::Exit => settings::flush(app),
            _ => {}
        });
}
