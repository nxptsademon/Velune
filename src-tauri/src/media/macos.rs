//! macOS backend: Spotify and Apple Music.
//!
//! macOS has no public "now playing" API, but both players broadcast a
//! distributed notification whenever playback changes
//! (`com.spotify.client.PlaybackStateChanged`, `com.apple.Music.playerInfo`).
//! We only *listen* for those, so nothing runs while nothing changes. When one
//! arrives, a single AppleScript query reads the player's full state
//! (including the playback position), and controls are sent the same way.
//! The first query makes macOS ask the user to allow Velune to control the
//! player (Automation permission).

use std::process::Command as Process;
use std::ptr::NonNull;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::Duration;

use block2::RcBlock;
use objc2_foundation::{NSDistributedNotificationCenter, NSNotification, NSString};
use tauri::{AppHandle, Manager, Runtime};

use super::{now_ms, publish, Command, CommandSink, NowPlaying};

const COALESCE: Duration = Duration::from_millis(60);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Player {
    Spotify,
    Music,
}

const PLAYERS: [Player; 2] = [Player::Spotify, Player::Music];

impl Player {
    fn app(self) -> &'static str {
        match self {
            Player::Spotify => "Spotify",
            Player::Music => "Music",
        }
    }
    fn bundle_id(self) -> &'static str {
        match self {
            Player::Spotify => "com.spotify.client",
            Player::Music => "com.apple.Music",
        }
    }
    fn notification(self) -> &'static str {
        match self {
            Player::Spotify => "com.spotify.client.PlaybackStateChanged",
            Player::Music => "com.apple.Music.playerInfo",
        }
    }
    fn index(self) -> usize {
        self as usize
    }
}

enum Msg {
    Changed(Player),
    Cmd(Command),
}

#[derive(Default, Clone, Debug, PartialEq)]
struct State {
    status: String,
    title: String,
    artist: String,
    album: String,
    duration_ms: u64,
    position_ms: u64,
    position_at: u64,
    art_url: String,
    /// When this player last reported a change (higher = more recent).
    last_event: u64,
}

impl State {
    fn playing(&self) -> bool {
        self.status == "playing"
    }
    fn has_track(&self) -> bool {
        !self.title.is_empty() && self.status != "stopped"
    }
    fn track_key(&self) -> String {
        format!("{}\u{1f}{}\u{1f}{}", self.title, self.artist, self.album)
    }
}

pub fn start<R: Runtime>(app: AppHandle<R>) -> CommandSink {
    let (tx, rx) = channel::<Msg>();
    // Must run on the main thread (Tauri's setup does), whose run loop
    // delivers the notifications.
    for p in PLAYERS {
        observe(p, tx.clone());
    }
    let _ = std::thread::Builder::new()
        .name("velune-macos-media".into())
        .spawn(move || run(app, rx));
    Box::new(move |cmd| {
        let _ = tx.send(Msg::Cmd(cmd));
    })
}

fn observe(player: Player, tx: Sender<Msg>) {
    let center = NSDistributedNotificationCenter::defaultCenter();
    let name = NSString::from_str(player.notification());
    let block = RcBlock::new(move |_note: NonNull<NSNotification>| {
        let _ = tx.send(Msg::Changed(player));
    });
    let token = unsafe { center.addObserverForName_object_queue_usingBlock(Some(&name), None, None, &block) };
    // Observe for the lifetime of the app.
    std::mem::forget(token);
}

fn run<R: Runtime>(app: AppHandle<R>, rx: Receiver<Msg>) {
    let mut states: [State; 2] = Default::default();
    let mut dirty = [true, true];
    let mut clock: u64 = 0;
    let mut art_key = String::new();
    let mut art_id: Option<String> = None;

    loop {
        if dirty.iter().any(|d| *d) {
            for p in PLAYERS {
                let i = p.index();
                if !dirty[i] {
                    continue;
                }
                let last_event = states[i].last_event;
                states[i] = query(p).unwrap_or_default();
                states[i].last_event = last_event;
            }
            dirty = [false, false];

            let active = PLAYERS
                .iter()
                .copied()
                .filter(|p| states[p.index()].has_track())
                .max_by_key(|p| (states[p.index()].playing(), states[p.index()].last_event));

            match active {
                None => publish(&app, NowPlaying::default()),
                Some(p) => {
                    let s = states[p.index()].clone();
                    let key = format!("{}\u{1f}{}", p.app(), s.track_key());
                    let new_track = key != art_key;
                    if new_track {
                        art_key = key;
                        art_id = None;
                    }
                    publish(&app, now_playing(p, &s, art_id.clone()));
                    if new_track {
                        // Artwork can take a moment (network for Spotify), so the
                        // track is shown first and the art follows.
                        art_id = load_art(&app, p, &s);
                        if art_id.is_some() {
                            publish(&app, now_playing(p, &s, art_id.clone()));
                        }
                    }
                }
            }
        }

        // While a player is playing, re-read its position now and then
        // (each read starts a small osascript process, so less often than on
        // other platforms). Paused: just wait for notifications.
        let playing = PLAYERS.iter().find(|p| states[p.index()].playing()).copied();
        let first = match playing {
            Some(p) => match rx.recv_timeout(super::RESYNC_INTERVAL * 4) {
                Ok(m) => Some(m),
                Err(RecvTimeoutError::Timeout) => {
                    dirty[p.index()] = true;
                    None
                }
                Err(RecvTimeoutError::Disconnected) => return,
            },
            None => match rx.recv() {
                Ok(m) => Some(m),
                Err(_) => return,
            },
        };
        let Some(first) = first else { continue };
        handle(first, &mut dirty, &states);
        loop {
            match rx.recv_timeout(COALESCE) {
                Ok(m) => handle(m, &mut dirty, &states),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        // Note which player spoke most recently, so it wins ties.
        for p in PLAYERS {
            if dirty[p.index()] {
                clock += 1;
                states[p.index()].last_event = clock;
            }
        }
    }
}

fn handle(msg: Msg, dirty: &mut [bool; 2], states: &[State; 2]) {
    match msg {
        Msg::Changed(p) => dirty[p.index()] = true,
        Msg::Cmd(cmd) => {
            let target = PLAYERS
                .iter()
                .copied()
                .filter(|p| states[p.index()].has_track())
                .max_by_key(|p| (states[p.index()].playing(), states[p.index()].last_event));
            let Some(p) = target else { return };
            let action = match cmd {
                Command::Toggle => "playpause".to_string(),
                Command::Next => "next track".to_string(),
                Command::Prev => "previous track".to_string(),
                Command::Seek { position_ms } => format!("set player position to {:.3}", position_ms as f64 / 1000.0),
            };
            let _ = osascript(&format!("tell application id \"{}\" to {}", p.bundle_id(), action));
            // Players don't always announce seeks; refresh anyway.
            dirty[p.index()] = true;
        }
    }
}

fn osascript(script: &str) -> Option<String> {
    let out = Process::new("/usr/bin/osascript").arg("-e").arg(script).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim_end_matches(['\n', '\r']).to_string())
}

/// AppleScript formats reals with the user's locale ("12,5" in many).
fn num(s: &str) -> f64 {
    s.trim().replace(',', ".").parse().unwrap_or(0.0)
}

fn query(p: Player) -> Option<State> {
    // `is running` never launches the app; the tell block only runs if it is.
    let fields = match p {
        Player::Spotify => {
            "set d to (duration of t) / 1000\n  set u to artwork url of t"
        }
        Player::Music => "set d to duration of t\n  set u to \"\"",
    };
    let script = format!(
        r#"if application id "{id}" is not running then return ""
tell application id "{id}"
  set s to player state as string
  if s is "stopped" then return s
  try
    set t to current track
  on error
    return s
  end try
  {fields}
  return s & tab & (name of t) & tab & (artist of t) & tab & (album of t) & tab & (d as string) & tab & ((player position) as string) & tab & u
end tell"#,
        id = p.bundle_id(),
    );
    let out = osascript(&script)?;
    if out.is_empty() {
        return None;
    }
    let f: Vec<&str> = out.split('\t').collect();
    let at = now_ms();
    Some(State {
        status: f.first().map(|s| s.trim().to_lowercase()).unwrap_or_default(),
        title: f.get(1).unwrap_or(&"").to_string(),
        artist: f.get(2).unwrap_or(&"").to_string(),
        album: f.get(3).unwrap_or(&"").to_string(),
        duration_ms: (num(f.get(4).unwrap_or(&"0")) * 1000.0) as u64,
        position_ms: (num(f.get(5).unwrap_or(&"0")) * 1000.0) as u64,
        position_at: at,
        art_url: f.get(6).unwrap_or(&"").trim().to_string(),
        last_event: 0,
    })
}

fn now_playing(p: Player, s: &State, art: Option<String>) -> NowPlaying {
    NowPlaying {
        active: true,
        source: p.bundle_id().into(),
        title: s.title.clone(),
        artist: s.artist.clone(),
        album: s.album.clone(),
        duration_ms: s.duration_ms,
        position_ms: s.position_ms,
        position_at: s.position_at,
        playing: s.playing(),
        rate: 1.0,
        art,
        can_seek: true,
        can_next: true,
        can_prev: true,
    }
}

fn load_art<R: Runtime>(app: &AppHandle<R>, p: Player, s: &State) -> Option<String> {
    let bytes = match p {
        Player::Spotify => {
            if s.art_url.is_empty() {
                return None;
            }
            crate::art::load_url(&s.art_url)?
        }
        Player::Music => {
            // Music only exposes artwork as raw data, so have it written to a file.
            let path = app.path().app_cache_dir().ok()?.join("music-artwork.bin");
            std::fs::create_dir_all(path.parent()?).ok()?;
            let posix = path.to_string_lossy().replace('"', "");
            let script = format!(
                r#"tell application id "com.apple.Music"
  try
    set d to raw data of artwork 1 of current track
  on error
    return ""
  end try
end tell
set f to open for access (POSIX file "{posix}") with write permission
set eof f to 0
write d to f
close access f
return "ok""#
            );
            if osascript(&script)?.trim() != "ok" {
                return None;
            }
            let bytes = std::fs::read(&path).ok()?;
            let _ = std::fs::remove_file(&path);
            bytes
        }
    };
    crate::art::put(app, bytes)
}

#[cfg(test)]
mod tests {
    use super::num;

    #[test]
    fn parses_locale_numbers() {
        assert_eq!(num("12.5"), 12.5);
        assert_eq!(num("12,5"), 12.5);
        assert_eq!(num(""), 0.0);
    }
}
