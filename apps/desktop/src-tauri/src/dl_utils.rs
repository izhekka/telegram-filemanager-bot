use std::path::{Path, PathBuf};

pub const CHUNK_SIZE: u32 = 524_288; // 512 KiB — grammers' max chunk size

/// Sanitize an untrusted Telegram file name (spec §4.1).
/// Order: replace separators/control chars with '_', strip leading dots,
/// trim; fall back to file_<unique_id> when empty; cap at 180 bytes on a char boundary.
pub fn sanitize_filename(raw: &str, unique_id: &str) -> String {
    let replaced: String = raw
        .chars()
        .map(|c| match c {
            '/' | '\\' | '\0' => '_',
            c if (c as u32) < 0x20 || (c as u32) == 0x7f => '_',
            c => c,
        })
        .collect();
    let trimmed = replaced.trim();
    let no_leading_dots = trimmed.trim_start_matches('.');
    let mut name = no_leading_dots.trim().to_string();
    if name.is_empty() || name == "." || name == ".." {
        name = format!("file_{unique_id}");
    }
    if name.len() > 180 {
        let mut end = 180;
        while !name.is_char_boundary(end) {
            end -= 1;
        }
        name.truncate(end);
    }
    name
}

/// Never overwrite: find name, name (1), name (2), … before the extension.
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) => (s.to_string(), format!(".{e}")),
        None => (name.to_string(), String::new()),
    };
    for n in 1.. {
        let candidate = dir.join(format!("{stem} ({n}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    unreachable!()
}

/// Emit a progress event when >=250ms elapsed OR >=1% of total arrived.
pub fn should_emit_progress(elapsed_ms: u64, delta_bytes: u64, total: u64) -> bool {
    elapsed_ms >= 250 || (total > 0 && delta_bytes * 100 >= total)
}

pub enum FloodAction {
    Pause(i64),
    Park,
}

/// <= 3600s: pause and auto-resume. > 3600s: park until the user resumes (spec §4.4).
pub fn flood_action(seconds: i64) -> FloodAction {
    if seconds <= 3600 {
        FloodAction::Pause(seconds)
    } else {
        FloodAction::Park
    }
}

/// How many whole chunks to skip when resuming from `received_bytes`.
pub fn skip_count(received_bytes: u64) -> u32 {
    (received_bytes / CHUNK_SIZE as u64) as u32
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn sanitize_strips_traversal() {
        assert_eq!(
            sanitize_filename("../../etc/passwd", "u1"),
            "_.._etc_passwd"
        );
        assert_eq!(sanitize_filename("..\\evil", "u1"), "_evil");
        assert_eq!(sanitize_filename(".", "u1"), "file_u1");
        assert_eq!(sanitize_filename("", "u1"), "file_u1");
        assert_eq!(sanitize_filename(".hidden", "u1"), "hidden");
        assert_eq!(sanitize_filename("video.mp4", "u1"), "video.mp4");
        assert!(!sanitize_filename("a\0b", "u1").contains('\0'));
    }

    #[test]
    fn sanitize_caps_300_char_names() {
        let long = "x".repeat(300);
        assert!(sanitize_filename(&long, "u1").len() <= 180);
    }

    #[test]
    fn unique_path_numbers_collisions() {
        let dir = TempDir::new().unwrap();
        let path = dir.path();
        std::fs::write(path.join("a.txt"), b"x").unwrap();
        assert_eq!(unique_path(path, "a.txt"), path.join("a (1).txt"));
        std::fs::write(path.join("a (1).txt"), b"x").unwrap();
        assert_eq!(unique_path(path, "a.txt"), path.join("a (2).txt"));
        assert_eq!(unique_path(path, "b.txt"), path.join("b.txt"));
    }

    #[test]
    fn progress_throttles() {
        assert!(!should_emit_progress(0, 0, 1_000_000));
        assert!(!should_emit_progress(249, 9_999, 1_000_000));
        assert!(should_emit_progress(250, 0, 1_000_000));
        assert!(should_emit_progress(0, 10_000, 1_000_000));
    }

    #[test]
    fn flood_boundaries() {
        assert!(matches!(flood_action(3600), FloodAction::Pause(3600)));
        assert!(matches!(flood_action(3601), FloodAction::Park));
        assert!(matches!(flood_action(0), FloodAction::Pause(0)));
    }

    #[test]
    fn skip_count_math() {
        assert_eq!(skip_count(0), 0);
        assert_eq!(skip_count(524_288), 1);
        assert_eq!(skip_count(1_500_000), 2);
    }
}
