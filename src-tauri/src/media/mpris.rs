//! MPRIS (D-Bus) backend for Linux.
//!
//! We subscribe to three signal streams: `PropertiesChanged` on the MPRIS path,
//! `Seeked`, and `NameOwnerChanged` (players starting/stopping). Each signal
//! only marks a player "dirty"; a short debounce then refreshes those players
//! with a single `GetAll` round-trip. Nothing runs while no signals arrive.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use futures_util::StreamExt;
use tauri::{AppHandle, Runtime};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::time::{sleep_until, Instant};
use zbus::message::Type as MessageType;
use zbus::zvariant::{ObjectPath, OwnedValue, Value};
use zbus::{Connection, MatchRule, MessageStream};

use super::{now_ms, publish, Command, CommandSink, NowPlaying};

const PREFIX: &str = "org.mpris.MediaPlayer2.";
const PLAYER_IFACE: &str = "org.mpris.MediaPlayer2.Player";
const MPRIS_PATH: &str = "/org/mpris/MediaPlayer2";
const DEBOUNCE: Duration = Duration::from_millis(40);

enum Internal {
    Cmd(Command),
    Art { url: String, id: Option<String> },
}

#[derive(Default, Clone)]
struct Player {
    well_known: String,
    status: String,
    /// Monotonic counter of the last time this player was seen playing/changing.
    last_active: u64,
    title: String,
    artist: String,
    album: String,
    art_url: String,
    track_id: Option<String>,
    length_us: i64,
    position_us: i64,
    position_at: u64,
    rate: f64,
    can_seek: bool,
    can_next: bool,
    can_prev: bool,
}

pub fn start<R: Runtime>(app: AppHandle<R>) -> CommandSink {
    let (tx, mut rx) = unbounded_channel::<Internal>();
    let loop_tx = tx.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            if let Err(err) = run(&app, &mut rx, &loop_tx).await {
                eprintln!("velune: MPRIS watcher stopped ({err}); retrying in 5s");
            }
            publish(&app, NowPlaying::default());
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });
    Box::new(move |cmd| {
        let _ = tx.send(Internal::Cmd(cmd));
    })
}

async fn signal_stream(
    conn: &Connection,
    iface: &'static str,
    member: &'static str,
    path: Option<&'static str>,
) -> zbus::Result<MessageStream> {
    let mut rule = MatchRule::builder()
        .msg_type(MessageType::Signal)
        .interface(iface)?
        .member(member)?;
    if let Some(p) = path {
        rule = rule.path(p)?;
    }
    MessageStream::for_match_rule(rule.build(), conn, Some(64)).await
}

async fn run<R: Runtime>(
    app: &AppHandle<R>,
    rx: &mut UnboundedReceiver<Internal>,
    tx: &UnboundedSender<Internal>,
) -> zbus::Result<()> {
    let conn = Connection::session().await?;
    let mut props =
        signal_stream(&conn, "org.freedesktop.DBus.Properties", "PropertiesChanged", Some(MPRIS_PATH)).await?;
    let mut seeks = signal_stream(&conn, PLAYER_IFACE, "Seeked", Some(MPRIS_PATH)).await?;
    let mut owners = signal_stream(&conn, "org.freedesktop.DBus", "NameOwnerChanged", None).await?;

    // unique bus name (":1.42") -> player
    let mut players: HashMap<String, Player> = HashMap::new();
    let mut clock: u64 = 0;
    let mut dirty: HashSet<String> = HashSet::new();

    let names: Vec<String> = call(&conn, "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "ListNames", &())
        .await?
        .body()
        .deserialize()?;
    for name in names.into_iter().filter(|n| n.starts_with(PREFIX)) {
        if let Ok(reply) = call(&conn, "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "GetNameOwner", &(name.as_str(),)).await {
            if let Ok(unique) = reply.body().deserialize::<String>() {
                players.insert(unique.clone(), Player { well_known: name, rate: 1.0, ..Default::default() });
                dirty.insert(unique);
            }
        }
    }

    let mut deadline: Option<Instant> = Some(Instant::now());
    let mut art_requested = String::new();
    let mut art_loaded: (String, Option<String>) = (String::new(), None);

    loop {
        tokio::select! {
            msg = props.next() => match msg {
                Some(Ok(m)) => {
                    if let Some(sender) = m.header().sender() {
                        let s = sender.to_string();
                        if players.contains_key(&s) {
                            dirty.insert(s);
                            deadline.get_or_insert_with(|| Instant::now() + DEBOUNCE);
                        }
                    }
                }
                Some(Err(_)) => {}
                None => return Err(zbus::Error::Failure("signal stream closed".into())),
            },
            msg = seeks.next() => match msg {
                Some(Ok(m)) => {
                    if let Some(sender) = m.header().sender() {
                        let s = sender.to_string();
                        if players.contains_key(&s) {
                            dirty.insert(s);
                            deadline.get_or_insert_with(|| Instant::now() + DEBOUNCE);
                        }
                    }
                }
                Some(Err(_)) => {}
                None => return Err(zbus::Error::Failure("signal stream closed".into())),
            },
            msg = owners.next() => match msg {
                Some(Ok(m)) => {
                    if let Ok((name, old_owner, new_owner)) = m.body().deserialize::<(String, String, String)>() {
                        if name.starts_with(PREFIX) {
                            if !old_owner.is_empty() {
                                players.remove(&old_owner);
                                dirty.remove(&old_owner);
                            }
                            if !new_owner.is_empty() {
                                players.insert(new_owner.clone(), Player { well_known: name, rate: 1.0, ..Default::default() });
                                dirty.insert(new_owner);
                            }
                            deadline.get_or_insert_with(|| Instant::now() + DEBOUNCE);
                        }
                    }
                }
                Some(Err(_)) => {}
                None => return Err(zbus::Error::Failure("signal stream closed".into())),
            },
            internal = rx.recv() => match internal {
                Some(Internal::Cmd(cmd)) => {
                    if let Some(p) = active(&players) {
                        let _ = execute(&conn, p, cmd).await;
                    }
                }
                Some(Internal::Art { url, id }) => {
                    art_loaded = (url, id);
                    deadline.get_or_insert_with(Instant::now);
                }
                None => return Ok(()),
            },
            // Drift correction: re-read the playing player's position.
            _ = tokio::time::sleep(super::RESYNC_INTERVAL), if deadline.is_none() && active(&players).map(|p| p.status == "Playing").unwrap_or(false) => {
                if let Some(unique) = players.iter().find(|(_, p)| p.status == "Playing").map(|(u, _)| u.clone()) {
                    dirty.insert(unique);
                    deadline = Some(Instant::now());
                }
            },
            _ = async { sleep_until(deadline.unwrap()).await }, if deadline.is_some() => {
                deadline = None;
                for unique in dirty.drain() {
                    let Some(player) = players.get_mut(&unique) else { continue };
                    match get_all(&conn, &player.well_known).await {
                        Ok(map) => {
                            clock += 1;
                            apply(player, &map, clock);
                        }
                        Err(_) => { players.remove(&unique); }
                    }
                }

                let snapshot = match active(&players) {
                    Some(p) => {
                        // Kick off art loading off the async runtime; result comes back as Internal::Art.
                        if p.art_url != art_requested {
                            art_requested = p.art_url.clone();
                            if p.art_url.is_empty() {
                                art_loaded = (String::new(), None);
                            } else {
                                let url = p.art_url.clone();
                                let app2 = app.clone();
                                let tx2 = tx.clone();
                                tauri::async_runtime::spawn_blocking(move || {
                                    let id = crate::art::load_url(&url).and_then(|b| crate::art::put(&app2, b));
                                    let _ = tx2.send(Internal::Art { url, id });
                                });
                            }
                        }
                        let art = if art_loaded.0 == p.art_url { art_loaded.1.clone() } else { None };
                        to_now_playing(p, art)
                    }
                    None => NowPlaying::default(),
                };
                publish(app, snapshot);
            }
        }
    }
}

async fn call<B>(
    conn: &Connection,
    dest: &str,
    path: &str,
    iface: &str,
    method: &str,
    body: &B,
) -> zbus::Result<zbus::Message>
where
    B: serde::Serialize + zbus::zvariant::DynamicType,
{
    conn.call_method(Some(dest), path, Some(iface), method, body).await
}

async fn get_all(conn: &Connection, bus: &str) -> zbus::Result<HashMap<String, OwnedValue>> {
    let reply = call(conn, bus, MPRIS_PATH, "org.freedesktop.DBus.Properties", "GetAll", &(PLAYER_IFACE,)).await?;
    reply.body().deserialize()
}

fn apply(p: &mut Player, props: &HashMap<String, OwnedValue>, clock: u64) {
    let get = |k: &str| props.get(k).map(|v| &**v);
    let status = get("PlaybackStatus").and_then(as_string).unwrap_or_default();
    if status == "Playing" || status != p.status {
        p.last_active = clock;
    }
    p.status = status;
    p.rate = get("Rate").and_then(as_f64).filter(|r| *r > 0.0).unwrap_or(1.0);
    p.position_us = get("Position").and_then(as_i64).unwrap_or(0).max(0);
    p.position_at = now_ms();
    p.can_seek = get("CanSeek").and_then(as_bool).unwrap_or(false);
    p.can_next = get("CanGoNext").and_then(as_bool).unwrap_or(false);
    p.can_prev = get("CanGoPrevious").and_then(as_bool).unwrap_or(false);

    if let Some(Value::Dict(meta)) = get("Metadata").map(unwrap_variant) {
        let mut m: HashMap<String, &Value> = HashMap::new();
        for (k, v) in meta.iter() {
            if let Some(key) = as_string(k) {
                m.insert(key, v);
            }
        }
        let title = m.get("xesam:title").and_then(|v| as_string(v)).unwrap_or_default();
        let artist = m.get("xesam:artist").map(|v| as_strings(v).join(", ")).unwrap_or_default();
        let album = m.get("xesam:album").and_then(|v| as_string(v)).unwrap_or_default();
        if title != p.title || artist != p.artist {
            p.last_active = clock;
        }
        p.title = title;
        p.artist = artist;
        p.album = album;
        p.art_url = m.get("mpris:artUrl").and_then(|v| as_string(v)).unwrap_or_default();
        p.track_id = m.get("mpris:trackid").and_then(|v| as_string(v));
        p.length_us = m.get("mpris:length").and_then(|v| as_i64(v)).unwrap_or(0).max(0);
    }
}

/// Prefer the most recently active *playing* player, then the most recently active one.
fn active(players: &HashMap<String, Player>) -> Option<&Player> {
    players
        .values()
        .filter(|p| p.status != "Stopped" || !p.title.is_empty())
        .max_by_key(|p| (p.status == "Playing", p.last_active))
}

fn to_now_playing(p: &Player, art: Option<String>) -> NowPlaying {
    let playing = p.status == "Playing";
    NowPlaying {
        active: !p.title.is_empty() || playing,
        source: p.well_known.clone(),
        title: p.title.clone(),
        artist: p.artist.clone(),
        album: p.album.clone(),
        duration_ms: (p.length_us / 1000) as u64,
        position_ms: (p.position_us / 1000) as u64,
        position_at: p.position_at,
        playing,
        rate: p.rate,
        art,
        can_seek: p.can_seek,
        can_next: p.can_next,
        can_prev: p.can_prev,
    }
}

async fn execute(conn: &Connection, p: &Player, cmd: Command) -> zbus::Result<()> {
    let bus = p.well_known.as_str();
    match cmd {
        Command::Toggle => call(conn, bus, MPRIS_PATH, PLAYER_IFACE, "PlayPause", &()).await.map(|_| ()),
        Command::Next => call(conn, bus, MPRIS_PATH, PLAYER_IFACE, "Next", &()).await.map(|_| ()),
        Command::Prev => call(conn, bus, MPRIS_PATH, PLAYER_IFACE, "Previous", &()).await.map(|_| ()),
        Command::Seek { position_ms } => {
            let target_us = (position_ms as i64) * 1000;
            if let Some(track) = p.track_id.as_deref().and_then(|t| ObjectPath::try_from(t).ok()) {
                if call(conn, bus, MPRIS_PATH, PLAYER_IFACE, "SetPosition", &(track, target_us)).await.is_ok() {
                    return Ok(());
                }
            }
            // Fallback: relative seek from the extrapolated position.
            let elapsed_ms = now_ms().saturating_sub(p.position_at) as f64 * p.rate;
            let current_us = p.position_us + if p.status == "Playing" { (elapsed_ms * 1000.0) as i64 } else { 0 };
            call(conn, bus, MPRIS_PATH, PLAYER_IFACE, "Seek", &(target_us - current_us,)).await.map(|_| ())
        }
    }
}

fn unwrap_variant<'a>(v: &'a Value<'a>) -> &'a Value<'a> {
    match v {
        Value::Value(inner) => unwrap_variant(inner),
        other => other,
    }
}

fn as_string(v: &Value) -> Option<String> {
    match unwrap_variant(v) {
        Value::Str(s) => Some(s.to_string()),
        Value::ObjectPath(p) => Some(p.to_string()),
        _ => None,
    }
}

fn as_strings(v: &Value) -> Vec<String> {
    match unwrap_variant(v) {
        Value::Array(a) => a.iter().filter_map(as_string).collect(),
        other => as_string(other).into_iter().collect(),
    }
}

fn as_i64(v: &Value) -> Option<i64> {
    match unwrap_variant(v) {
        Value::I64(x) => Some(*x),
        Value::U64(x) => Some(*x as i64),
        Value::I32(x) => Some(*x as i64),
        Value::U32(x) => Some(*x as i64),
        Value::F64(x) => Some(*x as i64),
        _ => None,
    }
}

fn as_f64(v: &Value) -> Option<f64> {
    match unwrap_variant(v) {
        Value::F64(x) => Some(*x),
        other => as_i64(other).map(|x| x as f64),
    }
}

fn as_bool(v: &Value) -> Option<bool> {
    match unwrap_variant(v) {
        Value::Bool(b) => Some(*b),
        _ => None,
    }
}
