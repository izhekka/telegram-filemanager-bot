//! Expose downloaded files to the OS: reveal the file's parent folder with the
//! item selected, or open the file with its default app. Thin layer over
//! `tauri-plugin-opener` so commands stay testable without a Tauri session.

use std::path::Path;

/// Reveal the file in its parent folder (Finder / Explorer).
pub fn reveal(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.is_file() {
        return Err(format!("cannot reveal, no such file: {path}"));
    }
    tauri_plugin_opener::reveal_item_in_dir(p).map_err(|e| format!("reveal {path}: {e}"))
}

/// Open the file with its default application.
pub fn open(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.is_file() {
        return Err(format!("cannot open, no such file: {path}"));
    }
    tauri_plugin_opener::open_path(p, None::<&str>)
        .map_err(|e| format!("open {path}: {e}"))
}

/// Open a URL in the system browser. Trust boundary: only http/https may
/// reach the OS opener (link rows come from the server's catalog).
pub fn open_url(url: &str) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("unsupported url scheme: only http and https are allowed".into());
    }
    tauri_plugin_opener::open_url(url, None::<&str>)
        .map_err(|e| format!("open {url}: {e}"))
}

/// Whether the file exists on disk (drives the missing-file row state).
pub fn exists(path: &str) -> bool {
    Path::new(path).is_file()
}

#[cfg(test)]
mod tests {
    use tempfile::TempDir;

    use super::*;

    #[test]
    #[ignore = "delegates to the OS opener: opens real Finder/Explorer windows; run by hand"]
    fn reveal_existing_file_is_ok() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("downloads");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("clip.mp4");
        std::fs::write(&file, b"x").unwrap();
        assert!(reveal(&file.to_string_lossy()).is_ok());
    }

    #[test]
    #[ignore = "delegates to the OS opener: opens the file with its real default app; run by hand"]
    fn open_existing_file_is_ok() {
        let tmp = TempDir::new().unwrap();
        let file = tmp.path().join("clip.mp4");
        std::fs::write(&file, b"x").unwrap();
        assert!(open(&file.to_string_lossy()).is_ok());
    }

    #[test]
    fn reveal_missing_file_is_err_naming_the_path() {
        let tmp = TempDir::new().unwrap();
        let missing = tmp.path().join("downloads/clip.mp4");
        let err = reveal(&missing.to_string_lossy()).unwrap_err();
        assert!(err.contains("clip.mp4"));
    }

    #[test]
    fn open_missing_file_is_err_naming_the_path() {
        let tmp = TempDir::new().unwrap();
        let missing = tmp.path().join("clip.mp4");
        let err = open(&missing.to_string_lossy()).unwrap_err();
        assert!(err.contains("clip.mp4"));
    }

    #[test]
    fn exists_true_for_a_real_file_and_false_for_missing() {
        let tmp = TempDir::new().unwrap();
        let file = tmp.path().join("clip.mp4");
        std::fs::write(&file, b"x").unwrap();
        assert!(exists(&file.to_string_lossy()));
        assert!(!exists(&tmp.path().join("gone.mp4").to_string_lossy()));
    }

    #[test]
    fn open_url_rejects_non_http_schemes() {
        for url in ["file:///etc/passwd", "javascript:alert(1)", "ftp://x", "not a url"] {
            let err = open_url(url).unwrap_err();
            assert!(
                err.contains("unsupported url scheme"),
                "{url}: {err}"
            );
        }
    }

    #[test]
    #[ignore = "delegates to the OS opener: opens a real browser window; run by hand"]
    fn open_url_http_reaches_the_browser() {
        assert!(open_url("https://example.com").is_ok());
    }
}
