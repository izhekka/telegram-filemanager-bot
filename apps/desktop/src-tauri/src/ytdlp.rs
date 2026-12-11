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

/// Pinned ffmpeg (eugeneware/ffmpeg-static b6.1.1, raw binaries). yt-dlp needs
/// it to merge YouTube's separate video + audio streams into one file.
/// Upgrade = bump the tag + the hash (`shasum -a 256` the release asset).
const FFMPEG_TAG: &str = "b6.1.1";
#[cfg(windows)]
const FFMPEG_ASSET: &str = "ffmpeg-win32-x64";
#[cfg(windows)]
const FFMPEG_SHA256: &str = "04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00";
#[cfg(all(not(windows), target_arch = "aarch64"))]
const FFMPEG_ASSET: &str = "ffmpeg-darwin-arm64";
#[cfg(all(not(windows), target_arch = "aarch64"))]
const FFMPEG_SHA256: &str = "a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584";
#[cfg(all(not(windows), not(target_arch = "aarch64")))]
const FFMPEG_ASSET: &str = "ffmpeg-darwin-x64";
#[cfg(all(not(windows), not(target_arch = "aarch64")))]
const FFMPEG_SHA256: &str = "ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894";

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

/// `<app_data>/bin/ffmpeg[.exe]`.
pub fn ffmpeg_path(app_data: &Path) -> PathBuf {
    let name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    app_data.join("bin").join(name)
}

/// The managed yt-dlp, downloading + verifying it if missing or stale.
pub async fn ensure_binary(app_data: &Path) -> Result<PathBuf, String> {
    let url = format!("https://github.com/yt-dlp/yt-dlp/releases/download/{YTDLP_VERSION}/{ASSET_NAME}");
    ensure_pinned("yt-dlp", bin_path(app_data), &url, ASSET_SHA256).await
}

/// The managed ffmpeg, downloading + verifying it if missing or stale.
pub async fn ensure_ffmpeg(app_data: &Path) -> Result<PathBuf, String> {
    let url = format!("https://github.com/eugeneware/ffmpeg-static/releases/download/{FFMPEG_TAG}/{FFMPEG_ASSET}");
    ensure_pinned("ffmpeg", ffmpeg_path(app_data), &url, FFMPEG_SHA256).await
}

/// Fetch `url` to `target` unless it is already there with the right hash.
async fn ensure_pinned(
    label: &str,
    target: PathBuf,
    url: &str,
    sha256: &str,
) -> Result<PathBuf, String> {
    if target.is_file() && verify_sha256(&target, sha256) {
        return Ok(target);
    }
    let bytes = reqwest::get(url)
        .await
        .map_err(|e| format!("{label} download: {e}"))?
        .error_for_status()
        .map_err(|e| format!("{label} download: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("{label} download: {e}"))?
        .to_vec();
    let hex: String = {
        use sha2::{Digest, Sha256};
        Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect()
    };
    if hex != sha256 {
        return Err(format!(
            "{label} download failed hash check (got {hex}, want {sha256})"
        ));
    }
    std::fs::create_dir_all(target.parent().expect("bin parent"))
        .map_err(|e| format!("{label} dir: {e}"))?;
    let tmp = target.with_extension("part");
    std::fs::write(&tmp, &bytes).map_err(|e| format!("{label} write: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("{label} chmod: {e}"))?;
    }
    std::fs::rename(&tmp, &target).map_err(|e| format!("{label} rename: {e}"))?;
    Ok(target)
}

const PROGRESS_TEMPLATE: &str = "download:[ytp] %(progress.downloaded_bytes|0)s %(progress.total_bytes|0)s %(progress.total_bytes_estimate|0)s";

/// argv (after the program path) for one video download: no playlists,
/// newline progress, final path printed at the end.
pub fn download_args(url: &str, dir: &Path, ffmpeg: &Path) -> Vec<String> {
    vec![
        "--newline".into(),
        "--no-playlist".into(),
        "--no-simulate".into(),
        "-P".into(),
        dir.to_string_lossy().into_owned(),
        "--print".into(),
        "after_move:filepath".into(),
        // Merge video + audio into one mp4 with the managed ffmpeg; prefer
        // h264/aac so the file plays everywhere.
        "--ffmpeg-location".into(),
        ffmpeg.to_string_lossy().into_owned(),
        "-S".into(),
        "vcodec:h264,res,acodec:m4a".into(),
        "--merge-output-format".into(),
        "mp4".into(),
        // File name = the video title (default adds " [id]").
        "-o".into(),
        "%(title)s.%(ext)s".into(),
        // --print implies quiet; --progress + a template bring back exact
        // numbers: downloaded, total, estimated total (0 when unknown).
        "--progress".into(),
        "--progress-template".into(),
        PROGRESS_TEMPLATE.into(),
        url.into(),
    ]
}

/// The last `ERROR:` line of yt-dlp's stderr, without the prefix.
pub fn last_error_line(stderr: &str) -> Option<String> {
    stderr
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix("ERROR:"))
        .map(|m| m.trim().to_string())
}

/// Progress from a `[ytp] <downloaded> <total> <estimate>` line:
/// `(downloaded, total)`, total 0 when yt-dlp knows neither size.
/// `None` for unrelated lines.
pub fn parse_progress(line: &str) -> Option<(u64, u64)> {
    let mut it = line.strip_prefix("[ytp]")?.split_whitespace();
    let num = |t: Option<&str>| t.and_then(|t| t.parse::<f64>().ok()).map(|v| v as u64);
    let downloaded = num(it.next())?;
    let total = num(it.next()).unwrap_or(0);
    let estimate = num(it.next()).unwrap_or(0);
    Some((downloaded, if total > 0 { total } else { estimate }))
}

/// Terminal state of one yt-dlp run → the event to emit:
/// `Ok(path)` = done; `Err("cancelled")` = killed; `Err(msg)` = failed.
/// A nonzero exit is a failure even when a `[download] Destination:` line
/// was seen (the destination is printed before the download happens).
pub fn download_outcome(
    exit_ok: bool,
    path: Option<String>,
    cancelled: bool,
    error: Option<String>,
) -> Result<String, String> {
    if cancelled {
        return Err("cancelled".into());
    }
    if !exit_ok {
        return Err(error.unwrap_or_else(|| "yt-dlp exited with a failure".into()));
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
    fn ffmpeg_path_is_next_to_ytdlp() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(ffmpeg_path(tmp.path()).parent(), bin_path(tmp.path()).parent());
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
        let args = download_args("https://youtu.be/abc", Path::new("/tmp/dl"), Path::new("/b/ffmpeg"));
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
                "--ffmpeg-location".to_string(),
                "/b/ffmpeg".to_string(),
                "-S".to_string(),
                "vcodec:h264,res,acodec:m4a".to_string(),
                "--merge-output-format".to_string(),
                "mp4".to_string(),
                "-o".to_string(),
                "%(title)s.%(ext)s".to_string(),
                "--progress".to_string(),
                "--progress-template".to_string(),
                PROGRESS_TEMPLATE.to_string(),
                "https://youtu.be/abc".to_string(),
            ]
        );
    }

    #[test]
    fn last_error_line_picks_the_last_error() {
        let err = "WARNING: x\nERROR: first\nERROR: [youtube] id: Sign in to confirm\n";
        assert_eq!(last_error_line(err).as_deref(), Some("[youtube] id: Sign in to confirm"));
        assert_eq!(last_error_line("WARNING: only"), None);
    }

    #[test]
    fn download_outcome_table() {
        // Cancelled wins over everything.
        assert_eq!(
            download_outcome(false, Some("/a.mp4".into()), true, None),
            Err("cancelled".into())
        );
        // Nonzero exit is a failure even with a destination line.
        assert!(download_outcome(false, Some("/a.mp4".into()), false, None)
            .unwrap_err()
            .contains("failure"));
        // The yt-dlp error text replaces the generic failure message.
        assert_eq!(
            download_outcome(false, None, false, Some("boom".into())),
            Err("boom".into())
        );
        // Success with a path is done.
        assert_eq!(
            download_outcome(true, Some("/a.mp4".into()), false, None),
            Ok("/a.mp4".into())
        );
        // Success with no path printed is a failure, not a phantom done.
        assert!(download_outcome(true, None, false, None)
            .unwrap_err()
            .contains("without a file path"));
    }

    #[test]
    fn parse_progress_reads_downloaded_and_total() {
        assert_eq!(parse_progress("[ytp] 512 2048 0"), Some((512, 2048)));
        // Falls back to the estimate when the exact total is unknown.
        assert_eq!(parse_progress("[ytp] 512 0 4096"), Some((512, 4096)));
        // Neither known → total 0 (the UI shows an indeterminate bar).
        assert_eq!(parse_progress("[ytp] 512 0 0"), Some((512, 0)));
        // yt-dlp may print floats for estimates.
        assert_eq!(parse_progress("[ytp] 512 0 4096.5"), Some((512, 4096)));
        assert_eq!(parse_progress("[download] Destination: /tmp/x.mp4"), None);
        assert_eq!(parse_progress("generic line"), None);
    }
}
