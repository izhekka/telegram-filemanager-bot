//! Managed yt-dlp binary (spec 2026-12-11-links-and-settings): the app
//! fetches a pinned release into app-data on first use and verifies it
//! against a hardcoded SHA256 — no user setup, no unverified execution.

use std::path::{Path, PathBuf};

/// Pinned yt-dlp release (https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.06).
/// Upgrade = bump these three constants + the two hashes (download the
/// release assets and `shasum -a 256` them).
pub const YTDLP_VERSION: &str = "2026.12.06";

#[cfg(windows)]
pub const ASSET_NAME: &str = "yt-dlp.exe";
#[cfg(windows)]
pub const ASSET_SHA256: &str = "ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5";
#[cfg(not(windows))]
pub const ASSET_NAME: &str = "yt-dlp_macos";
#[cfg(not(windows))]
pub const ASSET_SHA256: &str = "4cc85940e10e5d7f8705d1461dba87fda6d9f703fc3ea3de978349c4492c1417";

/// Where the managed binary lives: `<app_data>/bin/yt-dlp[.exe]`.
pub fn bin_path(app_data: &Path) -> PathBuf {
    let name = if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" };
    app_data.join("bin").join(name)
}

/// SHA256 of the file at `path` equals `expected_hex` (lowercase hex)?
pub fn verify_sha256(path: &Path, expected_hex: &str) -> bool {
    use sha2::{Digest, Sha256};
    let Ok(bytes) = std::fs::read(path) else {
        return false;
    };
    let hex: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    hex == expected_hex
}

/// The pinned release asset URL.
fn asset_url() -> String {
    format!("https://github.com/yt-dlp/yt-dlp/releases/download/{YTDLP_VERSION}/{ASSET_NAME}")
}

/// The managed binary, downloading + verifying it if missing or stale.
pub async fn ensure_binary(app_data: &Path) -> Result<PathBuf, String> {
    let target = bin_path(app_data);
    if target.is_file() && verify_sha256(&target, ASSET_SHA256) {
        return Ok(target);
    }
    let bytes = reqwest::get(asset_url())
        .await
        .map_err(|e| format!("yt-dlp download: {e}"))?
        .error_for_status()
        .map_err(|e| format!("yt-dlp download: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("yt-dlp download: {e}"))?
        .to_vec();
    let hex: String = {
        use sha2::{Digest, Sha256};
        Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect()
    };
    if hex != ASSET_SHA256 {
        return Err(format!(
            "yt-dlp download failed hash check (got {hex}, want {ASSET_SHA256})"
        ));
    }
    std::fs::create_dir_all(target.parent().expect("bin parent"))
        .map_err(|e| format!("yt-dlp dir: {e}"))?;
    let tmp = target.with_extension("part");
    std::fs::write(&tmp, &bytes).map_err(|e| format!("yt-dlp write: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("yt-dlp chmod: {e}"))?;
    }
    std::fs::rename(&tmp, &target).map_err(|e| format!("yt-dlp rename: {e}"))?;
    Ok(target)
}

/// argv (after the program path) for one video download: no playlists, no
/// post-processing (no ffmpeg → best pre-merged format), newline progress,
/// final path printed at the end.
pub fn download_args(url: &str, dir: &Path) -> Vec<String> {
    vec![
        "--newline".into(),
        "--no-playlist".into(),
        "--no-simulate".into(),
        "-P".into(),
        dir.to_string_lossy().into_owned(),
        "--print".into(),
        "after_move:filepath".into(),
        url.into(),
    ]
}

/// Progress from a `--newline` stdout line: `(percent, total_bytes?)`.
/// `None` for unrelated lines.
pub fn parse_progress(line: &str) -> Option<(f64, Option<u64>)> {
    if !line.starts_with("[download]") {
        return None;
    }
    let mut pct: Option<f64> = None;
    let mut total: Option<u64> = None;
    for token in line.split_whitespace() {
        if let Some(raw) = token.strip_suffix('%') {
            if let Ok(v) = raw.trim_start_matches('~').parse::<f64>() {
                pct = Some(v);
            }
        } else if let Some(rest) = token.strip_prefix("of") {
            total = total.or_else(|| parse_size(rest));
        } else if token.contains("iB") {
            // Bare size token ("~10.50MiB"); rates end in "/s" and fail
            // parse_size's iB-suffix check.
            total = total.or_else(|| parse_size(token));
        }
    }
    let pct = pct?;
    Some((pct, total))
}

/// `10.50MiB` → bytes (yt-dlp sizes are binary units), `None` otherwise.
fn parse_size(token: &str) -> Option<u64> {
    let token = token.trim_start_matches('~');
    let idx = token.find(|c: char| c.is_ascii_alphabetic())?;
    if !token.contains("iB") {
        return None;
    }
    let (num, unit) = token.split_at(idx);
    let v: f64 = num.parse().ok()?;
    let mult = match unit.trim_end_matches("iB") {
        "K" => 1024.0,
        "M" => 1048576.0,
        "G" => 1073741824.0,
        "T" => 1099511627776.0,
        _ => return None,
    };
    Some((v * mult) as u64)
}

/// Terminal state of one yt-dlp run → the event to emit:
/// `Ok(path)` = done; `Err("cancelled")` = killed; `Err(msg)` = failed.
/// A nonzero exit is a failure even when a `[download] Destination:` line
/// was seen (the destination is printed before the download happens).
pub fn download_outcome(
    exit_ok: bool,
    path: Option<String>,
    cancelled: bool,
) -> Result<String, String> {
    if cancelled {
        return Err("cancelled".into());
    }
    if !exit_ok {
        return Err("yt-dlp exited with a failure".into());
    }
    path.ok_or_else(|| "yt-dlp finished without a file path".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verify_sha256_mismatch_fails() {
        let tmp = tempfile::tempdir().unwrap();
        let f = tmp.path().join("bin");
        std::fs::write(&f, b"hello").unwrap();
        assert!(!verify_sha256(&f, &"a".repeat(64)));
    }

    #[test]
    fn verify_sha256_match_passes() {
        let tmp = tempfile::tempdir().unwrap();
        let f = tmp.path().join("bin");
        std::fs::write(&f, b"hello").unwrap();
        // sha256("hello") = 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824
        assert!(verify_sha256(
            &f,
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        ));
    }

    #[test]
    fn bin_path_uses_platform_suffix() {
        let tmp = tempfile::tempdir().unwrap();
        let p = bin_path(tmp.path());
        assert_eq!(p.parent(), Some(tmp.path().join("bin").as_path()));
        assert_eq!(p.file_name().unwrap().to_string_lossy(), if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" });
    }

    #[test]
    fn download_args_build_the_pinned_command() {
        let args = download_args("https://youtu.be/abc", Path::new("/tmp/dl"));
        assert_eq!(
            args,
            vec![
                "--newline".to_string(),
                "--no-playlist".to_string(),
                "--no-simulate".to_string(),
                "-P".to_string(),
                "/tmp/dl".to_string(),
                "--print".to_string(),
                "after_move:filepath".to_string(),
                "https://youtu.be/abc".to_string(),
            ]
        );
    }

    #[test]
    fn download_outcome_table() {
        // Cancelled wins over everything.
        assert_eq!(
            download_outcome(false, Some("/a.mp4".into()), true),
            Err("cancelled".into())
        );
        // Nonzero exit is a failure even with a destination line.
        assert!(download_outcome(false, Some("/a.mp4".into()), false)
            .unwrap_err()
            .contains("failure"));
        // Success with a path is done.
        assert_eq!(
            download_outcome(true, Some("/a.mp4".into()), false),
            Ok("/a.mp4".into())
        );
        // Success with no path printed is a failure, not a phantom done.
        assert!(download_outcome(true, None, false)
            .unwrap_err()
            .contains("without a file path"));
    }

    #[test]
    fn parse_progress_reads_percent_and_total() {
        let (pct, total) =
            parse_progress("[download]  42.3% of ~10.50MiB at 1.20MiB/s ETA 00:05").unwrap();
        assert!((pct - 42.3).abs() < 1e-9);
        assert_eq!(total, Some((10.50 * 1048576.0) as u64));
        let (pct, total) = parse_progress("[download] 100% of 1.00MiB").unwrap();
        assert!((pct - 100.0).abs() < 1e-9);
        assert_eq!(total, Some(1_048_576));
        assert_eq!(parse_progress("[download] Destination: /tmp/x.mp4"), None);
        assert_eq!(parse_progress("generic line"), None);
    }
}
