use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// One connected chat on a Media Archiver server. The token never leaves Rust.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerEntry {
    pub id: String,
    pub api_base_url: String,
    /// Holds the chat access token (field name kept for settings.json compatibility).
    pub bearer_key: String,
    #[serde(default)]
    pub chat_id: Option<i64>,
    #[serde(default)]
    pub chat_title: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Settings {
    pub servers: Vec<ServerEntry>,
}

#[derive(Debug, thiserror::Error)]
pub enum SettingsError {
    #[error("api_base_url must be an http(s) URL")]
    InvalidUrl,
    #[error("bearer_key must not be empty")]
    InvalidKey,
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Serde(#[from] serde_json::Error),
}

impl ServerEntry {
    pub fn validate(&self) -> Result<(), SettingsError> {
        let base = self.api_base_url.trim();
        let scheme_ok = base.starts_with("http://") || base.starts_with("https://");
        let has_rest = base
            .trim_start_matches("http://")
            .trim_start_matches("https://")
            .len()
            > 0;
        if !scheme_ok || !has_rest {
            return Err(SettingsError::InvalidUrl);
        }
        if self.bearer_key.trim().is_empty() {
            return Err(SettingsError::InvalidKey);
        }
        Ok(())
    }
}

impl Settings {
    pub fn validate(&self) -> Result<(), SettingsError> {
        for s in &self.servers {
            s.validate()?;
        }
        Ok(())
    }
}

pub fn settings_path(app_data: &Path) -> PathBuf {
    app_data.join("settings.json")
}

pub fn load_settings(app_data: &Path) -> Result<Option<Settings>, SettingsError> {
    let path = settings_path(app_data);
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path)?;
    match serde_json::from_str::<Settings>(&raw) {
        Ok(s) => Ok(Some(s)),
        // Legacy single-server shape: wrap into one entry and persist the new
        // shape so the migration sticks across restarts.
        Err(_) => {
            let old: LegacySettings = serde_json::from_str(&raw)?;
            let s = Settings {
                servers: vec![ServerEntry {
                    id: uuid::Uuid::new_v4().to_string(),
                    api_base_url: old.api_base_url,
                    bearer_key: old.bearer_key,
                    chat_id: None,
                    chat_title: None,
                }],
            };
            save_settings(app_data, &s)?;
            Ok(Some(s))
        }
    }
}

/// Pre-multi-server settings.json shape (one `{api_base_url, bearer_key}` pair).
#[derive(Debug, Deserialize)]
struct LegacySettings {
    api_base_url: String,
    bearer_key: String,
}

pub fn save_settings(app_data: &Path, s: &Settings) -> Result<(), SettingsError> {
    s.validate()?;
    fs::create_dir_all(app_data)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(app_data, fs::Permissions::from_mode(0o700))?;
    }
    let path = settings_path(app_data);
    fs::write(&path, serde_json::to_string_pretty(s)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn app_data() -> (TempDir, PathBuf) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("appdata");
        (dir, path)
    }

    fn entry(url: &str, key: &str) -> ServerEntry {
        ServerEntry {
            id: uuid::Uuid::new_v4().to_string(),
            api_base_url: url.into(),
            bearer_key: key.into(),
            chat_id: None,
            chat_title: None,
        }
    }

    #[test]
    fn validate_rejects_garbage_url_and_empty_key() {
        let s = Settings {
            servers: vec![entry("not a url", "")],
        };
        assert!(matches!(
            s.validate(),
            Err(SettingsError::InvalidUrl | SettingsError::InvalidKey)
        ));
    }

    #[test]
    fn validate_accepts_https_base_url() {
        let s = Settings {
            servers: vec![entry("https://tg.example.com", "k")],
        };
        assert!(s.validate().is_ok());
    }

    #[test]
    fn validate_rejects_bad_entry_inside_list() {
        let s = Settings {
            servers: vec![entry("https://tg.example.com", "k"), entry("nope", "k2")],
        };
        assert!(matches!(s.validate(), Err(SettingsError::InvalidUrl)));
    }

    #[test]
    fn load_returns_none_when_file_missing() {
        let (_t, dir) = app_data();
        assert!(load_settings(&dir).unwrap().is_none());
    }

    #[test]
    fn legacy_file_is_wrapped_into_one_entry_and_rewritten() {
        let (_t, dir) = app_data();
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            settings_path(&dir),
            r#"{"api_base_url": "https://old.example.com", "bearer_key": "k1"}"#,
        )
        .unwrap();
        let loaded = load_settings(&dir).unwrap().unwrap();
        assert_eq!(loaded.servers.len(), 1);
        assert_eq!(loaded.servers[0].api_base_url, "https://old.example.com");
        assert_eq!(loaded.servers[0].bearer_key, "k1");
        assert!(!loaded.servers[0].id.is_empty());
        // The file was rewritten in the new shape (persistent migration).
        let raw = fs::read_to_string(settings_path(&dir)).unwrap();
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert!(v.get("servers").is_some());
        assert_eq!(v["servers"][0]["api_base_url"], "https://old.example.com");
    }

    #[test]
    fn save_then_load_roundtrips() {
        let (_t, dir) = app_data();
        let s = Settings {
            servers: vec![
                entry("https://tg.example.com", "key123"),
                entry("https://other.example.com", "key456"),
            ],
        };
        save_settings(&dir, &s).unwrap();
        let loaded = load_settings(&dir).unwrap().unwrap();
        assert_eq!(loaded.servers.len(), 2);
        assert_eq!(loaded.servers[0].api_base_url, "https://tg.example.com");
        assert_eq!(loaded.servers[0].bearer_key, "key123");
        assert_eq!(loaded.servers[1].bearer_key, "key456");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let meta = fs::metadata(settings_path(&dir)).unwrap();
            assert_eq!(meta.permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn corrupt_file_is_an_error_not_a_crash() {
        let (_t, dir) = app_data();
        fs::create_dir_all(&dir).unwrap();
        fs::write(settings_path(&dir), "{oops").unwrap();
        assert!(matches!(load_settings(&dir), Err(SettingsError::Serde(_))));
    }

    #[test]
    fn old_entries_without_chat_fields_still_load() {
        let (_t, dir) = app_data();
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            settings_path(&dir),
            r#"{"servers":[{"id":"a","api_base_url":"https://x.example.com","bearer_key":"k"}]}"#,
        )
        .unwrap();
        let s = load_settings(&dir).unwrap().unwrap();
        assert_eq!(s.servers[0].chat_id, None);
        assert_eq!(s.servers[0].chat_title, None);
    }
}
