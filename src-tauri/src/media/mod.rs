//! Now-playing detection.
//!
//! Every backend is event-driven: Windows uses the GlobalSystemMediaTransport-
//! Controls (GSMTC) session events, Linux listens to MPRIS D-Bus signals. There
//! is no polling, so with nothing playing the backend thread sleeps on a channel
//! and uses no CPU. The frontend extrapolates the playback position itself from
//! `position_ms` + `position_at`, so we never stream position ticks over IPC.

use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

#[cfg(target_os = "linux")]
mod mpris;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
mod unsupported;
#[cfg(windows)]
mod gsmtc;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NowPlaying {
    /// A media session exists (it may be paused).
    pub active: bool,
    /// Player identifier, e.g. `Spotify.exe` or `org.mpris.MediaPlayer2.spotify`.
    pub source: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
    /// Position at the instant `position_at` (unix ms).
    pub position_ms: u64,
    pub position_at: u64,
    pub playing: bool,
    pub rate: f64,
    /// Id for `art://localhost/<id>`; `None` when the track has no artwork.
    pub art: Option<String>,
    pub can_seek: bool,
    pub can_next: bool,
    pub can_prev: bool,
}

impl Default for NowPlaying {
    fn default() -> Self {
        Self {
            active: false,
            source: String::new(),
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            duration_ms: 0,
            position_ms: 0,
            position_at: now_ms(),
            playing: false,
            rate: 1.0,
            art: None,
            can_seek: false,
            can_next: false,
            can_prev: false,
        }
    }
}

impl NowPlaying {
    fn position_now(&self, at: u64) -> f64 {
        if self.playing {
            self.position_ms as f64 + (at.saturating_sub(self.position_at)) as f64 * self.rate
        } else {
            self.position_ms as f64
        }
    }

    /// Same track/state, and the reported position matches what the frontend
    /// would extrapolate anyway: no need to wake the webview.
    fn equivalent(&self, other: &NowPlaying) -> bool {
        self.active == other.active
            && self.source == other.source
            && self.title == other.title
            && self.artist == other.artist
            && self.album == other.album
            && self.duration_ms == other.duration_ms
            && self.playing == other.playing
            && (self.rate - other.rate).abs() < 1e-3
            && self.art == other.art
            && self.can_seek == other.can_seek
            && self.can_next == other.can_next
            && self.can_prev == other.can_prev
            && (self.position_now(other.position_at) - other.position_ms as f64).abs() < DRIFT_TOLERANCE_MS
    }
}

#[derive(Deserialize, Debug, Clone, Copy)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Command {
    Toggle,
    Next,
    Prev,
    Seek {
        #[serde(rename = "positionMs")]
        position_ms: u64,
    },
}

pub type CommandSink = Box<dyn Fn(Command) + Send + Sync>;

/// A position report closer than this to the frontend's own extrapolation is
/// not worth waking the webview for.
const DRIFT_TOLERANCE_MS: f64 = 150.0;

/// While music plays, backends re-read the player's position this often and
/// publish it only if it drifted by more than `DRIFT_TOLERANCE_MS`. Nothing
/// runs while paused.
pub const RESYNC_INTERVAL: std::time::Duration = std::time::Duration::from_secs(4);

pub struct MediaState {
    current: Mutex<NowPlaying>,
    sink: Mutex<Option<CommandSink>>,
}

impl Default for MediaState {
    fn default() -> Self {
        Self {
            current: Mutex::new(NowPlaying::default()),
            sink: Mutex::new(None),
        }
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn start<R: Runtime>(app: AppHandle<R>) {
    #[cfg(windows)]
    let sink = gsmtc::start(app.clone());
    #[cfg(target_os = "linux")]
    let sink = mpris::start(app.clone());
    #[cfg(target_os = "macos")]
    let sink = macos::start(app.clone());
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    let sink = unsupported::start(app.clone());
    *app.state::<MediaState>().sink.lock().unwrap() = Some(sink);
}

/// Called by platform backends whenever their view of the session changed.
pub fn publish<R: Runtime>(app: &AppHandle<R>, next: NowPlaying) {
    let state = app.state::<MediaState>();
    {
        let mut cur = state.current.lock().unwrap();
        if cur.equivalent(&next) {
            return;
        }
        *cur = next.clone();
    }
    let _ = app.emit("media-state", &next);
    crate::widgets::on_playback_changed(app, next.active, next.playing);
}

pub fn is_playing<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<MediaState>().current.lock().unwrap().playing
}

#[tauri::command]
pub fn media_state(state: State<'_, MediaState>) -> NowPlaying {
    state.current.lock().unwrap().clone()
}

/// Send a playback command to the active player.
pub fn send<R: Runtime>(app: &AppHandle<R>, command: Command) {
    if let Some(sink) = app.state::<MediaState>().sink.lock().unwrap().as_ref() {
        sink(command);
    }
}

#[tauri::command]
pub fn media_control(state: State<'_, MediaState>, command: Command) {
    if let Some(sink) = state.sink.lock().unwrap().as_ref() {
        sink(command);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> NowPlaying {
        NowPlaying {
            active: true,
            title: "A".into(),
            playing: true,
            position_ms: 10_000,
            position_at: 1_000_000,
            duration_ms: 200_000,
            ..Default::default()
        }
    }

    #[test]
    fn small_position_drift_is_not_a_change() {
        let a = sample();
        let mut b = sample();
        b.position_at = 1_002_000;
        b.position_ms = 12_100; // 100 ms off the extrapolated 12 000
        assert!(a.equivalent(&b));
    }

    #[test]
    fn seeks_and_state_changes_are_changes() {
        let a = sample();
        let mut seek = sample();
        seek.position_ms = 60_000;
        assert!(!a.equivalent(&seek));
        let mut paused = sample();
        paused.playing = false;
        assert!(!a.equivalent(&paused));
    }
}
