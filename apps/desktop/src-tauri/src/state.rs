use std::path::{Path, PathBuf};

use libsql::{params, Builder, Connection};

pub struct StateDb {
    conn: Connection,
}

pub fn db_path(app_data: &Path) -> PathBuf {
    app_data.join("state.sqlite")
}

impl StateDb {
    pub async fn open(path: &Path) -> Result<StateDb, libsql::Error> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| libsql::Error::ConnectionFailed(format!("create state db dir: {e}")))?;
        }
        let db = Builder::new_local(path).build().await?;
        let conn = db.connect()?;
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
        )
        .await?;
        Ok(StateDb { conn })
    }

    pub async fn mark_downloaded(
        &self,
        file_unique_id: &str,
        chat_id: i64,
        message_id: i64,
        path: &str,
    ) -> Result<(), libsql::Error> {
        self.conn
            .execute(
                "INSERT OR REPLACE INTO downloads
                     (file_unique_id, chat_id, message_id, path, completed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    file_unique_id,
                    chat_id,
                    message_id,
                    path,
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_secs() as i64)
                        .unwrap_or(0)
                ],
            )
            .await?;
        Ok(())
    }

    pub async fn is_downloaded(&self, file_unique_id: &str) -> Result<Option<String>, libsql::Error> {
        let mut rows = self.conn.query(
            "SELECT path FROM downloads WHERE file_unique_id = ?1",
            params![file_unique_id],
        ).await?;
        match rows.next().await? {
            Some(row) => Ok(Some(row.get(0)?)),
            None => Ok(None),
        }
    }

    pub async fn mark_unavailable(&self, chat_id: i64, message_id: i64) -> Result<(), libsql::Error> {
        self.conn
            .execute(
                "INSERT OR IGNORE INTO unavailable (chat_id, message_id, detected_at)
                 VALUES (?1, ?2, ?3)",
                params![
                    chat_id,
                    message_id,
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_secs() as i64)
                        .unwrap_or(0)
                ],
            )
            .await?;
        Ok(())
    }

    pub async fn is_unavailable(&self, chat_id: i64, message_id: i64) -> Result<bool, libsql::Error> {
        let mut rows = self.conn.query(
            "SELECT 1 FROM unavailable WHERE chat_id = ?1 AND message_id = ?2",
            params![chat_id, message_id],
        ).await?;
        Ok(rows.next().await?.is_some())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    async fn db() -> (TempDir, StateDb) {
        let dir = TempDir::new().unwrap();
        let db = StateDb::open(&dir.path().join("state.sqlite")).await.unwrap();
        (dir, db)
    }

    #[tokio::test]
    async fn download_mark_and_query_roundtrip() {
        let (_t, db) = db().await;
        assert!(db.is_downloaded("u1").await.unwrap().is_none());
        db.mark_downloaded("u1", -100, 5, "/tmp/a.mp4").await.unwrap();
        assert_eq!(
            db.is_downloaded("u1").await.unwrap().as_deref(),
            Some("/tmp/a.mp4")
        );
        assert!(db.is_downloaded("u2").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn download_replaces_on_same_unique_id() {
        let (_t, db) = db().await;
        db.mark_downloaded("u1", -100, 5, "/tmp/a.mp4").await.unwrap();
        db.mark_downloaded("u1", -100, 5, "/tmp/b.mp4").await.unwrap();
        assert_eq!(
            db.is_downloaded("u1").await.unwrap().as_deref(),
            Some("/tmp/b.mp4")
        );
    }

    #[tokio::test]
    async fn unavailable_roundtrip_and_persistence() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("state.sqlite");
        {
            let db = StateDb::open(&path).await.unwrap();
            db.mark_unavailable(-100, 7).await.unwrap();
            assert!(db.is_unavailable(-100, 7).await.unwrap());
        }
        let reopened = StateDb::open(&path).await.unwrap();
        assert!(reopened.is_unavailable(-100, 7).await.unwrap());
    }

    #[tokio::test]
    async fn unavailable_is_keyed_by_chat_and_message() {
        let (_t, db) = db().await;
        db.mark_unavailable(-100, 7).await.unwrap();
        assert!(!db.is_unavailable(-200, 7).await.unwrap());
        assert!(!db.is_unavailable(-100, 8).await.unwrap());
    }

    #[test]
    fn no_second_bundled_sqlite_stack_in_the_graph() {
        // Two bundled sqlite3 amalgamations (libsql-ffi from grammers-session
        // + libsqlite3-sys) export identical sqlite3_* symbols and collide on
        // the MSVC linker — spec 2026-12-10 release-desktop-ci-fixes, Part 2.
        let lock =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.lock")).unwrap();
        assert!(!lock.contains("name = \"libsqlite3-sys\""));
    }

    #[test]
    fn single_libsql_ffi_amalgamation_in_the_graph() {
        // Two libsql-ffi versions (e.g. after a grammers bump needing libsql
        // 0.11) would ship two sqlite3 amalgamations — the same MSVC collision
        // the libsqlite3-sys guard pins, but invisible to that exact-match check.
        let lock =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.lock")).unwrap();
        assert_eq!(
            lock.matches("name = \"libsql-ffi\"").count(),
            1,
            "two libsql-ffi versions = two sqlite3 amalgamations = MSVC LNK2005"
        );
    }
}
