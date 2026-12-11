//! Thumbnail cache: fixed on-disk store, mime sniffing, Telegram thumb
//! variant picking, data-URL encoding. Pure parts only — the MTProto fetch
//! lives in the `get_thumbnail` command path.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// One thumbnail variant's pick-relevant facts, flattened out of grammers'
/// `PhotoSize` (whose values cannot be constructed outside the crate —
/// `make_from` is `pub(crate)` — so the picker is tested over these).
#[derive(Debug, Clone, PartialEq)]
pub struct ThumbVariant {
    /// `Some` input location (network-downloadable `Size`/`Progressive`).
    pub located: bool,
    /// Byte size of the variant's payload (`PhotoSize::size()`).
    pub bytes: usize,
    /// Pixel width; 0 where the variant carries no dimensions.
    pub width: i32,
    /// Pixel height; 0 where the variant carries no dimensions.
    pub height: i32,
}

const EXTENSIONS: [(&str, &str); 3] = [
    ("jpg", "image/jpeg"),
    ("webp", "image/webp"),
    ("png", "image/png"),
];

pub fn thumb_dir(app_data: &Path) -> PathBuf {
    app_data.join("thumbnails")
}

/// `file_unique_id` values become cache filenames, and they come from the
/// server's catalog (trusted boundary: the codebase sanitizes download
/// filenames for the same reason — `dl_utils::sanitize_filename`). Reject
/// anything that could escape `thumbnails/` rather than sanitizing into a
/// name the entry could never be found under again.
pub fn uid_is_safe(uid: &str) -> bool {
    !uid.is_empty()
        && uid != "."
        && uid != ".."
        && !uid.contains('/')
        && !uid.contains('\\')
        && !uid.contains('\0')
}

pub fn find_cached(
    dir: &Path,
    uid: &str,
) -> std::io::Result<Option<(&'static str, Vec<u8>)>> {
    for (ext, mime) in EXTENSIONS {
        let path = dir.join(format!("{uid}.{ext}"));
        if let Ok(bytes) = std::fs::read(&path) {
            return Ok(Some((mime, bytes)));
        }
    }
    Ok(None)
}

pub fn store(
    dir: &Path,
    uid: &str,
    mime: &'static str,
    bytes: &[u8],
) -> std::io::Result<()> {
    let ext = EXTENSIONS
        .iter()
        .find(|(_, m)| *m == mime)
        .map(|(e, _)| *e)
        .ok_or_else(|| std::io::Error::other(format!("unknown thumb mime {mime}")))?;
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(format!("{uid}.{ext}")), bytes)
}

pub fn has_none_marker(dir: &Path, uid: &str) -> bool {
    dir.join(format!("{uid}.none")).exists()
}

pub fn write_none_marker(dir: &Path, uid: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(format!("{uid}.none")), b"")
}

pub fn sniff_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 {
        return Some("image/jpeg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 8 && bytes[0..8] == [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a] {
        return Some("image/png");
    }
    None
}

/// Index of the variant to download, per the spec's rule: among located
/// variants prefer the smallest payload whose max dimension is in
/// `200..=640`; else the smallest located; else the first inline variant
/// with payload; `None` when nothing qualifies.
pub fn pick_index(variants: &[ThumbVariant]) -> Option<usize> {
    let located = |v: &ThumbVariant| v.located && v.bytes > 0;
    let inline = |v: &ThumbVariant| !v.located && v.bytes > 0;
    let in_range = |v: &ThumbVariant| v.width.max(v.height) >= 200 && v.width.max(v.height) <= 640;
    variants
        .iter()
        .enumerate()
        .filter(|(_, v)| located(v) && in_range(v))
        .min_by_key(|(_, v)| v.bytes)
        .map(|(i, _)| i)
        .or_else(|| {
            variants
                .iter()
                .enumerate()
                .filter(|(_, v)| located(v))
                .min_by_key(|(_, v)| v.bytes)
                .map(|(i, _)| i)
        })
        .or_else(|| variants.iter().position(inline))
}

pub fn data_url(mime: &str, bytes: &[u8]) -> String {
    use base64::Engine as _;
    format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

// --- thumbnail fetch (get_thumbnail command core) ---

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum ThumbFetchError {
    #[error("message gone")]
    Gone,
    #[error("no media")]
    NoMedia,
    /// The media exists but Telegram holds no thumbnail for it (audio,
    /// voice, some documents). Negative result, not a failure.
    #[error("no thumbnail available")]
    NoThumb,
    #[error("flood wait {0}s")]
    FloodWait(i64),
    #[error("transport: {0}")]
    Transport(String),
}

#[async_trait::async_trait]
pub trait ThumbSource: Send + Sync {
    async fn fetch_thumb(
        &self,
        chat_id: i64,
        message_id: i64,
    ) -> Result<Vec<u8>, ThumbFetchError>;
}

// --- link-row (YouTube) thumbnail fetch ---

/// Outcome of an HTTP thumbnail fetch: `Permanent` negatives may write the
/// `.none` marker (like `ThumbFetchError::NoThumb`); `Transient` failures
/// must write neither marker nor memo, or one network blip would kill the
/// preview for good.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ThumbHttpDisposition {
    Permanent,
    Transient,
}

/// Which 4xx/5xx answers are worth remembering as "no thumbnail ever".
pub fn classify_http_status(status: u16) -> ThumbHttpDisposition {
    match status {
        400 | 403 | 404 | 410 => ThumbHttpDisposition::Permanent,
        _ => ThumbHttpDisposition::Transient,
    }
}

/// Fetch raw thumbnail bytes over plain HTTP (YouTube static thumbs — no
/// auth, no API). Transport errors and transient statuses surface as `Err`;
/// permanent statuses answer with the disposition instead of bytes.
pub async fn fetch_url_bytes(
    client: &reqwest::Client,
    url: &str,
) -> Result<Result<Vec<u8>, ThumbHttpDisposition>, String> {
    let res = client
        .get(url)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| format!("thumb fetch: {e}"))?;
    let status = res.status().as_u16();
    if !(200..300).contains(&status) {
        return Ok(Err(classify_http_status(status)));
    }
    let bytes = res
        .bytes()
        .await
        .map_err(|e| format!("thumb body: {e}"))?
        .to_vec();
    Ok(Ok(bytes))
}

/// Steps 1-3 of the command flow: disk hit / none marker / session memo —
/// everything answerable without the MTProto source. `None` = must fetch.
pub fn cached_answer(
    dir: &Path,
    memo: &Mutex<HashMap<String, String>>,
    uid: &str,
) -> Option<Result<Option<String>, String>> {
    if let Ok(Some((mime, bytes))) = find_cached(dir, uid) {
        return Some(Ok(Some(data_url(mime, &bytes))));
    }
    if has_none_marker(dir, uid) {
        return Some(Ok(None));
    }
    if let Some(url) = memo.lock().unwrap().get(uid) {
        return Some(Ok(Some(url.clone())));
    }
    None
}

pub async fn resolve_thumbnail<S: ThumbSource>(
    dir: &Path,
    memo: &Mutex<HashMap<String, String>>,
    src: &S,
    chat_id: i64,
    message_id: i64,
    uid: &str,
) -> Result<Option<String>, String> {
    if let Some(answer) = cached_answer(dir, memo, uid) {
        return answer;
    }
    let bytes = match src.fetch_thumb(chat_id, message_id).await {
        Ok(bytes) => bytes,
        // Negative result: remember it so audio/voice/thumbless documents
        // never re-fetch (spec §Design step 6).
        Err(ThumbFetchError::NoThumb) => {
            write_none_marker(dir, uid).map_err(|e| e.to_string())?;
            return Ok(None);
        }
        Err(e) => return Err(e.to_string()),
    };
    let Some(mime) = sniff_mime(&bytes) else {
        // Not a raster image (e.g. sticker vector path sizes): treat as
        // thumbless rather than render a broken image.
        write_none_marker(dir, uid).map_err(|e| e.to_string())?;
        return Ok(None);
    };
    store(dir, uid, mime, &bytes).map_err(|e| e.to_string())?;
    let url = data_url(mime, &bytes);
    memo.lock().unwrap().insert(uid.to_string(), url.clone());
    Ok(Some(url))
}

/// Flatten one grammers variant into the pick-relevant facts.
pub fn variant_of(size: &grammers_client::media::PhotoSize) -> ThumbVariant {
    use grammers_client::media::PhotoSize as PS;
    // Located = has an input location (network-downloadable). These are
    // exactly the Size/Progressive variants; the rest are inline payloads.
    let located = matches!(size, PS::Size(_) | PS::Progressive(_));
    let (width, height) = match size {
        PS::Size(s) => (s.width, s.height),
        PS::Cached(s) => (s.width, s.height),
        PS::Progressive(s) => (s.width, s.height),
        _ => (0, 0),
    };
    ThumbVariant {
        located,
        bytes: size.size(),
        width,
        height,
    }
}

/// Pick the variant to download (see [`pick_index`]) from grammers' list.
pub fn pick_thumb(
    thumbs: &[grammers_client::media::PhotoSize],
) -> Option<grammers_client::media::PhotoSize> {
    let variants: Vec<ThumbVariant> = thumbs.iter().map(variant_of).collect();
    let idx = pick_index(&variants)?;
    thumbs.get(idx).cloned()
}

#[async_trait::async_trait]
impl ThumbSource for crate::source::GrammersSource {
    async fn fetch_thumb(
        &self,
        chat_id: i64,
        message_id: i64,
    ) -> Result<Vec<u8>, ThumbFetchError> {
        use grammers_client::media::Media as M;

        // Map through source.rs's flood/transport parser (RPC 420 → FloodWait).
        fn to_thumb(e: grammers_client::sender::InvocationError) -> ThumbFetchError {
            match crate::source::map_invoke_err(e) {
                crate::source::SourceError::FloodWait(s) => ThumbFetchError::FloodWait(s),
                crate::source::SourceError::Transport(t) => ThumbFetchError::Transport(t),
            }
        }

        let peer = crate::resolver::resolve_or_learn(self.view.as_ref(), chat_id, |ambient| {
            let client = self.client.clone();
            async move {
                client
                    .resolve_peer(ambient)
                    .await
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            }
        })
        .await
        .map_err(ThumbFetchError::Transport)?;
        let messages = self
            .client
            .get_messages_by_id(peer, &[message_id as i32])
            .await
            .map_err(to_thumb)?;
        let Some(message) = messages.into_iter().next().flatten() else {
            return Err(ThumbFetchError::Gone); // deleted / not retrievable
        };
        let thumbs = match message.media() {
            Some(M::Photo(p)) => p.thumbs(),
            Some(M::Document(d)) => d.thumbs(),
            // No media at all (or a non-image media kind): a transient
            // failure, NOT a negative result — no `.none` marker, or a
            // catalog row that lost its media could poison the cache.
            _ => return Err(ThumbFetchError::NoMedia),
        };
        let Some(size) = pick_thumb(&thumbs) else {
            return Err(ThumbFetchError::NoThumb);
        };
        let mut iter = self.client.iter_download(&size);
        let mut bytes = Vec::new();
        loop {
            match iter.next().await {
                Ok(Some(chunk)) => bytes.extend(chunk),
                Ok(None) => return Ok(bytes),
                Err(e) => return Err(to_thumb(e)),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;

    // --- resolve_thumbnail (get_thumbnail command core) ---

    use std::sync::atomic::{AtomicUsize, Ordering};

    struct FakeSource {
        calls: AtomicUsize,
        result: Result<Vec<u8>, ThumbFetchError>,
    }

    #[async_trait::async_trait]
    impl ThumbSource for FakeSource {
        async fn fetch_thumb(
            &self,
            _chat_id: i64,
            _message_id: i64,
        ) -> Result<Vec<u8>, ThumbFetchError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            self.result.clone()
        }
    }

    fn fake_ok(bytes: &'static [u8]) -> FakeSource {
        FakeSource {
            calls: AtomicUsize::new(0),
            result: Ok(bytes.to_vec()),
        }
    }

    fn memo() -> Mutex<HashMap<String, String>> {
        Mutex::new(HashMap::new())
    }

    fn jpeg() -> &'static [u8] {
        &[0xff, 0xd8, 0xff, 0xe0, 0x01]
    }

    fn fetches(src: &FakeSource) -> usize {
        src.calls.load(Ordering::SeqCst)
    }

    #[test]
    fn disk_hit_returns_data_url_without_fetching() {
        let dir = tempfile::tempdir().unwrap();
        store(dir.path(), "u1", "image/jpeg", jpeg()).unwrap();
        let src = fake_ok(b"SHOULD NOT BE READ");
        let m = memo();
        let out = tauri::async_runtime::block_on(resolve_thumbnail(
            dir.path(),
            &m,
            &src,
            1,
            2,
            "u1",
        ))
        .unwrap();
        assert_eq!(out, Some(data_url("image/jpeg", jpeg())));
        assert_eq!(fetches(&src), 0);
    }

    #[test]
    fn none_marker_answers_without_fetching() {
        let dir = tempfile::tempdir().unwrap();
        write_none_marker(dir.path(), "u2").unwrap();
        let src = fake_ok(jpeg());
        let m = memo();
        let out = tauri::async_runtime::block_on(resolve_thumbnail(
            dir.path(),
            &m,
            &src,
            1,
            2,
            "u2",
        ))
        .unwrap();
        assert_eq!(out, None);
        assert_eq!(fetches(&src), 0);
    }

    #[test]
    fn memo_hit_answers_without_fetching() {
        let dir = tempfile::tempdir().unwrap();
        let src = fake_ok(jpeg());
        let m = memo();
        m.lock().unwrap()
            .insert("u3".into(), data_url("image/jpeg", jpeg()));
        let out = tauri::async_runtime::block_on(resolve_thumbnail(
            dir.path(),
            &m,
            &src,
            1,
            2,
            "u3",
        ))
        .unwrap();
        assert_eq!(out, Some(data_url("image/jpeg", jpeg())));
        assert_eq!(fetches(&src), 0);
    }

    #[test]
    fn fresh_fetch_stores_memoizes_and_returns() {
        let dir = tempfile::tempdir().unwrap();
        let src = fake_ok(jpeg());
        let m = memo();
        let out = tauri::async_runtime::block_on(resolve_thumbnail(
            dir.path(),
            &m,
            &src,
            7,
            9,
            "u4",
        ))
        .unwrap();
        assert_eq!(out, Some(data_url("image/jpeg", jpeg())));
        assert_eq!(fetches(&src), 1);
        // Disk + memo now answer without the source.
        assert!(find_cached(dir.path(), "u4").unwrap().is_some());
        assert!(m.lock().unwrap().contains_key("u4"));
    }

    #[test]
    fn unsniffable_bytes_write_a_none_marker() {
        let dir = tempfile::tempdir().unwrap();
        let src = fake_ok(b"M0 Z"); // sticker vector path, not a raster image
        let m = memo();
        let out = tauri::async_runtime::block_on(resolve_thumbnail(
            dir.path(),
            &m,
            &src,
            1,
            2,
            "u5",
        ))
        .unwrap();
        assert_eq!(out, None);
        assert!(has_none_marker(dir.path(), "u5"));
        assert!(!m.lock().unwrap().contains_key("u5"));
    }

    #[test]
    fn fetch_error_is_transient_no_marker_no_memo() {
        let dir = tempfile::tempdir().unwrap();
        let src = FakeSource {
            calls: AtomicUsize::new(0),
            result: Err(ThumbFetchError::Gone),
        };
        let m = memo();
        let out = tauri::async_runtime::block_on(resolve_thumbnail(
            dir.path(),
            &m,
            &src,
            1,
            2,
            "u6",
        ));
        assert!(out.is_err());
        assert!(!has_none_marker(dir.path(), "u6"));
        assert!(!m.lock().unwrap().contains_key("u6"));
    }

    #[test]
    fn no_thumb_error_writes_marker_and_answers_none() {
        let dir = tempfile::tempdir().unwrap();
        let src = FakeSource {
            calls: AtomicUsize::new(0),
            result: Err(ThumbFetchError::NoThumb),
        };
        let m = memo();
        let out = tauri::async_runtime::block_on(resolve_thumbnail(
            dir.path(),
            &m,
            &src,
            1,
            2,
            "u7",
        ))
        .unwrap();
        assert_eq!(out, None);
        assert!(has_none_marker(dir.path(), "u7"));
        assert!(!m.lock().unwrap().contains_key("u7"));
    }

    // --- uid_is_safe (path traversal guard; uids build cache paths) ---

    #[test]
    fn uid_safe_accepts_telegram_style_ids() {
        assert!(uid_is_safe("AgACAb8Gxx-_123"));
        assert!(uid_is_safe("mock-uniq-1"));
    }

    #[test]
    fn uid_safe_rejects_path_metacharacters_and_empty() {
        assert!(!uid_is_safe(""));
        assert!(!uid_is_safe("."));
        assert!(!uid_is_safe(".."));
        assert!(!uid_is_safe("../evil"));
        assert!(!uid_is_safe("a/b"));
        assert!(!uid_is_safe("a\\b"));
        assert!(!uid_is_safe("a\0b"));
    }

    // --- link-row thumbnail fetch (Review Focus 3: no cache poisoning) ---

    #[test]
    fn classify_http_permanent_vs_transient() {
        // Permanent negatives may write the .none marker.
        assert_eq!(classify_http_status(404), ThumbHttpDisposition::Permanent);
        assert_eq!(classify_http_status(403), ThumbHttpDisposition::Permanent);
        assert_eq!(classify_http_status(410), ThumbHttpDisposition::Permanent);
        // Transient failures must write neither marker nor memo.
        assert_eq!(classify_http_status(500), ThumbHttpDisposition::Transient);
        assert_eq!(classify_http_status(429), ThumbHttpDisposition::Transient);
        assert_eq!(classify_http_status(503), ThumbHttpDisposition::Transient);
    }

    #[test]
    fn yt_thumb_url_built_from_id() {
        assert_eq!(
            crate::links::yt_thumb_url("dQw4w9WgXcQ"),
            "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"
        );
    }

    fn variant(located: bool, bytes: usize, width: i32, height: i32) -> ThumbVariant {
        ThumbVariant {
            located,
            bytes,
            width,
            height,
        }
    }

    // --- sniff_mime ---

    #[test]
    fn sniff_jpeg_magic() {
        assert_eq!(sniff_mime(&[0xff, 0xd8, 0xff, 0xe0]), Some("image/jpeg"));
    }

    #[test]
    fn sniff_webp_magic() {
        let mut b = b"RIFF".to_vec();
        b.extend_from_slice(&[0, 0, 0, 0]);
        b.extend_from_slice(b"WEBP");
        assert_eq!(sniff_mime(&b), Some("image/webp"));
    }

    #[test]
    fn sniff_png_magic() {
        assert_eq!(
            sniff_mime(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]),
            Some("image/png")
        );
    }

    #[test]
    fn sniff_unknown_and_empty_are_none() {
        assert_eq!(sniff_mime(b"<svg>"), None);
        assert_eq!(sniff_mime(&[]), None);
    }

    // --- store / find_cached ---

    #[test]
    fn store_then_find_roundtrips_with_mime() {
        let dir = tempfile::tempdir().unwrap();
        store(dir.path(), "u1", "image/webp", b"abc").unwrap();
        assert_eq!(
            find_cached(dir.path(), "u1").unwrap(),
            Some(("image/webp", b"abc".to_vec()))
        );
    }

    #[test]
    fn find_cached_missing_dir_is_a_miss() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(find_cached(&dir.path().join("nope"), "u1").unwrap(), None);
    }

    // --- none markers ---

    #[test]
    fn none_marker_write_then_detect() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_none_marker(dir.path(), "u2"));
        write_none_marker(dir.path(), "u2").unwrap();
        assert!(has_none_marker(dir.path(), "u2"));
    }

    // --- pick_index ---

    #[test]
    fn prefers_smallest_located_in_preferred_dimension_range() {
        let v = [variant(true, 90_000, 320, 240), variant(true, 300_000, 800, 600)];
        assert_eq!(pick_index(&v), Some(0));
    }

    #[test]
    fn falls_back_to_smallest_located_when_none_in_range() {
        let v = [variant(true, 300_000, 1280, 960), variant(true, 500_000, 2560, 1920)];
        assert_eq!(pick_index(&v), Some(0));
    }

    #[test]
    fn falls_back_to_first_inline_when_nothing_located() {
        let v = [variant(false, 700, 0, 0), variant(false, 1200, 0, 0)];
        assert_eq!(pick_index(&v), Some(0));
    }

    #[test]
    fn empty_list_picks_none() {
        assert_eq!(pick_index(&[]), None);
    }

    #[test]
    fn all_empty_variants_pick_none() {
        let v = [variant(false, 0, 0, 0)];
        assert_eq!(pick_index(&v), None);
    }

    #[test]
    fn range_prefers_smallest_bytes_among_candidates() {
        let v = [variant(true, 50_000, 640, 480), variant(true, 40_000, 400, 300)];
        assert_eq!(pick_index(&v), Some(1));
    }

    // --- data_url ---

    #[test]
    fn data_url_embeds_mime_and_base64_body() {
        let url = data_url("image/jpeg", &[0xff, 0xd8, 0xff]);
        assert!(url.starts_with("data:image/jpeg;base64,"));
        let body = url.split(',').nth(1).unwrap();
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(body)
            .unwrap();
        assert_eq!(decoded, vec![0xff, 0xd8, 0xff]);
    }
}
