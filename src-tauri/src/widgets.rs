//! Native window management: one widget window per selected monitor, plus a
//! settings window that only exists while it is open (closing it frees its
//! whole webview, keeping idle memory low).

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, Runtime, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent,
};

use crate::settings::{self, Behavior};

pub const SETTINGS_LABEL: &str = "settings";
const WIDGET_PREFIX: &str = "widget-";
const EDGE_MARGIN: i32 = 16;
const SETTLE_DELAY: Duration = Duration::from_millis(220);
const MAX_MEDIA_BYTES: usize = 300 * 1024 * 1024;

#[derive(Default)]
pub struct WidgetState {
    positions: Mutex<HashMap<String, (i32, i32)>>,
    ready: Mutex<HashSet<String>>,
    move_generation: Mutex<HashMap<String, u64>>,
    hide_generation: AtomicU64,
    save_generation: AtomicU64,
    user_hidden: AtomicBool,
    /// Last idle state pushed to the webviews (0 = unknown, 1 = active, 2 = idle).
    idle_state: std::sync::atomic::AtomicU8,
}

pub fn is_widget(label: &str) -> bool {
    label.starts_with(WIDGET_PREFIX)
}

fn widgets<R: Runtime>(app: &AppHandle<R>) -> Vec<WebviewWindow<R>> {
    app.webview_windows()
        .into_iter()
        .filter(|(label, _)| is_widget(label))
        .map(|(_, w)| w)
        .collect()
}

fn state_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("window-state.json"))
}

pub fn init<R: Runtime>(app: &AppHandle<R>) {
    if let Some(path) = state_path(app) {
        if let Ok(bytes) = std::fs::read(path) {
            if let Ok(map) = serde_json::from_slice::<HashMap<String, (i32, i32)>>(&bytes) {
                *app.state::<WidgetState>().positions.lock().unwrap() = map;
            }
        }
    }
    reconcile(app);
}

fn monitor_label(m: &Monitor, index: usize) -> String {
    let name: String = m
        .name()
        .map(|n| n.chars().filter(|c| c.is_ascii_alphanumeric()).collect())
        .unwrap_or_default();
    if name.is_empty() {
        format!("{WIDGET_PREFIX}{index}")
    } else {
        format!("{WIDGET_PREFIX}{name}")
    }
}

fn selected_monitors<R: Runtime>(app: &AppHandle<R>, b: &Behavior) -> Vec<(String, Monitor)> {
    let all = app.available_monitors().unwrap_or_default();
    let labelled: Vec<(String, Monitor)> = all
        .iter()
        .enumerate()
        .map(|(i, m)| (monitor_label(m, i), m.clone()))
        .collect();
    let primary = || -> Vec<(String, Monitor)> {
        let p = app.primary_monitor().ok().flatten();
        let pick = p
            .and_then(|p| labelled.iter().find(|(_, m)| m.name() == p.name() && m.position() == p.position()).cloned())
            .or_else(|| labelled.first().cloned());
        pick.into_iter().collect()
    };
    match &b.monitors {
        Value::String(s) if s == "all" => labelled.clone(),
        Value::Array(names) => {
            let wanted: HashSet<&str> = names.iter().filter_map(Value::as_str).collect();
            let chosen: Vec<_> = labelled
                .iter()
                .filter(|(_, m)| m.name().map(|n| wanted.contains(n.as_str())).unwrap_or(false))
                .cloned()
                .collect();
            if chosen.is_empty() { primary() } else { chosen }
        }
        _ => primary(),
    }
}

/// Create/close widget windows so there is exactly one per selected monitor.
pub fn reconcile<R: Runtime>(app: &AppHandle<R>) {
    let b = settings::behavior(app);
    let targets = selected_monitors(app, &b);
    let wanted: HashSet<String> = targets.iter().map(|(l, _)| l.clone()).collect();
    for w in widgets(app) {
        if !wanted.contains(w.label()) {
            app.state::<WidgetState>().ready.lock().unwrap().remove(w.label());
            let _ = w.destroy();
        }
    }
    for (label, monitor) in targets {
        if app.get_webview_window(&label).is_none() {
            create_widget(app, &label, &monitor, &b);
        }
    }
}

fn on_screen<R: Runtime>(app: &AppHandle<R>, (x, y): (i32, i32)) -> bool {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .any(|m| {
            let p = m.position();
            let s = m.size();
            x >= p.x - 8 && y >= p.y - 8 && x < p.x + s.width as i32 - 32 && y < p.y + s.height as i32 - 32
        })
}

fn create_widget<R: Runtime>(app: &AppHandle<R>, label: &str, monitor: &Monitor, b: &Behavior) {
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("Velune")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(b.always_on_top)
        .visible_on_all_workspaces(true)
        .focusable(false)
        .focused(false)
        .visible(false)
        .inner_size(380.0, 180.0);
    let window = match builder.build() {
        Ok(w) => w,
        Err(e) => {
            eprintln!("velune: could not create widget window: {e}");
            return;
        }
    };
    let saved = app.state::<WidgetState>().positions.lock().unwrap().get(label).copied();
    match saved.filter(|p| on_screen(app, *p)) {
        Some((x, y)) => {
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
        None => {
            let guess = (380.0 * monitor.scale_factor()) as u32;
            place_default(&window, monitor, (guess, guess / 2));
        }
    }
    let _ = window.set_ignore_cursor_events(b.click_through);
    apply_effects(&window, &settings::background_type(app));
    crate::webview_tuning::tune(&window);
}

/// Top-right corner of the monitor's work area. `size` is the physical window
/// size; a hidden window may not know its own size yet (GTK reports 0×0), so
/// callers pass what the page measured.
fn place_default<R: Runtime>(window: &WebviewWindow<R>, monitor: &Monitor, size: (u32, u32)) -> PhysicalPosition<i32> {
    let wa = monitor.work_area();
    let x = wa.position.x + wa.size.width as i32 - size.0 as i32 - EDGE_MARGIN;
    let y = wa.position.y + EDGE_MARGIN;
    let pos = PhysicalPosition::new(x.max(wa.position.x), y);
    let _ = window.set_position(pos);
    pos
}

/// Native blur behind the window for the "acrylic" background.
fn apply_effects<R: Runtime>(window: &WebviewWindow<R>, background: &str) {
    #[cfg(any(windows, target_os = "macos"))]
    {
        use tauri::window::{Effect, EffectsBuilder};
        if background == "acrylic" {
            #[cfg(windows)]
            let effect = Effect::Acrylic;
            #[cfg(target_os = "macos")]
            let effect = Effect::HudWindow;
            let _ = window.set_effects(EffectsBuilder::new().effect(effect).radius(14.0).build());
        } else {
            let _ = window.set_effects(None);
        }
    }
    #[cfg(windows)]
    {
        // With the native material the whole window is the card, so let DWM
        // draw the shadow and round the corners (Windows 11).
        let _ = window.set_shadow(background == "acrylic");
        use windows::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND,
        };
        if let Ok(hwnd) = window.hwnd() {
            let pref = if background == "acrylic" { DWMWCP_ROUND } else { DWMWCP_DONOTROUND };
            unsafe {
                let _ = DwmSetWindowAttribute(
                    hwnd,
                    DWMWA_WINDOW_CORNER_PREFERENCE,
                    &pref as *const _ as *const core::ffi::c_void,
                    std::mem::size_of_val(&pref) as u32,
                );
            }
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = (window, background);
}

pub fn native_blur_supported() -> bool {
    cfg!(any(windows, target_os = "macos"))
}

/// React to a settings change coming from any window.
pub fn apply_settings<R: Runtime>(app: &AppHandle<R>, old: &Behavior, old_bg: &str) {
    let b = settings::behavior(app);
    if b.monitors != old.monitors {
        reconcile(app);
    }
    let bg = settings::background_type(app);
    for w in widgets(app) {
        if b.always_on_top != old.always_on_top {
            let _ = w.set_always_on_top(b.always_on_top);
        }
        if b.click_through != old.click_through {
            let _ = w.set_ignore_cursor_events(b.click_through);
        }
        if bg != old_bg {
            apply_effects(&w, &bg);
        }
    }
    if b.click_through_hotkey != old.click_through_hotkey {
        crate::register_hotkey(app);
    }
    if b.show_only_when_playing != old.show_only_when_playing || b.hide_delay_sec != old.hide_delay_sec {
        update_visibility(app);
    }
}

pub fn on_playback_changed<R: Runtime>(app: &AppHandle<R>, _active: bool, playing: bool) {
    update_visibility(app);
    set_idle(app, !playing);
}

/// Tell the webviews whether the widget is idle so they can trim memory.
fn set_idle<R: Runtime>(app: &AppHandle<R>, idle: bool) {
    let st = app.state::<WidgetState>();
    let next = if idle { 2 } else { 1 };
    if st.idle_state.swap(next, Ordering::SeqCst) == next {
        return;
    }
    for w in widgets(app) {
        crate::webview_tuning::set_idle(&w, idle);
    }
}

pub fn set_user_hidden<R: Runtime>(app: &AppHandle<R>, hidden: bool) {
    app.state::<WidgetState>().user_hidden.store(hidden, Ordering::SeqCst);
    update_visibility(app);
    crate::tray::sync(app);
}

pub fn user_hidden<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<WidgetState>().user_hidden.load(Ordering::SeqCst)
}

fn set_widgets_visible<R: Runtime>(app: &AppHandle<R>, visible: bool) {
    let ready = app.state::<WidgetState>().ready.lock().unwrap().clone();
    for w in widgets(app).into_iter().filter(|w| ready.contains(w.label())) {
        if w.is_visible().unwrap_or(!visible) != visible {
            let _ = if visible { w.show() } else { w.hide() };
            crate::webview_tuning::set_idle(&w, !visible || !crate::media::is_playing(app));
            // Lets the page fully suspend animations even if the webview
            // doesn't report itself hidden on this platform.
            let _ = w.emit("widget-visibility", visible);
        }
    }
}

/// Decide whether widgets should be on screen ("show only while playing",
/// the tray's hide toggle). Hiding after playback stops is delayed so the
/// widget doesn't flicker between tracks.
pub fn update_visibility<R: Runtime>(app: &AppHandle<R>) {
    let b = settings::behavior(app);
    let st = app.state::<WidgetState>();
    let generation = st.hide_generation.fetch_add(1, Ordering::SeqCst) + 1;
    if st.user_hidden.load(Ordering::SeqCst) {
        set_widgets_visible(app, false);
        return;
    }
    if !b.show_only_when_playing || crate::media::is_playing(app) {
        set_widgets_visible(app, true);
        return;
    }
    let app = app.clone();
    let delay = Duration::from_secs_f64(b.hide_delay_sec.clamp(0.0, 600.0));
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(delay).await;
        let st = app.state::<WidgetState>();
        if st.hide_generation.load(Ordering::SeqCst) == generation && !crate::media::is_playing(&app) {
            set_widgets_visible(&app, false);
        }
    });
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    match event {
        WindowEvent::Moved(_) if is_widget(window.label()) => schedule_settle(window),
        WindowEvent::Destroyed if is_widget(window.label()) => {
            let app = window.app_handle();
            app.state::<WidgetState>().ready.lock().unwrap().remove(window.label());
        }
        _ => {}
    }
}

/// Moves arrive continuously while dragging; act once the window has settled.
fn schedule_settle<R: Runtime>(window: &Window<R>) {
    let app = window.app_handle().clone();
    let label = window.label().to_string();
    let generation = {
        let st = app.state::<WidgetState>();
        let mut map = st.move_generation.lock().unwrap();
        let g = map.entry(label.clone()).or_insert(0);
        *g += 1;
        *g
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SETTLE_DELAY).await;
        let current = app.state::<WidgetState>().move_generation.lock().unwrap().get(&label).copied();
        if current != Some(generation) {
            return;
        }
        if let Some(w) = app.get_webview_window(&label) {
            settle(&app, &w);
        }
    });
}

fn settle<R: Runtime>(app: &AppHandle<R>, w: &WebviewWindow<R>) {
    let Ok(mut pos) = w.outer_position() else { return };
    let b = settings::behavior(app);
    if b.snap_to_edges && !b.lock_position {
        if let (Ok(size), Ok(Some(monitor))) = (w.outer_size(), w.current_monitor()) {
            let wa = monitor.work_area();
            let threshold = (b.snap_threshold * monitor.scale_factor()) as i32;
            let (left, top) = (wa.position.x, wa.position.y);
            let right = left + wa.size.width as i32;
            let bottom = top + wa.size.height as i32;
            let (w_, h_) = (size.width as i32, size.height as i32);
            let snapped = PhysicalPosition::new(
                snap(pos.x, w_, left, right, threshold),
                snap(pos.y, h_, top, bottom, threshold),
            );
            if snapped != pos {
                let _ = w.set_position(snapped);
                pos = snapped;
            }
        }
    }
    let st = app.state::<WidgetState>();
    st.positions.lock().unwrap().insert(w.label().to_string(), (pos.x, pos.y));
    schedule_state_save(app);
}

/// Snap one axis: align to the near edge if within `threshold` pixels.
fn snap(pos: i32, len: i32, min: i32, max: i32, threshold: i32) -> i32 {
    if (pos - min).abs() <= threshold {
        min
    } else if (max - (pos + len)).abs() <= threshold {
        max - len
    } else {
        pos
    }
}

fn schedule_state_save<R: Runtime>(app: &AppHandle<R>) {
    let st = app.state::<WidgetState>();
    let generation = st.save_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(800)).await;
        let st = app.state::<WidgetState>();
        if st.save_generation.load(Ordering::SeqCst) != generation {
            return;
        }
        let map = st.positions.lock().unwrap().clone();
        if let (Some(path), Ok(bytes)) = (state_path(&app), serde_json::to_vec_pretty(&map)) {
            let _ = settings::write_atomic(&path, &bytes);
        }
    });
}

pub fn open_settings<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(SETTINGS_LABEL) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    if let Ok(w) = WebviewWindowBuilder::new(app, SETTINGS_LABEL, WebviewUrl::App("settings.html".into()))
        .title("Velune Settings")
        .inner_size(960.0, 700.0)
        .min_inner_size(720.0, 520.0)
        .center()
        .build()
    {
        crate::webview_tuning::tune(&w);
    }
}

// ---------------------------------------------------------------- commands

/// The widget calls this once it has sized itself (logical `width` × `height`),
/// so it never flashes at the wrong size or position.
#[tauri::command]
pub fn widget_ready<R: Runtime>(app: AppHandle<R>, window: WebviewWindow<R>, first_run: bool, width: f64, height: f64) {
    let label = window.label().to_string();
    let saved = app.state::<WidgetState>().positions.lock().unwrap().get(&label).copied();
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten());
    let mut placed = None;
    if let Some(m) = &monitor {
        let scale = m.scale_factor();
        let size = ((width * scale).round().max(1.0) as u32, (height * scale).round().max(1.0) as u32);
        placed = Some(if first_run || saved.filter(|p| on_screen(&app, *p)).is_none() {
            place_default(&window, m, size)
        } else {
            let (x, y) = saved.unwrap();
            // Keep a remembered position fully on screen if the widget grew.
            let wa = m.work_area();
            let max_x = wa.position.x + wa.size.width as i32 - size.0 as i32;
            let max_y = wa.position.y + wa.size.height as i32 - size.1 as i32;
            let p = PhysicalPosition::new(x.min(max_x).max(wa.position.x), y.min(max_y).max(wa.position.y));
            let _ = window.set_position(p);
            p
        });
    }
    app.state::<WidgetState>().ready.lock().unwrap().insert(label);
    update_visibility(&app);
    // Some X11 setups ignore moves made before a window is first mapped.
    if let Some(p) = placed {
        if window.is_visible().unwrap_or(false) {
            let _ = window.set_position(p);
        }
    }
}

#[tauri::command]
pub async fn open_settings_window<R: Runtime>(app: AppHandle<R>) {
    open_settings(&app);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: &'static str,
    os: &'static str,
    native_blur: bool,
    /// False when the webview renders without GPU compositing (Linux, no GPU).
    gpu_compositing: bool,
    lyrics_dir: String,
    config_dir: String,
    monitors: Vec<String>,
}

#[tauri::command]
pub fn app_info<R: Runtime>(app: AppHandle<R>) -> AppInfo {
    let path_str = |p: Option<PathBuf>| p.map(|p| p.display().to_string()).unwrap_or_default();
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        native_blur: native_blur_supported(),
        gpu_compositing: std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none(),
        lyrics_dir: path_str(crate::lyrics::lyrics_dir(&app)),
        config_dir: path_str(app.path().app_config_dir().ok()),
        monitors: app
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .filter_map(|m| m.name().cloned())
            .collect(),
    }
}

fn media_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("media"))
}

/// Copy a user-chosen background image/video into the app's media folder
/// (the only folder the asset protocol may read). Body is the raw file bytes.
#[tauri::command]
pub fn import_media<R: Runtime>(app: AppHandle<R>, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw file bytes".into());
    };
    if bytes.is_empty() || bytes.len() > MAX_MEDIA_BYTES {
        return Err("file is empty or larger than 300 MB".into());
    }
    let ext = request
        .headers()
        .get("x-file-ext")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    const ALLOWED: [&str; 9] = ["png", "jpg", "jpeg", "webp", "gif", "avif", "mp4", "webm", "m4v"];
    if !ALLOWED.contains(&ext.as_str()) {
        return Err(format!("unsupported file type: .{ext}"));
    }
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut h);
    let dir = media_dir(&app).ok_or("no data directory")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{:016x}.{ext}", h.finish()));
    if !path.exists() {
        settings::write_atomic(&path, bytes).map_err(|e| e.to_string())?;
    }
    Ok(path.display().to_string())
}

/// Remove imported media no longer referenced by settings.
pub fn prune_media<R: Runtime>(app: &AppHandle<R>) {
    let Some(dir) = media_dir(app) else { return };
    let s = settings::snapshot(app);
    let keep: HashSet<String> = ["/background/image", "/background/video"]
        .iter()
        .filter_map(|p| s.pointer(p).and_then(Value::as_str).map(str::to_string))
        .collect();
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path().display().to_string();
            if !keep.contains(&p) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

/// Save exported presets etc. to the Downloads folder (no dialog plugin needed).
#[tauri::command]
pub fn save_text_file<R: Runtime>(app: AppHandle<R>, name: String, contents: String) -> Result<String, String> {
    let safe: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || "-_. ".contains(c) { c } else { '_' })
        .collect();
    let safe = if safe.trim().is_empty() { "velune-export.json".to_string() } else { safe };
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?;
    let path = dir.join(safe);
    std::fs::write(&path, contents).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[tauri::command]
pub fn set_widgets_hidden<R: Runtime>(app: AppHandle<R>, hidden: bool) {
    set_user_hidden(&app, hidden);
}

#[cfg(test)]
mod tests {
    use super::snap;

    #[test]
    fn snaps_to_nearest_edge_within_threshold() {
        assert_eq!(snap(10, 100, 0, 1000, 24), 0);
        assert_eq!(snap(885, 100, 0, 1000, 24), 900);
        assert_eq!(snap(400, 100, 0, 1000, 24), 400);
        assert_eq!(snap(-15, 100, 0, 1000, 24), 0);
    }
}
