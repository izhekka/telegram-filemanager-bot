//! Link-row helpers (spec 2026-12-11-links-and-settings): YouTube video-id
//! extraction from a URL. Pure — the open/download actions branch on this.

use url::Url;

/// The YouTube video id inside `url`, if `url` is a YouTube watch/shorts/
/// youtu.be link. Hosts `youtube.com` (+ `www.`/`m.`/`music.`), `youtu.be`.
pub fn youtube_id(url: &str) -> Option<String> {
    let parsed = Url::parse(url).ok()?;
    let host = parsed.host_str()?.trim_start_matches("www.");
    let host = host.strip_prefix("m.").unwrap_or(host);
    let is_yt = host == "youtube.com" || host == "youtu.be" || host == "music.youtube.com";
    if !is_yt {
        return None;
    }
    let path = parsed.path();
    let after_seg = |seg: &str| -> Option<&str> {
        path.strip_prefix(seg)
            .and_then(|rest| rest.split('/').find(|s| !s.is_empty()))
    };
    let id: String = if host == "youtu.be" {
        parsed.path().split('/').find(|s| !s.is_empty())?.into()
    } else if path.starts_with("/shorts/") {
        after_seg("/shorts/")?.into()
    } else {
        // watch?v=<id> is the remaining canonical form.
        parsed
            .query_pairs()
            .find(|(k, _)| k == "v")
            .map(|(_, v)| v.to_string())?
    };
    let valid = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    valid.then_some(id)
}

/// The static thumbnail URL for a video id (no API, no auth).
pub fn yt_thumb_url(id: &str) -> String {
    format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn youtube_ids_from_watch_shorts_and_youtu_be() {
        for url in [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtube.com/watch?v=dQw4w9WgXcQ&t=30s",
            "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ",
            "https://www.youtube.com/shorts/dQw4w9WgXcQ",
        ] {
            assert_eq!(youtube_id(url), Some("dQw4w9WgXcQ".into()), "{url}");
        }
    }

    #[test]
    fn non_youtube_or_malformed_urls_have_no_id() {
        for url in [
            "https://example.com/watch?v=x",
            "https://youtu.be.fake/watch?v=zz",
            "not a url",
            "https://youtube.com/",
            "https://youtu.be/",
            "",
        ] {
            assert_eq!(youtube_id(url), None, "{url}");
        }
    }
}
