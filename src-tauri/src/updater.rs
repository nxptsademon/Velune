//! Auto-update: check the GitHub Releases feed and ask before installing.
//!
//! Releases are published by CI (see .github/workflows/build.yml), which
//! uploads signed installers plus `latest.json`. The app verifies every
//! download against the public key in tauri.conf.json, so a tampered or
//! unsigned file is never installed.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

const FIRST_CHECK: Duration = Duration::from_secs(20);
const INTERVAL: Duration = Duration::from_secs(6 * 3600);

#[derive(Default)]
pub struct UpdateState {
    busy: AtomicBool,
    /// Version the user said "Later" to; not asked again until restart.
    declined: Mutex<Option<String>>,
}

/// Builds without an updater public key (e.g. local builds) never check.
pub fn configured<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(Value::as_str)
        .map(|k| !k.trim().is_empty())
        .unwrap_or(false)
}

pub fn start<R: Runtime>(app: AppHandle<R>) {
    if !configured(&app) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        loop {
            if crate::settings::auto_updates(&app) {
                let _ = check(&app, false).await;
            }
            tokio::time::sleep(INTERVAL).await;
        }
    });
}

/// Check now. Returns a short status line for the settings window; when an
/// update exists the user is asked in a dialog.
pub async fn check<R: Runtime>(app: &AppHandle<R>, manual: bool) -> Result<String, String> {
    if !configured(app) {
        return Err("Updates are not set up for this build.".into());
    }
    let st = app.state::<UpdateState>();
    if st.busy.swap(true, Ordering::SeqCst) {
        return Ok("Already checking…".into());
    }
    let result = async {
        let updater = app.updater().map_err(|e| e.to_string())?;
        let found = updater.check().await.map_err(|e| {
            // No published release yet looks like a missing latest.json.
            let msg = e.to_string();
            if msg.contains("release JSON") || msg.contains("404") {
                "No published update was found.".to_string()
            } else {
                format!("Could not check for updates: {msg}")
            }
        })?;
        match found {
            None => Ok(format!("Velune {} is the latest version.", app.package_info().version)),
            Some(update) => {
                let version = update.version.clone();
                let declined = st.declined.lock().unwrap().clone();
                if !manual && declined.as_deref() == Some(version.as_str()) {
                    return Ok(format!("Velune {version} is available."));
                }
                ask(app.clone(), update);
                Ok(format!("Velune {version} is available."))
            }
        }
    }
    .await;
    st.busy.store(false, Ordering::SeqCst);
    result
}

fn ask<R: Runtime>(app: AppHandle<R>, update: Update) {
    let notes = update
        .body
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(|n| format!("\n\n{}", n.chars().take(600).collect::<String>()))
        .unwrap_or_default();
    let text = format!(
        "Velune {} is available. You have {}.{}\n\nInstall it now? Velune will restart.",
        update.version, update.current_version, notes
    );
    let dialog_app = app.clone();
    dialog_app
        .dialog()
        .message(text)
        .title("Update available")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom("Update now".into(), "Later".into()))
        .show(move |accepted| {
            if !accepted {
                *app.state::<UpdateState>().declined.lock().unwrap() = Some(update.version.clone());
                return;
            }
            tauri::async_runtime::spawn(async move {
                match update.download_and_install(|_, _| {}, || {}).await {
                    Ok(()) => {
                        crate::settings::flush(&app);
                        app.restart();
                    }
                    Err(e) => {
                        app.dialog()
                            .message(format!("The update could not be installed:\n{e}"))
                            .title("Update failed")
                            .kind(MessageDialogKind::Error)
                            .show(|_| {});
                    }
                }
            });
        });
}

#[tauri::command]
pub async fn check_for_updates<R: Runtime>(app: AppHandle<R>) -> Result<String, String> {
    check(&app, true).await
}

/// Tray menu: check and report the result in a dialog when there's nothing to install.
pub fn check_from_tray<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = check(&app, true).await;
        let (text, kind) = match &result {
            Ok(t) if t.contains("is available") => return, // the update dialog is showing
            Ok(t) => (t.clone(), MessageDialogKind::Info),
            Err(e) => (e.clone(), MessageDialogKind::Warning),
        };
        app.dialog().message(text).title("Velune updates").kind(kind).show(|_| {});
    });
}
