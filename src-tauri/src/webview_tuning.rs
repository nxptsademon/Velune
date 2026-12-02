//! Platform webview knobs that reduce memory for a small, always-on widget.

use tauri::{Runtime, WebviewWindow};

/// Linux: WebKit's GL compositing roughly triples the web process's memory
/// (and burns CPU) when there is no GPU and Mesa falls back to software
/// rendering. Decide before any webview exists: `performance.gpu` = "on" /
/// "off", or "auto" = off when the machine exposes no DRM render node.
#[cfg(target_os = "linux")]
pub fn configure_linux_gpu() {
    if std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_some() {
        return; // the user already decided
    }
    let pref = read_gpu_pref().unwrap_or_else(|| "auto".into());
    let has_gpu = std::fs::read_dir("/dev/dri")
        .map(|rd| rd.flatten().any(|e| e.file_name().to_string_lossy().starts_with("renderD")))
        .unwrap_or(false);
    let disable = match pref.as_str() {
        "on" => false,
        "off" => true,
        _ => !has_gpu,
    };
    if disable {
        // Single-threaded at this point (called before Tauri starts).
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }
}

#[cfg(target_os = "linux")]
fn read_gpu_pref() -> Option<String> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".config")))?;
    let text = std::fs::read_to_string(base.join("app.velune.widget").join("settings.json")).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    v.pointer("/performance/gpu")?.as_str().map(str::to_string)
}

/// Per-window tuning applied right after creation.
pub fn tune<R: Runtime>(window: &WebviewWindow<R>) {
    #[cfg(target_os = "linux")]
    let _ = window.with_webview(|pw| {
        use webkit2gtk::{CacheModel, WebContextExt, WebViewExt};
        // A widget never navigates: skip page/back-forward caches.
        if let Some(ctx) = pw.inner().context() {
            ctx.set_cache_model(CacheModel::DocumentViewer);
        }
    });
    #[cfg(not(target_os = "linux"))]
    let _ = window;
}

/// Windows: while the widget is idle (paused / hidden) let WebView2 trim the
/// renderer's memory; restore normal behaviour when music plays.
pub fn set_idle<R: Runtime>(window: &WebviewWindow<R>, idle: bool) {
    #[cfg(windows)]
    let _ = window.with_webview(move |pw| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows::core::Interface;
        if let Ok(core) = pw.controller().CoreWebView2() {
            if let Ok(v19) = core.cast::<ICoreWebView2_19>() {
                let level = if idle {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                };
                let _ = v19.SetMemoryUsageTargetLevel(level);
            }
        }
    });
    #[cfg(not(windows))]
    let _ = (window, idle);
}
