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
}
