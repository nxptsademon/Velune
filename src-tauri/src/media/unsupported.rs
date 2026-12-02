//! Placeholder for platforms without a now-playing backend yet (macOS).
//! The widget shows its "nothing playing" state.

use tauri::{AppHandle, Runtime};

use super::{publish, CommandSink, NowPlaying};

pub fn start<R: Runtime>(app: AppHandle<R>) -> CommandSink {
    publish(&app, NowPlaying::default());
    Box::new(|_| {})
}
