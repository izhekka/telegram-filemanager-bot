use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct Settings {
    pub api_base_url: String,
    pub bearer_key: String,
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

impl Settings {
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

pub fn settings_path(app_data: &Path) -> PathBuf {
    app_data.join("settings.json")
}

pub fn load_settings(app_data: &Path) -> Result<Option<Settings>, SettingsError> {
    let path = settings_path(app_data);
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path)?;
    let s: Settings = serde_json::from_str(&raw)?;
    Ok(Some(s))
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

    #[test]
    fn validate_rejects_garbage_url_and_empty_key() {
        let s = Settings {
            api_base_url: "not a url".into(),
            bearer_key: "".into(),
        };
        assert!(matches!(
            s.validate(),
            Err(SettingsError::InvalidUrl | SettingsError::InvalidKey)
        ));
    }

    #[test]
    fn validate_accepts_https_base_url() {
        let s = Settings {
            api_base_url: "https://tg.example.com".into(),
            bearer_key: "k".into(),
        };
        assert!(s.validate().is_ok());
    }

    #[test]
    fn load_returns_none_when_file_missing() {
        let (_t, dir) = app_data();
        assert!(load_settings(&dir).unwrap().is_none());
    }

    #[test]
    fn save_then_load_roundtrips() {
        let (_t, dir) = app_data();
        let s = Settings {
            api_base_url: "https://tg.example.com".into(),
            bearer_key: "key123".into(),
        };
        save_settings(&dir, &s).unwrap();
        let loaded = load_settings(&dir).unwrap().unwrap();
        assert_eq!(loaded.api_base_url, "https://tg.example.com");
        assert_eq!(loaded.bearer_key, "key123");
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
}
