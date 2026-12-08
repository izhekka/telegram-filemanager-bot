use std::path::{Path, PathBuf};

use rusqlite::Connection;

pub struct StateDb {
    conn: Connection,
}

pub fn db_path(app_data: &Path) -> PathBuf {
    app_data.join("state.sqlite")
}

impl StateDb {
    pub fn open(path: &Path) -> Result<StateDb, rusqlite::Error> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                rusqlite::Error::SqliteFailure(
                    rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CANTOPEN),
                    Some(e.to_string()),
                )
            })?;
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS downloads (
                 file_unique_id TEXT PRIMARY KEY,
                 chat_id        INTEGER NOT NULL,
                 message_id     INTEGER NOT NULL,
                 path           TEXT NOT NULL,
                 completed_at   INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS unavailable (
                 chat_id     INTEGER NOT NULL,
                 message_id  INTEGER NOT NULL,
                 detected_at INTEGER NOT NULL,
                 PRIMARY KEY (chat_id, message_id)
             );",
        )?;
        Ok(StateDb { conn })
    }

    pub fn mark_downloaded(
        &self,
        file_unique_id: &str,
        chat_id: i64,
        message_id: i64,
        path: &str,
    ) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "INSERT OR REPLACE INTO downloads
                 (file_unique_id, chat_id, message_id, path, completed_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            rusqlite::params![
                file_unique_id,
                chat_id,
                message_id,
                path,
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0)
            ],
        )?;
        Ok(())
    }

    pub fn is_downloaded(&self, file_unique_id: &str) -> Result<Option<String>, rusqlite::Error> {
        let mut stmt = self
            .conn
            .prepare("SELECT path FROM downloads WHERE file_unique_id = ?1")?;
        let mut rows = stmt.query(rusqlite::params![file_unique_id])?;
        match rows.next()? {
            Some(row) => Ok(Some(row.get(0)?)),
            None => Ok(None),
        }
    }

    pub fn mark_unavailable(&self, chat_id: i64, message_id: i64) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "INSERT OR IGNORE INTO unavailable (chat_id, message_id, detected_at)
             VALUES (?1, ?2, ?3)",
            rusqlite::params![
                chat_id,
                message_id,
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0)
            ],
        )?;
        Ok(())
    }

    pub fn is_unavailable(&self, chat_id: i64, message_id: i64) -> Result<bool, rusqlite::Error> {
        let mut stmt = self
            .conn
            .prepare("SELECT 1 FROM unavailable WHERE chat_id = ?1 AND message_id = ?2")?;
        let mut rows = stmt.query(rusqlite::params![chat_id, message_id])?;
        Ok(rows.next()?.is_some())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn db() -> (TempDir, StateDb) {
        let dir = TempDir::new().unwrap();
        let db = StateDb::open(&dir.path().join("state.sqlite")).unwrap();
        (dir, db)
    }

    #[test]
    fn download_mark_and_query_roundtrip() {
        let (_t, db) = db();
        assert!(db.is_downloaded("u1").unwrap().is_none());
        db.mark_downloaded("u1", -100, 5, "/tmp/a.mp4").unwrap();
        assert_eq!(
            db.is_downloaded("u1").unwrap().as_deref(),
            Some("/tmp/a.mp4")
        );
        assert!(db.is_downloaded("u2").unwrap().is_none());
    }

    #[test]
    fn download_replaces_on_same_unique_id() {
        let (_t, db) = db();
        db.mark_downloaded("u1", -100, 5, "/tmp/a.mp4").unwrap();
        db.mark_downloaded("u1", -100, 5, "/tmp/b.mp4").unwrap();
        assert_eq!(
            db.is_downloaded("u1").unwrap().as_deref(),
            Some("/tmp/b.mp4")
        );
    }

    #[test]
    fn unavailable_roundtrip_and_persistence() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("state.sqlite");
        {
            let db = StateDb::open(&path).unwrap();
            db.mark_unavailable(-100, 7).unwrap();
            assert!(db.is_unavailable(-100, 7).unwrap());
        }
        let reopened = StateDb::open(&path).unwrap();
        assert!(reopened.is_unavailable(-100, 7).unwrap());
    }

    #[test]
    fn unavailable_is_keyed_by_chat_and_message() {
        let (_t, db) = db();
        db.mark_unavailable(-100, 7).unwrap();
        assert!(!db.is_unavailable(-200, 7).unwrap());
        assert!(!db.is_unavailable(-100, 8).unwrap());
    }
}
