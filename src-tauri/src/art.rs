//! Album art is kept in memory (current track only) and served to the
//! webview through the `art://` URI scheme. This avoids base64-encoding
//! images over IPC and lets the webview decode them natively and cache them.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::sync::{Arc, Mutex};

use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime, UriSchemeContext};

const MAX_ART_BYTES: usize = 10 * 1024 * 1024;

/// (id, mime type, bytes)
type StoredArt = (String, &'static str, Arc<Vec<u8>>);

#[derive(Default)]
pub struct ArtStore {
    current: Mutex<Option<StoredArt>>,
}

/// Store new art bytes and return the id the frontend should request.
pub fn put<R: Runtime>(app: &AppHandle<R>, bytes: Vec<u8>) -> Option<String> {
    if bytes.is_empty() || bytes.len() > MAX_ART_BYTES {
        return None;
    }
    let mime = sniff_mime(&bytes)?;
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    let id = format!("{:016x}", hasher.finish());
    let store = app.state::<ArtStore>();
    let mut cur = store.current.lock().unwrap();
    if cur.as_ref().map(|c| c.0 == id).unwrap_or(false) {
        return Some(id);
    }
    // Only one image is ever held: the previous track's art is dropped here.
    *cur = Some((id.clone(), mime, Arc::new(bytes)));
    Some(id)
}

pub fn protocol<R: Runtime>(ctx: UriSchemeContext<'_, R>, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let wanted = req.uri().path().trim_matches('/').to_string();
    let store = ctx.app_handle().state::<ArtStore>();
    let cur = store.current.lock().unwrap();
    match cur.as_ref() {
        Some((id, mime, bytes)) if *id == wanted => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, *mime)
            .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(bytes.as_ref().clone())
            .unwrap(),
        _ => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap(),
    }
}

fn sniff_mime(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else if b.starts_with(b"GIF8") {
        Some("image/gif")
    } else if b.len() > 12 && &b[4..12] == b"ftypavif" {
        Some("image/avif")
    } else if b.starts_with(b"BM") {
        Some("image/bmp")
    } else {
        None
    }
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
/// Load art from an MPRIS-style URL (`file://` or `http(s)://`).
pub fn load_url(url: &str) -> Option<Vec<u8>> {
    if let Some(path) = url.strip_prefix("file://") {
        let path = percent_decode(path);
        let meta = std::fs::metadata(&path).ok()?;
        if meta.len() as usize > MAX_ART_BYTES {
            return None;
        }
        std::fs::read(path).ok()
    } else if url.starts_with("https://") || url.starts_with("http://") {
        crate::http::get_bytes(url, MAX_ART_BYTES as u64)
    } else {
        None
    }
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn percent_decode(s: &str) -> String {
    fn hex(b: u8) -> Option<u8> {
        match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            b'A'..=b'F' => Some(b - b'A' + 10),
            _ => None,
        }
    }
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push(h << 4 | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_percent_escapes() {
        assert_eq!(percent_decode("/tmp/My%20Song%21.jpg"), "/tmp/My Song!.jpg");
        assert_eq!(percent_decode("/a%2"), "/a%2");
        assert_eq!(percent_decode("%41"), "A");
    }

    #[test]
    fn sniffs_common_formats() {
        assert_eq!(sniff_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
        assert_eq!(sniff_mime(b"\x89PNG\r\n\x1a\n...."), Some("image/png"));
        assert_eq!(sniff_mime(b"hello"), None);
    }
}
