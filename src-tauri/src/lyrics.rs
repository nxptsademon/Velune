//! Multi-source lyrics engine.
//!
//! Lookup order (first hit wins):
//! 1. the user's own `.lrc` / `.txt` files
//! 2. the on-disk cache (including "not found", which expires)
//! 3. LRCLIB exact match, synced
//! 4. NetEase Cloud Music, synced (mostly publisher-supplied)
//! 5. LRCLIB search: synced lyrics of the same recording (±3 s)
//! 6. synced lyrics of another version of the song (radio edit, remaster…),
//!    retimed to this version's length
//! 7. plain lyrics from any source, with timestamps generated from the song
//!    structure ("estimated")
//!
//! Every result, generated timings included, is cached, so a song is only
//! processed once. Network failures are never cached, so the frontend can
//! simply retry later.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime};

use crate::media::now_ms;

/// "Not found" is re-checked after this long (sources keep growing).
const NEGATIVE_CACHE_MS: u64 = 6 * 3600 * 1000;
const MAX_CACHE_FILES: usize = 4000;
/// Bump when lookup logic changes so old "not found" entries are retried.
const CACHE_VERSION: u32 = 3;
/// Shorter media (reels, clips, ads, notification sounds) never gets lyrics.
const MIN_SONG_MS: u64 = 45_000;
const LRCLIB: &str = "https://lrclib.net/api";
const NETEASE: &str = "https://music.163.com/api";

#[derive(Deserialize, Debug, Clone)]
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
    /// Ignore a cached "not found" (background re-check).
    #[serde(default)]
    pub refresh: bool,
}

fn yes() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Lyrics {
    pub synced: Option<String>,
    pub plain: Option<String>,
    pub instrumental: bool,
    pub source: String,
    /// Timestamps were generated or retimed rather than published.
    #[serde(default)]
    pub estimated: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CacheEntry {
    #[serde(default)]
    version: u32,
    fetched_at: u64,
    lyrics: Option<Lyrics>,
}

pub fn lyrics_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("lyrics"))
}

fn cache_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join("lyrics"))
}

/// `Ok(None)` = no lyrics anywhere; `Err` = network problem, try again later.
#[tauri::command]
pub async fn fetch_lyrics<R: Runtime>(app: AppHandle<R>, query: LyricsQuery) -> Result<Option<Lyrics>, String> {
    if query.title.trim().is_empty() {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || lookup(&app, &query))
        .await
        .map_err(|e| e.to_string())?
}

fn lookup<R: Runtime>(app: &AppHandle<R>, q: &LyricsQuery) -> Result<Option<Lyrics>, String> {
    if let Some(dir) = lyrics_dir(app) {
        if let Some(found) = find_local(&dir, q) {
            return Ok(Some(found));
        }
    }

    let cache_file = cache_dir(app).map(|d| d.join(format!("{}.json", cache_key(q))));
    if let Some(path) = &cache_file {
        if let Some(entry) = std::fs::read(path).ok().and_then(|b| serde_json::from_slice::<CacheEntry>(&b).ok()) {
            match entry.lyrics {
                Some(l) => return Ok(Some(l)),
                None if !q.refresh
                    && entry.version == CACHE_VERSION
                    && now_ms().saturating_sub(entry.fetched_at) < NEGATIVE_CACHE_MS =>
                {
                    return Ok(None)
                }
                None => {}
            }
        }
    }

    if !q.allow_online || !looks_like_music(q) {
        return Ok(None);
    }
    let result = search_online(q)?;
    if let Some(path) = &cache_file {
        let entry = CacheEntry { version: CACHE_VERSION, fetched_at: now_ms(), lyrics: result.clone() };
        if let Ok(bytes) = serde_json::to_vec(&entry) {
            let _ = crate::settings::write_atomic(path, &bytes);
        }
    }
    Ok(result)
}

/// Query every source; only fail if *no* source could be reached.
fn search_online(q: &LyricsQuery) -> Result<Option<Lyrics>, String> {
    let mut reached_any = false;
    let mut plain: Option<(String, String)> = None; // (text, source)
    let mut instrumental = false;
    let mut alternates: Vec<(String, f64)> = Vec::new(); // (synced lrc, its duration in s)

    // 1. LRCLIB exact.
    if let Ok(exact) = lrclib_get(q) {
        reached_any = true;
        if let Some(v) = exact {
            if let Some(s) = text_field(&v, "syncedLyrics") {
                return Ok(Some(found(s, "lrclib", false)));
            }
            if let Some(p) = text_field(&v, "plainLyrics") {
                plain = Some((p, "lrclib".into()));
            }
            instrumental |= v.get("instrumental").and_then(Value::as_bool).unwrap_or(false);
        }
    }

    // 2. NetEase.
    match netease(q) {
        Ok(Some(NetEase::Synced(s))) => return Ok(Some(found(s, "netease", false))),
        Ok(Some(NetEase::Instrumental)) => {
            reached_any = true;
            instrumental = true;
        }
        Ok(None) => reached_any = true,
        Err(()) => {}
    }

    // 3. LRCLIB search: same recording, or another version to retime.
    if let Ok(hits) = lrclib_search(q) {
        reached_any = true;
        let want = q.duration_ms as f64 / 1000.0;
        let mut best_same: Option<(f64, String)> = None;
        for h in &hits {
            if !similar_title(h.get("trackName").and_then(Value::as_str).unwrap_or(""), &q.title)
                || !similar_artist(h.get("artistName").and_then(Value::as_str).unwrap_or(""), &q.artist)
            {
                continue;
            }
            let d = h.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
            let diff = if want > 0.0 && d > 0.0 { (d - want).abs() } else { 0.0 };
            // A very different length means a different recording (or song).
            let same_length = want <= 0.0 || d <= 0.0 || (d / want - 1.0).abs() <= 0.15;
            if let Some(s) = text_field(h, "syncedLyrics") {
                if diff <= 3.0 {
                    if best_same.as_ref().map(|(bd, _)| diff < *bd).unwrap_or(true) {
                        best_same = Some((diff, s));
                    }
                } else if d > 0.0 {
                    alternates.push((s, d));
                }
            } else if plain.is_none() && same_length {
                if let Some(p) = text_field(h, "plainLyrics") {
                    plain = Some((p, "lrclib".into()));
                }
            }
            instrumental |= h.get("instrumental").and_then(Value::as_bool).unwrap_or(false);
        }
        if let Some((_, s)) = best_same {
            return Ok(Some(found(s, "lrclib", false)));
        }
    }

    // 4. Another version of the song, stretched to this one's length.
    let want = q.duration_ms as f64 / 1000.0;
    if want > 0.0 {
        let close = alternates
            .into_iter()
            .filter(|(_, d)| (d / want - 1.0).abs() <= 0.15)
            .min_by(|a, b| (a.1 - want).abs().total_cmp(&(b.1 - want).abs()));
        if let Some((s, d)) = close {
            return Ok(Some(found(retime(&s, want / d), "lrclib (other version, retimed)", true)));
        }
    }

    // 5. Plain lyrics with generated timestamps.
    if let Some((text, source)) = plain {
        let synced = estimate_timestamps(&text, q.duration_ms);
        return Ok(Some(Lyrics {
            synced: (!synced.is_empty()).then_some(synced),
            plain: Some(text),
            instrumental: false,
            source: format!("{source} (timing estimated)"),
            estimated: true,
        }));
    }
    if instrumental {
        return Ok(Some(Lyrics { instrumental: true, source: "lrclib".into(), ..Default::default() }));
    }
    if reached_any {
        Ok(None)
    } else {
        Err("lyrics services could not be reached".into())
    }
}

/// Browser videos, reels and ads usually report a page title and no artist,
/// and searching for those finds unrelated songs that share the title.
pub fn looks_like_music(q: &LyricsQuery) -> bool {
    !q.artist.trim().is_empty() && (q.duration_ms == 0 || q.duration_ms >= MIN_SONG_MS)
}

fn found(synced: String, source: &str, estimated: bool) -> Lyrics {
    Lyrics { synced: Some(synced), plain: None, instrumental: false, source: source.into(), estimated }
}

fn cache_key(q: &LyricsQuery) -> String {
    let mut h = DefaultHasher::new();
    CACHE_VERSION.hash(&mut h); // new matching rules: don't reuse old results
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
            let synced = estimate_timestamps(&text, q.duration_ms);
            return Some(Lyrics {
                synced: (!synced.is_empty()).then_some(synced),
                plain: Some(text),
                source: "local (timing estimated)".into(),
                estimated: true,
                ..Default::default()
            });
        }
    }
    None
}

// ------------------------------------------------------------------ http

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

fn text_field(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_string).filter(|t| !t.trim().is_empty())
}

fn lrclib_get(q: &LyricsQuery) -> Result<Option<Value>, ()> {
    let mut get = crate::http::agent()
        .get(format!("{LRCLIB}/get"))
        .query("track_name", &q.title)
        .query("artist_name", &q.artist);
    if !q.album.is_empty() {
        get = get.query("album_name", &q.album);
    }
    if q.duration_ms > 0 {
        get = get.query("duration", (q.duration_ms / 1000).to_string());
    }
    read_json(get)
}

fn lrclib_search(q: &LyricsQuery) -> Result<Vec<Value>, ()> {
    let search = crate::http::agent()
        .get(format!("{LRCLIB}/search"))
        .query("track_name", &q.title)
        .query("artist_name", &q.artist);
    Ok(match read_json(search)? {
        Some(Value::Array(hits)) => hits,
        _ => Vec::new(),
    })
}

enum NetEase {
    Synced(String),
    Instrumental,
}

fn netease(q: &LyricsQuery) -> Result<Option<NetEase>, ()> {
    let agent = crate::http::agent();
    let artist = q.artist.split(',').next().unwrap_or("").trim();
    let search = agent
        .get(format!("{NETEASE}/search/get"))
        .query("s", format!("{} {}", q.title, artist))
        .query("type", "1")
        .query("limit", "10");
    let Some(v) = read_json(search)? else { return Ok(None) };
    let songs = v.pointer("/result/songs").and_then(Value::as_array).cloned().unwrap_or_default();
    // The same song is often listed several times; some copies have no lyrics.
    for id in netease_matches(&songs, q).into_iter().take(3) {
        let lyric = agent
            .get(format!("{NETEASE}/song/lyric"))
            .query("id", id.to_string())
            .query("lv", "1");
        let Some(l) = read_json(lyric)? else { continue };
        if l.get("pureMusic").and_then(Value::as_bool).unwrap_or(false) || l.get("nolyric").and_then(Value::as_bool).unwrap_or(false) {
            return Ok(Some(NetEase::Instrumental));
        }
        let raw = l.pointer("/lrc/lyric").and_then(Value::as_str).unwrap_or("");
        let cleaned = clean_netease_lrc(raw);
        if cleaned.contains("纯音乐") {
            return Ok(Some(NetEase::Instrumental));
        }
        // Only accept files that are really time-synced and have actual lyrics.
        let timed_lines = cleaned.lines().filter(|l| l.starts_with('[') && l.contains(']') && !l.trim_end().ends_with(']')).count();
        if timed_lines >= 4 {
            return Ok(Some(NetEase::Synced(cleaned)));
        }
    }
    Ok(None)
}

/// Matching songs (same title, artist, ±4 s), closest duration first.
fn netease_matches(songs: &[Value], q: &LyricsQuery) -> Vec<u64> {
    let want = q.duration_ms as f64;
    let wanted_artists: Vec<String> = q.artist.split([',', '&']).map(normalize).filter(|a| !a.is_empty()).collect();
    let mut matches: Vec<(f64, u64)> = songs
        .iter()
        .filter_map(|s| {
            let name = s.get("name").and_then(Value::as_str)?;
            if !similar_title(name, &q.title) {
                return None;
            }
            let artists: Vec<String> = s
                .get("artists")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(|x| x.get("name").and_then(Value::as_str)).map(normalize).collect())
                .unwrap_or_default();
            let artist_ok = wanted_artists.is_empty() || artists.iter().any(|a| wanted_artists.iter().any(|w| a == w || a.contains(w.as_str()) || w.contains(a.as_str())));
            if !artist_ok {
                return None;
            }
            let d = s.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
            let diff = if want > 0.0 && d > 0.0 { (d - want).abs() } else { 0.0 };
            if diff > 4000.0 {
                return None;
            }
            Some((diff, s.get("id").and_then(Value::as_u64)?))
        })
        .collect();
    matches.sort_by(|a, b| a.0.total_cmp(&b.0));
    matches.into_iter().map(|(_, id)| id).collect()
}

/// Drop the block of credit lines NetEase puts first ("作词 : …",
/// "Producer : …"). Only the leading block is touched, so a sung line that
/// happens to contain a colon is kept.
fn clean_netease_lrc(raw: &str) -> String {
    let mut out = Vec::new();
    let mut in_credits = true;
    for line in raw.lines() {
        let text = line.rsplit(']').next().unwrap_or("").trim();
        if in_credits {
            let is_credit = text
                .split_once([':', '：'])
                .map(|(k, _)| !k.trim().is_empty() && k.trim().chars().count() <= 18 && k.split_whitespace().count() <= 3)
                .unwrap_or(false);
            if is_credit || text.is_empty() {
                continue;
            }
            in_credits = false;
        }
        out.push(line);
    }
    out.join("\n")
}

// ------------------------------------------------------------- matching

/// Lowercase, drop "(feat. …)", "- Remastered" and punctuation.
fn normalize(s: &str) -> String {
    let mut t = s.to_lowercase();
    for cut in [" (", " [", " - ", " feat", " ft."] {
        if let Some(i) = t.find(cut) {
            if i > 0 {
                t.truncate(i);
            }
        }
    }
    t.chars().filter(|c| c.is_alphanumeric() || c.is_whitespace()).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

fn artist_names(s: &str) -> Vec<String> {
    s.split([',', '&', ';', '/'])
        .flat_map(|p| p.split(" feat").flat_map(|x| x.split(" ft.")).flat_map(|x| x.split(" x ")))
        .map(normalize)
        .filter(|a| !a.is_empty())
        .collect()
}

/// At least one artist in common ("A, B" matches "A feat. C").
fn similar_artist(candidate: &str, wanted: &str) -> bool {
    let (a, b) = (artist_names(candidate), artist_names(wanted));
    a.iter().any(|x| b.iter().any(|y| x == y || x.contains(y.as_str()) || y.contains(x.as_str())))
}

fn similar_title(candidate: &str, wanted: &str) -> bool {
    let (a, b) = (normalize(candidate), normalize(wanted));
    !a.is_empty() && !b.is_empty() && (a == b || a.starts_with(&b) || b.starts_with(&a))
}

// ------------------------------------------------------------- timing

fn fmt_ts(ms: f64) -> String {
    let ms = ms.max(0.0).round() as u64;
    format!("[{:02}:{:02}.{:02}]", ms / 60_000, (ms / 1000) % 60, (ms % 1000) / 10)
}

/// Scale every `[mm:ss.xx]` and `<mm:ss.xx>` timestamp by `factor`.
pub fn retime(lrc: &str, factor: f64) -> String {
    let mut out = String::with_capacity(lrc.len());
    let mut rest = lrc;
    while let Some(start) = rest.find(['[', '<']) {
        out.push_str(&rest[..start]);
        let open = rest.as_bytes()[start] as char;
        let close = if open == '[' { ']' } else { '>' };
        let Some(len) = rest[start..].find(close) else {
            out.push_str(&rest[start..]);
            return out;
        };
        let inner = &rest[start + 1..start + len];
        match parse_ts(inner) {
            Some(ms) => {
                let ts = fmt_ts(ms as f64 * factor);
                if open == '[' {
                    out.push_str(&ts);
                } else {
                    out.push('<');
                    out.push_str(&ts[1..ts.len() - 1]);
                    out.push('>');
                }
            }
            None => out.push_str(&rest[start..=start + len]),
        }
        rest = &rest[start + len + 1..];
    }
    out.push_str(rest);
    out
}

fn parse_ts(s: &str) -> Option<u64> {
    let (m, rest) = s.split_once(':')?;
    let (sec, frac) = match rest.split_once(['.', ':']) {
        Some((a, b)) => (a, b),
        None => (rest, ""),
    };
    let m: u64 = m.trim().parse().ok()?;
    let sec: u64 = sec.trim().parse().ok()?;
    let frac_ms = match frac.len() {
        0 => 0,
        1 => frac.parse::<u64>().ok()? * 100,
        2 => frac.parse::<u64>().ok()? * 10,
        _ => frac[..3].parse::<u64>().ok()?,
    };
    Some(m * 60_000 + sec * 1000 + frac_ms)
}

fn syllables(line: &str) -> f64 {
    let mut count = 0usize;
    for word in line.split_whitespace() {
        let mut in_vowel = false;
        let mut n = 0;
        for c in word.chars() {
            if !c.is_ascii() {
                // CJK and other scripts: roughly one syllable per character.
                n += 1;
                in_vowel = false;
                continue;
            }
            let v = "aeiouyAEIOUY".contains(c);
            if v && !in_vowel {
                n += 1;
            }
            in_vowel = v;
        }
        count += n.max(1);
    }
    count as f64
}

/// Generate LRC timestamps for plain lyrics from the song structure: an
/// instrumental intro and outro, line length (syllables) and short pauses at
/// blank lines (verse/chorus boundaries).
pub fn estimate_timestamps(plain: &str, duration_ms: u64) -> String {
    let lines: Vec<&str> = plain.lines().map(str::trim).collect();
    let mut items: Vec<(Option<&str>, f64)> = Vec::new(); // (text or gap, weight)
    for l in lines {
        if l.is_empty() {
            if items.last().map(|i| i.0.is_some()).unwrap_or(false) {
                items.push((None, 5.0));
            }
        } else if l.starts_with('[') && l.ends_with(']') {
            // Section labels such as "[Chorus]" are not sung.
            continue;
        } else {
            items.push((Some(l), syllables(l) + 2.5));
        }
    }
    while items.last().map(|i| i.0.is_none()).unwrap_or(false) {
        items.pop();
    }
    let sung = items.iter().filter(|i| i.0.is_some()).count();
    if sung == 0 {
        return String::new();
    }
    let duration = if duration_ms > 0 { duration_ms as f64 } else { sung as f64 * 3500.0 + 20_000.0 };
    let intro = (duration * 0.07).clamp(3_000.0, 16_000.0);
    let outro = (duration * 0.08).clamp(3_000.0, 18_000.0);
    let span = (duration - intro - outro).max(duration * 0.5);
    // Nobody sings faster than ~6 syllables a second for a whole song; if the
    // text can't fit, these lyrics belong to a longer recording.
    let total_syllables: f64 = items.iter().filter(|i| i.0.is_some()).map(|i| i.1 - 2.5).sum();
    if total_syllables / (span / 1000.0) > 6.0 {
        return String::new();
    }
    let total: f64 = items.iter().map(|i| i.1).sum();
    let mut t = intro;
    let mut out = String::new();
    for (text, w) in items {
        out.push_str(&fmt_ts(t));
        if let Some(text) = text {
            out.push_str(text);
        }
        out.push('\n');
        t += span * w / total;
    }
    out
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

    fn q(title: &str, artist: &str, duration_ms: u64) -> LyricsQuery {
        LyricsQuery { title: title.into(), artist: artist.into(), album: "".into(), duration_ms, allow_online: false, refresh: false }
    }

    #[test]
    fn sanitizes_file_names() {
        assert_eq!(sanitize("AC/DC: Live?"), "AC_DC_ Live_");
    }

    #[test]
    fn cache_key_ignores_case_and_small_duration_drift() {
        assert_eq!(cache_key(&q("Song", "Band", 200_100)), cache_key(&q("song", "BAND", 201_000)));
    }

    #[test]
    fn local_files_take_priority() {
        let dir = std::env::temp_dir().join(format!("velune-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Band - Song.lrc"), "[00:01.00]hi").unwrap();
        let l = find_local(&dir, &q("Song", "Band", 0)).unwrap();
        assert_eq!(l.synced.as_deref(), Some("[00:01.00]hi"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn skips_non_music_media() {
        assert!(!looks_like_music(&q("Instagram", "", 21_000)));
        assert!(!looks_like_music(&q("Some clip", "Creator", 21_000)));
        assert!(looks_like_music(&q("Song", "Band", 200_000)));
        assert!(looks_like_music(&q("Song", "Band", 0)));
    }

    #[test]
    fn artists_must_overlap() {
        assert!(similar_artist("Justin Bieber, Daniel Caesar", "Justin Bieber"));
        assert!(similar_artist("A feat. B", "B"));
        assert!(!similar_artist("Somebody Else", "Justin Bieber"));
        assert!(!similar_artist("Anyone", ""));
    }

    #[test]
    fn refuses_to_cram_a_song_into_a_clip() {
        let verse = "so viel cash ich bedecke den bordstein und fahren dessen cousins\n".repeat(40);
        assert!(estimate_timestamps(&verse, 21_000).is_empty());
        assert!(!estimate_timestamps(&verse, 200_000).is_empty());
    }

    #[test]
    fn titles_match_across_versions() {
        assert!(similar_title("Blinding Lights - Radio Edit", "Blinding Lights"));
        assert!(similar_title("Song (feat. Someone)", "song"));
        assert!(!similar_title("Another Song", "Song"));
    }

    #[test]
    fn retimes_line_and_word_tags() {
        let out = retime("[00:10.00]<00:10.00>a <00:12.00>b\n[ar:x]", 2.0);
        assert_eq!(out, "[00:20.00]<00:20.00>a <00:24.00>b\n[ar:x]");
    }

    #[test]
    fn estimates_monotonic_timestamps_within_the_song() {
        let lrc = estimate_timestamps("[Verse]\nfirst line here\nsecond line\n\nchorus line goes on\n", 180_000);
        let times: Vec<u64> = lrc.lines().map(|l| parse_ts(&l[1..9]).unwrap()).collect();
        assert_eq!(lrc.lines().count(), 4); // 3 lines + 1 gap marker, label dropped
        assert!(times.windows(2).all(|w| w[0] < w[1]));
        assert!(times[0] >= 3_000 && *times.last().unwrap() < 180_000);
        assert!(!lrc.contains("[Verse]"));
    }

    #[test]
    fn drops_netease_credit_lines() {
        let raw = "[00:00.000] 作词 : Someone\n[00:01.000] Producer : X Y\n[00:12.300]First sung line\n[00:14.000]Wait: a colon in a lyric\n[00:15.000]Another line";
        let cleaned = clean_netease_lrc(raw);
        assert!(!cleaned.contains("作词"));
        assert!(!cleaned.contains("Producer"));
        assert!(cleaned.contains("Wait: a colon in a lyric"));
        assert!(cleaned.contains("Another line"));
    }

    #[test]
    fn picks_matching_netease_song() {
        let songs: Vec<Value> = serde_json::from_str(
            r#"[{"id":1,"name":"Other","duration":200000,"artists":[{"name":"Band"}]},
                {"id":2,"name":"Song","duration":260000,"artists":[{"name":"Band"}]},
                {"id":3,"name":"Song","duration":201000,"artists":[{"name":"Band"}]},
                {"id":4,"name":"Song","duration":200500,"artists":[{"name":"Imposter"}]}]"#,
        )
        .unwrap();
        assert_eq!(netease_matches(&songs, &q("Song", "Band", 200_000)), vec![3]);
    }

    /// Hits the real services: `cargo test live_sources -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_sources() {
        for (title, artist, ms) in [
            ("Blinding Lights", "The Weeknd", 200_040),
            ("Peaches", "Justin Bieber", 198_000),
            ("晴天", "周杰伦", 269_000),
            ("Bohemian Rhapsody - Remastered 2011", "Queen", 354_000),
            ("Zzzz Nonexistent Song Qwerty", "Nobody At All", 180_000),
            ("Instagram", "", 21_000),
            ("Instagram", "Some Creator", 21_000),
        ] {
            let r = search_online(&LyricsQuery { allow_online: true, ..q(title, artist, ms) });
            match r {
                Ok(Some(l)) => println!(
                    "{title}: source={} estimated={} lines={}",
                    l.source,
                    l.estimated,
                    l.synced.as_deref().unwrap_or("").lines().count()
                ),
                other => println!("{title}: {:?}", other.map(|o| o.map(|l| l.source))),
            }
        }
    }

    #[test]
    #[ignore]
    fn live_netease() {
        for (title, artist, ms) in [("Peaches", "Justin Bieber", 198_000), ("晴天", "周杰伦", 269_000), ("Blinding Lights", "The Weeknd", 200_040)] {
            match netease(&q(title, artist, ms)) {
                Ok(Some(NetEase::Synced(s))) => println!("{title}: netease synced, first lines: {:?}", s.lines().take(2).collect::<Vec<_>>()),
                Ok(Some(NetEase::Instrumental)) => println!("{title}: instrumental"),
                Ok(None) => println!("{title}: none"),
                Err(()) => println!("{title}: network error"),
            }
        }
    }
}
