//! System tray: the always-available way back into a click-through widget.

use serde_json::json;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};

use crate::{settings, widgets};

const PERF_MODES: [(&str, &str); 4] = [
    ("auto", "Auto (adaptive)"),
    ("eco", "Eco"),
    ("balanced", "Balanced"),
    ("performance", "Performance"),
];

pub struct TrayItems<R: Runtime> {
    show: CheckMenuItem<R>,
    click_through: CheckMenuItem<R>,
    lock: CheckMenuItem<R>,
    on_top: CheckMenuItem<R>,
    perf: Vec<(&'static str, CheckMenuItem<R>)>,
}

pub fn init<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let none = None::<&str>;
    let show = CheckMenuItem::with_id(app, "show", "Show widget", true, true, none)?;
    let click_through = CheckMenuItem::with_id(app, "click_through", "Click-through", true, false, none)?;
    let lock = CheckMenuItem::with_id(app, "lock", "Lock position", true, false, none)?;
    let on_top = CheckMenuItem::with_id(app, "on_top", "Always on top", true, true, none)?;
    let mut perf = Vec::new();
    for (id, label) in PERF_MODES {
        perf.push((id, CheckMenuItem::with_id(app, format!("perf:{id}"), label, true, false, none)?));
    }
    let perf_menu = Submenu::with_items(
        app,
        "Performance mode",
        true,
        &[&perf[0].1, &perf[1].1, &perf[2].1, &perf[3].1],
    )?;
    let open = MenuItem::with_id(app, "settings", "Settings…", true, none)?;
    let updates = MenuItem::with_id(app, "updates", "Check for updates…", true, none)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Velune", true, none)?;
    let menu = Menu::with_items(
        app,
        &[
            &show,
            &click_through,
            &lock,
            &on_top,
            &PredefinedMenuItem::separator(app)?,
            &perf_menu,
            &PredefinedMenuItem::separator(app)?,
            &open,
            &updates,
            &quit,
        ],
    )?;

    let mut tray = TrayIconBuilder::with_id("velune")
        .tooltip("Velune")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => widgets::set_user_hidden(app, !widgets::user_hidden(app)),
            "click_through" => settings::toggle_click_through(app),
            "lock" => {
                let v = settings::behavior(app).lock_position;
                settings::set_path(app, "behavior.lockPosition", json!(!v));
            }
            "on_top" => {
                let v = settings::behavior(app).always_on_top;
                settings::set_path(app, "behavior.alwaysOnTop", json!(!v));
            }
            "settings" => widgets::open_settings(app),
            "updates" => crate::updater::check_from_tray(app),
            "quit" => {
                settings::flush(app);
                app.exit(0);
            }
            id => {
                if let Some(mode) = id.strip_prefix("perf:") {
                    settings::set_path(app, "performance.mode", json!(mode));
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                widgets::open_settings(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    app.manage(TrayItems { show, click_through, lock, on_top, perf });
    sync(app);
    Ok(())
}

/// Mirror current settings into the menu's check marks.
pub fn sync<R: Runtime>(app: &AppHandle<R>) {
    let Some(items) = app.try_state::<TrayItems<R>>() else { return };
    let b = settings::behavior(app);
    let _ = items.show.set_checked(!widgets::user_hidden(app));
    let _ = items.click_through.set_checked(b.click_through);
    let _ = items.lock.set_checked(b.lock_position);
    let _ = items.on_top.set_checked(b.always_on_top);
    let mode = settings::performance_mode(app);
    for (id, item) in &items.perf {
        let _ = item.set_checked(*id == mode);
    }
}
