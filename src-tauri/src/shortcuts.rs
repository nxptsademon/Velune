//! Global keyboard shortcuts (work even while another app has focus).

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState};

use crate::media::Command;
use crate::{media, settings, widgets};

/// Keep in sync with `DEFAULT_SETTINGS.shortcuts` in src/shared/settings.ts.
pub const DEFAULT_SHORTCUTS: [(&str, &str); 7] = [
    ("playPause", "CmdOrCtrl+Alt+Shift+KeyP"),
    ("next", "CmdOrCtrl+Alt+Shift+ArrowRight"),
    ("previous", "CmdOrCtrl+Alt+Shift+ArrowLeft"),
    ("toggleWidget", "CmdOrCtrl+Alt+Shift+KeyV"),
    ("lyricsOnly", "CmdOrCtrl+Alt+Shift+KeyL"),
    ("clickThrough", "CmdOrCtrl+Alt+Shift+KeyC"),
    ("openSettings", "CmdOrCtrl+Alt+Shift+KeyS"),
];

#[derive(Default)]
pub struct Registry {
    actions: Mutex<HashMap<u32, String>>,
    problems: Mutex<Vec<Problem>>,
    /// Layout to return to when "Lyrics only" is toggled off.
    previous_layout: Mutex<Option<String>>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    action: String,
    shortcut: String,
    error: String,
}

/// (action, shortcut) pairs from settings, falling back to defaults.
pub fn configured<R: Runtime>(app: &AppHandle<R>) -> Vec<(String, String)> {
    let s = settings::snapshot(app);
    let legacy = s.pointer("/behavior/clickThroughHotkey").and_then(Value::as_str);
    DEFAULT_SHORTCUTS
        .iter()
        .map(|(action, default)| {
            let value = s
                .pointer(&format!("/shortcuts/{action}"))
                .and_then(Value::as_str)
                .or(if *action == "clickThrough" { legacy } else { None })
                .unwrap_or(default);
            (action.to_string(), value.trim().to_string())
        })
        .collect()
}

/// (Re)register every shortcut. Failures (invalid, duplicate, or taken by
/// another app) are kept so the settings window can show them.
pub fn register_all<R: Runtime>(app: &AppHandle<R>) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut actions: HashMap<u32, String> = HashMap::new();
    let mut problems = Vec::new();
    for (action, combo) in configured(app) {
        if combo.is_empty() {
            continue;
        }
        let problem = |error: String| Problem { action: action.clone(), shortcut: combo.clone(), error };
        let shortcut = match combo.parse::<Shortcut>() {
            Ok(s) => s,
            Err(e) => {
                problems.push(problem(format!("not a valid shortcut ({e})")));
                continue;
            }
        };
        if let Some(other) = actions.get(&shortcut.id()) {
            problems.push(problem(format!("same keys as \"{other}\"")));
            continue;
        }
        match gs.register(shortcut) {
            Ok(()) => {
                actions.insert(shortcut.id(), action.clone());
            }
            Err(_) => problems.push(problem("already used by another app or the system".into())),
        }
    }
    let reg = app.state::<Registry>();
    *reg.actions.lock().unwrap() = actions;
    *reg.problems.lock().unwrap() = problems.clone();
    let _ = app.emit("shortcut-status", &problems);
}

pub fn handle<R: Runtime>(app: &AppHandle<R>, shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state != ShortcutState::Pressed {
        return;
    }
    let action = app.state::<Registry>().actions.lock().unwrap().get(&shortcut.id()).cloned();
    match action.as_deref() {
        Some("playPause") => media::send(app, Command::Toggle),
        Some("next") => media::send(app, Command::Next),
        Some("previous") => media::send(app, Command::Prev),
        Some("toggleWidget") => widgets::set_user_hidden(app, !widgets::user_hidden(app)),
        Some("lyricsOnly") => toggle_lyrics_only(app),
        Some("clickThrough") => settings::toggle_click_through(app),
        Some("openSettings") => widgets::open_settings(app),
        _ => {}
    }
}

fn toggle_lyrics_only<R: Runtime>(app: &AppHandle<R>) {
    let current = settings::snapshot(app)
        .pointer("/appearance/layout")
        .and_then(Value::as_str)
        .unwrap_or("card")
        .to_string();
    let reg = app.state::<Registry>();
    let next = if current == "lyrics-only" {
        reg.previous_layout.lock().unwrap().take().unwrap_or_else(|| "card".into())
    } else {
        *reg.previous_layout.lock().unwrap() = Some(current);
        "lyrics-only".into()
    };
    settings::set_path(app, "appearance.layout", json!(next));
}

#[tauri::command]
pub fn shortcut_status(registry: State<'_, Registry>) -> Vec<Problem> {
    registry.problems.lock().unwrap().clone()
}
