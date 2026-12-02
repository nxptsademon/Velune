//! Lyrics lookup: local `.lrc` files first, then the on-disk cache, then
//! LRCLIB (https://lrclib.net, free and keyless). Results — including
//! "not found" — are cached so a song is looked up online at most once.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime};

use crate::media::now_ms;

const NEGATIVE_CACHE_MS: u64 = 3 * 24 * 3600 * 1000;
const MAX_CACHE_FILES: usize = 4000;
const LRCLIB: &str = "https://lrclib.net/api";

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LyricsQuery {
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub duration_ms: u64,
    #[serde(default = "yes")]
    pub allow_online: bool,
}

fn yes() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Lyrics {
    pub synced: Option<String>,
    pub plain: Option<String>,
    pub instrumental: bool,
    pub source: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CacheEntry {
    fetched_at: u64,
    lyrics: Option<Lyrics>,
}

pub fn lyrics_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("lyrics"))
}

fn cache_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join("lyrics"))
}

#[tauri::command]
pub async fn fetch_lyrics<R: Runtime>(app: AppHandle<R>, query: LyricsQuery) -> Result<Option<Lyrics>, String> {
    if query.title.trim().is_empty() {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || lookup(&app, &query))
        .await
        .map_err(|e| e.to_string())
}

fn lookup<R: Runtime>(app: &AppHandle<R>, q: &LyricsQuery) -> Option<Lyrics> {
    if let Some(dir) = lyrics_dir(app) {
        if let Some(found) = find_local(&dir, q) {
            return Some(found);
        }
    }

    let cache_file = cache_dir(app).map(|d| d.join(format!("{}.json", cache_key(q))));
    if let Some(path) = &cache_file {
        if let Some(entry) = std::fs::read(path).ok().and_then(|b| serde_json::from_slice::<CacheEntry>(&b).ok()) {
            match entry.lyrics {
                Some(l) => return Some(l),
                None if now_ms().saturating_sub(entry.fetched_at) < NEGATIVE_CACHE_MS => return None,
                None => {}
            }
        }
    }

    if !q.allow_online {
        return None;
    }
    let result = fetch_lrclib(q).ok()?; // network error: don't cache, try again next time
    if let Some(path) = &cache_file {
        let entry = CacheEntry { fetched_at: now_ms(), lyrics: result.clone() };
        if let Ok(bytes) = serde_json::to_vec(&entry) {
            let _ = crate::settings::write_atomic(path, &bytes);
        }
    }
    result
}

fn cache_key(q: &LyricsQuery) -> String {
    let mut h = DefaultHasher::new();
    q.title.to_lowercase().hash(&mut h);
    q.artist.to_lowercase().hash(&mut h);
    q.album.to_lowercase().hash(&mut h);
    (q.duration_ms / 2000).hash(&mut h);
    format!("{:016x}", h.finish())
}

fn sanitize(name: &str) -> String {
    name.chars()
        .map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c })
        .collect::<String>()
        .trim()
        .to_string()
}

fn find_local(dir: &Path, q: &LyricsQuery) -> Option<Lyrics> {
    let artist = sanitize(&q.artist);
    let title = sanitize(&q.title);
    let first_artist = sanitize(q.artist.split(',').next().unwrap_or(""));
    let stems = [format!("{artist} - {title}"), format!("{first_artist} - {title}"), title.clone()];
    for stem in stems.iter().filter(|s| !s.is_empty()) {
        let lrc = dir.join(format!("{stem}.lrc"));
        if let Ok(text) = std::fs::read_to_string(&lrc) {
            return Some(Lyrics { synced: Some(text), source: "local".into(), ..Default::default() });
        }
        let txt = dir.join(format!("{stem}.txt"));
        if let Ok(text) = std::fs::read_to_string(&txt) {
            return Some(Lyrics { plain: Some(text), source: "local".into(), ..Default::default() });
        }
    }
    None
}

fn read_json(req: ureq::RequestBuilder<ureq::typestate::WithoutBody>) -> Result<Option<Value>, ()> {
    match req.call() {
        Ok(mut resp) => {
            let text = resp.body_mut().with_config().limit(2 * 1024 * 1024).read_to_string().map_err(|_| ())?;
            serde_json::from_str(&text).map(Some).map_err(|_| ())
        }
        Err(ureq::Error::StatusCode(404)) => Ok(None),
        Err(_) => Err(()),
    }
}

fn to_lyrics(v: &Value) -> Option<Lyrics> {
    let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string).filter(|t| !t.trim().is_empty());
    let l = Lyrics {
        synced: s("syncedLyrics"),
        plain: s("plainLyrics"),
        instrumental: v.get("instrumental").and_then(Value::as_bool).unwrap_or(false),
        source: "lrclib".into(),
    };
    (l.synced.is_some() || l.plain.is_some() || l.instrumental).then_some(l)
}

fn fetch_lrclib(q: &LyricsQuery) -> Result<Option<Lyrics>, ()> {
    let agent = crate::http::agent();
    let mut get = agent
        .get(format!("{LRCLIB}/get"))
        .query("track_name", &q.title)
        .query("artist_name", &q.artist);
    if !q.album.is_empty() {
        get = get.query("album_name", &q.album);
    }
    if q.duration_ms > 0 {
        get = get.query("duration", (q.duration_ms / 1000).to_string());
    }
    if let Some(v) = read_json(get)? {
        if let Some(l) = to_lyrics(&v) {
            return Ok(Some(l));
        }
    }

    // Fuzzy fallback: best search hit, preferring synced lyrics and a close duration.
    let search = agent
        .get(format!("{LRCLIB}/search"))
        .query("track_name", &q.title)
        .query("artist_name", &q.artist);
    let Some(Value::Array(hits)) = read_json(search)? else { return Ok(None) };
    let want = q.duration_ms as f64 / 1000.0;
    let best = hits
        .iter()
        .filter(|h| {
            let d = h.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
            want <= 0.0 || d <= 0.0 || (d - want).abs() < 8.0
        })
        .max_by_key(|h| {
            let synced = h.get("syncedLyrics").and_then(Value::as_str).is_some() as i64;
            let d = h.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
            synced * 1000 - ((d - want).abs() * 10.0) as i64
        });
    Ok(best.and_then(to_lyrics))
}

/// Trim the cache directory if it grows large. Runs once, off the main thread.
pub fn prune_cache<R: Runtime>(app: &AppHandle<R>) {
    let Some(dir) = cache_dir(app) else { return };
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(20));
        let Ok(rd) = std::fs::read_dir(&dir) else { return };
        let mut files: Vec<(std::time::SystemTime, PathBuf)> = rd
            .filter_map(|e| e.ok())
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
            .collect();
        if files.len() <= MAX_CACHE_FILES {
            return;
        }
        files.sort();
        let excess = files.len() - MAX_CACHE_FILES;
        for (_, p) in files.into_iter().take(excess) {
            let _ = std::fs::remove_file(p);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_file_names() {
        assert_eq!(sanitize("AC/DC: Live?"), "AC_DC_ Live_");
    }

    #[test]
    fn cache_key_ignores_case_and_small_duration_drift() {
        let a = LyricsQuery { title: "Song".into(), artist: "Band".into(), album: "".into(), duration_ms: 200_100, allow_online: true };
        let b = LyricsQuery { title: "song".into(), artist: "BAND".into(), album: "".into(), duration_ms: 201_000, allow_online: true };
        assert_eq!(cache_key(&a), cache_key(&b));
    }

    #[test]
    fn local_files_take_priority() {
        let dir = std::env::temp_dir().join(format!("velune-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Band - Song.lrc"), "[00:01.00]hi").unwrap();
        let q = LyricsQuery { title: "Song".into(), artist: "Band".into(), album: "".into(), duration_ms: 0, allow_online: false };
        let l = find_local(&dir, &q).unwrap();
        assert_eq!(l.synced.as_deref(), Some("[00:01.00]hi"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
