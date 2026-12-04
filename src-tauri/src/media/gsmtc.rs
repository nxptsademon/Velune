//! Windows backend: GlobalSystemMediaTransportControls (the same API the
//! volume flyout uses). WinRT event handlers only push a message onto a
//! channel; a dedicated thread coalesces bursts and reads the session state.
//! With no events the thread blocks on `recv()` and uses zero CPU.

use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::Duration;

use tauri::{AppHandle, Runtime};
use windows::Foundation::TypedEventHandler;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionMediaProperties as MediaProperties,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Storage::Streams::DataReader;

use super::{now_ms, publish, Command, CommandSink, NowPlaying};

const COALESCE: Duration = Duration::from_millis(40);
/// 100 ns ticks between 1601-01-01 and 1970-01-01.
const EPOCH_DIFF_TICKS: i64 = 116_444_736_000_000_000;

enum Msg {
    SessionChanged,
    Media,
    Playback,
    Timeline,
    Cmd(Command),
}

#[derive(Default)]
struct Dirty {
    session: bool,
    media: bool,
    playback: bool,
    timeline: bool,
}

impl Dirty {
    fn any(&self) -> bool {
        self.session || self.media || self.playback || self.timeline
    }
}

struct Attached {
    session: Session,
    tokens: [i64; 3],
}

impl Attached {
    fn detach(self) {
        let _ = self.session.RemoveMediaPropertiesChanged(self.tokens[0]);
        let _ = self.session.RemovePlaybackInfoChanged(self.tokens[1]);
        let _ = self.session.RemoveTimelinePropertiesChanged(self.tokens[2]);
    }
}

pub fn start<R: Runtime>(app: AppHandle<R>) -> CommandSink {
    let (tx, rx) = channel::<Msg>();
    let thread_tx = tx.clone();
    let _ = std::thread::Builder::new()
        .name("velune-gsmtc".into())
        .spawn(move || run(app, rx, thread_tx));
    Box::new(move |cmd| {
        let _ = tx.send(Msg::Cmd(cmd));
    })
}

fn run<R: Runtime>(app: AppHandle<R>, rx: Receiver<Msg>, tx: Sender<Msg>) {
    let manager = loop {
        match Manager::RequestAsync().and_then(|op| op.join()) {
            Ok(m) => break m,
            Err(_) => std::thread::sleep(Duration::from_secs(5)),
        }
    };
    let session_tx = tx.clone();
    let _ = manager.CurrentSessionChanged(&TypedEventHandler::new(move |_, _| {
        let _ = session_tx.send(Msg::SessionChanged);
        Ok(())
    }));

    let mut attached: Option<Attached> = None;
    let mut state = NowPlaying::default();
    let mut last_media_key = String::new();
    let mut dirty = Dirty { session: true, ..Default::default() };

    loop {
        if dirty.any() {
            if dirty.session {
                if let Some(a) = attached.take() {
                    a.detach();
                }
                attached = manager.GetCurrentSession().ok().and_then(|s| attach(s, &tx));
                dirty.media = true;
                dirty.playback = true;
                dirty.timeline = true;
                if attached.is_none() {
                    state = NowPlaying::default();
                    last_media_key.clear();
                }
            }
            if let Some(a) = &attached {
                let s = &a.session;
                state.active = true;
                state.source = s.SourceAppUserModelId().map(|h| h.to_string()).unwrap_or_default();
                if dirty.media {
                    if let Ok(props) = s.TryGetMediaPropertiesAsync().and_then(|op| op.join()) {
                        state.title = props.Title().map(|h| h.to_string()).unwrap_or_default();
                        state.artist = props.Artist().map(|h| h.to_string()).unwrap_or_default();
                        state.album = props.AlbumTitle().map(|h| h.to_string()).unwrap_or_default();
                        let key = format!("{}\u{1f}{}\u{1f}{}", state.title, state.artist, state.album);
                        // Thumbnails often arrive in a second MediaPropertiesChanged
                        // event, so re-read whenever media changes, but keep the old
                        // art if this read yields nothing for the same track.
                        let art = read_thumbnail(&props).and_then(|b| crate::art::put(&app, b));
                        if art.is_some() || key != last_media_key {
                            state.art = art;
                        }
                        last_media_key = key;
                    }
                }
                if dirty.playback {
                    if let Ok(info) = s.GetPlaybackInfo() {
                        state.playing = matches!(info.PlaybackStatus(), Ok(Status::Playing));
                        state.rate = info
                            .PlaybackRate()
                            .and_then(|r| r.Value())
                            .ok()
                            .filter(|r| *r > 0.0)
                            .unwrap_or(1.0);
                        if let Ok(c) = info.Controls() {
                            state.can_next = c.IsNextEnabled().unwrap_or(false);
                            state.can_prev = c.IsPreviousEnabled().unwrap_or(false);
                            state.can_seek = c.IsPlaybackPositionEnabled().unwrap_or(false);
                        }
                    }
                }
                if dirty.timeline || dirty.playback {
                    if let Ok(t) = s.GetTimelineProperties() {
                        let start = t.StartTime().map(|v| v.Duration).unwrap_or(0);
                        let end = t.EndTime().map(|v| v.Duration).unwrap_or(0);
                        let pos = t.Position().map(|v| v.Duration).unwrap_or(0);
                        state.duration_ms = ((end - start).max(0) / 10_000) as u64;
                        state.position_ms = ((pos - start).max(0) / 10_000) as u64;
                        let now = now_ms();
                        let updated = t
                            .LastUpdatedTime()
                            .map(|d| (d.UniversalTime - EPOCH_DIFF_TICKS) / 10_000)
                            .unwrap_or(0);
                        // Position is "as of LastUpdatedTime"; reject nonsense timestamps.
                        state.position_at = if updated > 0 && (updated as u64) <= now && now - (updated as u64) < 86_400_000 {
                            updated as u64
                        } else {
                            now
                        };
                    }
                }
            }
            publish(&app, state.clone());
            dirty = Dirty::default();
        }

        // Block until something happens, then swallow the burst that usually follows.
        // While playing, wake periodically to re-read the position so drift
        // against the player's real clock is corrected; block while paused.
        let first = if state.playing {
            match rx.recv_timeout(super::RESYNC_INTERVAL) {
                Ok(msg) => Some(msg),
                Err(RecvTimeoutError::Timeout) => {
                    dirty.timeline = true;
                    None
                }
                Err(RecvTimeoutError::Disconnected) => return,
            }
        } else {
            match rx.recv() {
                Ok(msg) => Some(msg),
                Err(_) => return,
            }
        };
        let Some(first) = first else { continue };
        handle(first, &mut dirty, attached.as_ref());
        loop {
            match rx.recv_timeout(COALESCE) {
                Ok(msg) => handle(msg, &mut dirty, attached.as_ref()),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }
}

fn handle(msg: Msg, dirty: &mut Dirty, attached: Option<&Attached>) {
    match msg {
        Msg::SessionChanged => dirty.session = true,
        Msg::Media => dirty.media = true,
        Msg::Playback => dirty.playback = true,
        Msg::Timeline => dirty.timeline = true,
        Msg::Cmd(cmd) => {
            let Some(a) = attached else { return };
            let s = &a.session;
            let _ = match cmd {
                Command::Toggle => s.TryTogglePlayPauseAsync().and_then(|op| op.join()),
                Command::Next => s.TrySkipNextAsync().and_then(|op| op.join()),
                Command::Prev => s.TrySkipPreviousAsync().and_then(|op| op.join()),
                Command::Seek { position_ms } => {
                    let start = s
                        .GetTimelineProperties()
                        .and_then(|t| t.StartTime())
                        .map(|v| v.Duration)
                        .unwrap_or(0);
                    s.TryChangePlaybackPositionAsync(start + position_ms as i64 * 10_000)
                        .and_then(|op| op.join())
                }
            };
            // Some apps don't raise timeline events after a seek; refresh anyway.
            dirty.playback = true;
            dirty.timeline = true;
        }
    }
}

fn attach(session: Session, tx: &Sender<Msg>) -> Option<Attached> {
    let t1 = tx.clone();
    let t2 = tx.clone();
    let t3 = tx.clone();
    let media = session
        .MediaPropertiesChanged(&TypedEventHandler::new(move |_, _| {
            let _ = t1.send(Msg::Media);
            Ok(())
        }))
        .ok()?;
    let playback = session
        .PlaybackInfoChanged(&TypedEventHandler::new(move |_, _| {
            let _ = t2.send(Msg::Playback);
            Ok(())
        }))
        .ok()?;
    let timeline = session
        .TimelinePropertiesChanged(&TypedEventHandler::new(move |_, _| {
            let _ = t3.send(Msg::Timeline);
            Ok(())
        }))
        .ok()?;
    Some(Attached { session, tokens: [media, playback, timeline] })
}

fn read_thumbnail(props: &MediaProperties) -> Option<Vec<u8>> {
    let reference = props.Thumbnail().ok()?;
    let stream = reference.OpenReadAsync().ok()?.join().ok()?;
    let size = stream.Size().ok()?;
    if size == 0 || size > 10 * 1024 * 1024 {
        return None;
    }
    let reader = DataReader::CreateDataReader(&stream).ok()?;
    let loaded = reader.LoadAsync(size as u32).ok()?.join().ok()?;
    let mut buf = vec![0u8; loaded as usize];
    reader.ReadBytes(&mut buf).ok()?;
    let _ = stream.Close();
    Some(buf)
}
