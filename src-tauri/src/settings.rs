//! Settings persistence.
//!
//! The frontend owns the settings schema and defaults (`src/shared/settings.ts`);
//! the backend stores the JSON document, broadcasts changes to every window and
//! reads only the small subset it needs to manage native windows (`Behavior`).
//! Disk writes are debounced so dragging a slider never hammers the disk.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

const SAVE_DEBOUNCE: Duration = Duration::from_millis(600);

#[derive(Default)]
pub struct SettingsStore {
    value: Mutex<Value>,
    save_generation: AtomicU64,
}

/// Native-window behaviour. Defaults must match `DEFAULT_SETTINGS.behavior`
/// in `src/shared/settings.ts`.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Behavior {
    pub always_on_top: bool,
    pub click_through: bool,
    pub lock_position: bool,
    pub snap_to_edges: bool,
    pub snap_threshold: f64,
    pub show_only_when_playing: bool,
    pub hide_delay_sec: f64,
    /// `"primary"`, `"all"`, or an array of monitor names.
    pub monitors: Value,
}

impl Default for Behavior {
    fn default() -> Self {
        Self {
            always_on_top: true,
            click_through: false,
            lock_position: false,
            snap_to_edges: true,
            snap_threshold: 24.0,
            show_only_when_playing: false,
            hide_delay_sec: 4.0,
            monitors: json!("primary"),
        }
    }
}

fn settings_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("settings.json"))
}

pub fn init<R: Runtime>(app: &AppHandle<R>) {
    let Some(path) = settings_path(app) else { return };
    let value = match std::fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(v) if v.is_object() => v,
            _ => {
                // Keep the broken file for inspection instead of silently losing it.
                let _ = std::fs::rename(&path, path.with_extension("corrupt.json"));
                json!({})
            }
        },
        Err(_) => json!({}),
    };
    *app.state::<SettingsStore>().value.lock().unwrap() = value;
}

pub fn snapshot<R: Runtime>(app: &AppHandle<R>) -> Value {
    app.state::<SettingsStore>().value.lock().unwrap().clone()
}

pub fn behavior<R: Runtime>(app: &AppHandle<R>) -> Behavior {
    let store = app.state::<SettingsStore>();
    let v = store.value.lock().unwrap();
    v.get("behavior")
        .and_then(|b| serde_json::from_value(b.clone()).ok())
        .unwrap_or_default()
}

pub fn background_type<R: Runtime>(app: &AppHandle<R>) -> String {
    let store = app.state::<SettingsStore>();
    let v = store.value.lock().unwrap();
    v.pointer("/background/type")
        .and_then(Value::as_str)
        .unwrap_or("glass")
        .to_string()
}

pub fn performance_mode<R: Runtime>(app: &AppHandle<R>) -> String {
    let store = app.state::<SettingsStore>();
    let v = store.value.lock().unwrap();
    v.pointer("/performance/mode")
        .and_then(Value::as_str)
        .unwrap_or("auto")
        .to_string()
}

#[tauri::command]
pub fn get_settings(store: State<'_, SettingsStore>) -> Value {
    store.value.lock().unwrap().clone()
}

/// Replace the whole settings document (sent by the settings window or a widget).
// Async: may create windows (monitor changes), which deadlocks in sync commands on Windows.
#[tauri::command]
pub async fn update_settings<R: Runtime>(
    app: AppHandle<R>,
    settings: Value,
    source: Option<String>,
) -> Result<(), String> {
    if !settings.is_object() {
        return Err("settings must be an object".into());
    }
    replace(&app, settings, source.unwrap_or_default());
    Ok(())
}

fn replace<R: Runtime>(app: &AppHandle<R>, settings: Value, source: String) {
    let old_behavior = behavior(app);
    let old_bg = background_type(app);
    let old_shortcuts = crate::shortcuts::configured(app);
    *app.state::<SettingsStore>().value.lock().unwrap() = settings.clone();
    let _ = app.emit(
        "settings-changed",
        json!({ "settings": settings, "source": source }),
    );
    crate::widgets::apply_settings(app, &old_behavior, &old_bg);
    if crate::shortcuts::configured(app) != old_shortcuts {
        crate::shortcuts::register_all(app);
    }
    crate::tray::sync(app);
    schedule_save(app);
}

/// Set a single value by dotted path (used by the tray menu and hotkeys).
pub fn set_path<R: Runtime>(app: &AppHandle<R>, path: &str, new_value: Value) {
    let mut doc = snapshot(app);
    let mut node = &mut doc;
    let parts: Vec<&str> = path.split('.').collect();
    for (i, key) in parts.iter().enumerate() {
        if !node.is_object() {
            *node = json!({});
        }
        let obj = node.as_object_mut().unwrap();
        if i == parts.len() - 1 {
            obj.insert((*key).to_string(), new_value.clone());
            break;
        }
        node = obj.entry((*key).to_string()).or_insert_with(|| json!({}));
    }
    replace(app, doc, "backend".into());
}

pub fn auto_updates<R: Runtime>(app: &AppHandle<R>) -> bool {
    let store = app.state::<SettingsStore>();
    let v = store.value.lock().unwrap();
    v.pointer("/updates/auto").and_then(Value::as_bool).unwrap_or(true)
}

pub fn toggle_click_through<R: Runtime>(app: &AppHandle<R>) {
    let current = behavior(app).click_through;
    set_path(app, "behavior.clickThrough", json!(!current));
}

fn schedule_save<R: Runtime>(app: &AppHandle<R>) {
    let store = app.state::<SettingsStore>();
    let generation = store.save_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SAVE_DEBOUNCE).await;
        let store = app.state::<SettingsStore>();
        if store.save_generation.load(Ordering::SeqCst) == generation {
            flush(&app);
        }
    });
}

/// Write settings to disk now (atomically: temp file + rename).
pub fn flush<R: Runtime>(app: &AppHandle<R>) {
    let Some(path) = settings_path(app) else { return };
    let text = match serde_json::to_string_pretty(&snapshot(app)) {
        Ok(t) => t,
        Err(_) => return,
    };
    if write_atomic(&path, text.as_bytes()).is_err() {
        eprintln!("velune: failed to save settings to {}", path.display());
    }
}

pub fn write_atomic(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)
}
