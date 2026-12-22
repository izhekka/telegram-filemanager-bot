use std::fs;
use std::path::{Path, PathBuf};

use libsql::{params, Builder, Connection};

/// One configured server (settings store), including its bearer token —
/// everything about a server in one row. Never serialized to the webview.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerRow {
    pub id: String,
    pub api_base_url: String,
    pub bearer_key: String,
    pub chat_id: Option<i64>,
    pub chat_title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub enum HistoryKind {
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "failed")]
    Failed,
}

/// One row of the downloads panel's persisted history (done or failed).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct HistoryRow {
    pub kind: HistoryKind,
    pub file_unique_id: String,
    pub name: Option<String>,
    pub path: Option<String>,
    pub error: Option<String>,
    pub at: i64,
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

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
                 name           TEXT,
                 completed_at   INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS unavailable (
                 chat_id     INTEGER NOT NULL,
                 message_id  INTEGER NOT NULL,
                 detected_at INTEGER NOT NULL,
                 PRIMARY KEY (chat_id, message_id)
             );
             CREATE TABLE IF NOT EXISTS servers (
                 id           TEXT PRIMARY KEY,
                 api_base_url TEXT NOT NULL,
                 bearer_key   TEXT NOT NULL DEFAULT '',
                 chat_id      INTEGER,
                 chat_title   TEXT
             );
             CREATE TABLE IF NOT EXISTS config (
                 key   TEXT PRIMARY KEY,
                 value TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS failed (
                 file_unique_id TEXT PRIMARY KEY,
                 name           TEXT,
                 error          TEXT NOT NULL,
                 failed_at      INTEGER NOT NULL
             );",
        )
        .await?;
        // Pre-name dbs (older builds): add the column additively.
        let mut rows = conn
            .query("PRAGMA table_info(downloads)", ())
            .await?;
        let mut has_name = false;
        while let Some(row) = rows.next().await? {
            let col: String = row.get(1)?;
            if col == "name" {
                has_name = true;
            }
        }
        if !has_name {
            conn.execute("ALTER TABLE downloads ADD COLUMN name TEXT", ())
                .await?;
        }
        // Pre-token dbs: add the column additively.
        let mut rows = conn.query("PRAGMA table_info(servers)", ()).await?;
        let mut has_token = false;
        while let Some(row) = rows.next().await? {
            let col: String = row.get(1)?;
            if col == "bearer_key" {
                has_token = true;
            }
        }
        if !has_token {
            conn.execute(
                "ALTER TABLE servers ADD COLUMN bearer_key TEXT NOT NULL DEFAULT ''",
                (),
            )
            .await?;
        }
        // The db holds server tokens: owner-only (unix, best-effort).
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
        }
        Ok(StateDb { conn })
    }

    // --- servers (settings store; the bearer token lives in the row) ---

    pub async fn upsert_server(&self, s: ServerRow) -> Result<(), libsql::Error> {
        self.conn
            .execute(
                "INSERT OR REPLACE INTO servers (id, api_base_url, bearer_key, chat_id, chat_title)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![s.id, s.api_base_url, s.bearer_key, s.chat_id, s.chat_title],
            )
            .await?;
        Ok(())
    }

    pub async fn delete_server_row(&self, id: &str) -> Result<(), libsql::Error> {
        self.conn
            .execute("DELETE FROM servers WHERE id = ?1", params![id])
            .await?;
        Ok(())
    }

    pub async fn list_server_rows(&self) -> Result<Vec<ServerRow>, libsql::Error> {
        let mut rows = self
            .conn
            .query(
                "SELECT id, api_base_url, bearer_key, chat_id, chat_title FROM servers",
                (),
            )
            .await?;
        let mut out = Vec::new();
        while let Some(r) = rows.next().await? {
            out.push(ServerRow {
                id: r.get(0)?,
                api_base_url: r.get(1)?,
                bearer_key: r.get(2)?,
                chat_id: r.get(3)?,
                chat_title: r.get(4)?,
            });
        }
        Ok(out)
    }

    // --- config (small key/value settings, e.g. download_dir) ---

    pub async fn get_config(&self, key: &str) -> Result<Option<String>, libsql::Error> {
        let mut rows = self
            .conn
            .query("SELECT value FROM config WHERE key = ?1", params![key])
            .await?;
        match rows.next().await? {
            Some(r) => Ok(Some(r.get(0)?)),
            None => Ok(None),
        }
    }

    pub async fn set_config(&self, key: &str, value: &str) -> Result<(), libsql::Error> {
        self.conn
            .execute(
                "INSERT OR REPLACE INTO config (key, value) VALUES (?1, ?2)",
                params![key, value],
            )
            .await?;
        Ok(())
    }

    // --- download records ---

    pub async fn mark_downloaded(
        &self,
        file_unique_id: &str,
        chat_id: i64,
        message_id: i64,
        path: &str,
        name: &str,
    ) -> Result<(), libsql::Error> {
        self.conn
            .execute(
                "INSERT OR REPLACE INTO downloads
                     (file_unique_id, chat_id, message_id, path, name, completed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    file_unique_id,
                    chat_id,
                    message_id,
                    path,
                    name,
                    now_secs()
                ],
            )
            .await?;
        // A later success clears the stale failure (no duplicate pairs).
        self.conn
            .execute(
                "DELETE FROM failed WHERE file_unique_id = ?1",
                params![file_unique_id],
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

    /// A failed download (never user cancels, never `unavailable`).
    pub async fn mark_failed(
        &self,
        file_unique_id: &str,
        name: &str,
        error: &str,
    ) -> Result<(), libsql::Error> {
        self.conn
            .execute(
                "INSERT OR REPLACE INTO failed (file_unique_id, name, error, failed_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![file_unique_id, name, error, now_secs()],
            )
            .await?;
        Ok(())
    }

    /// Done + failed merged, newest first — the panel's persisted history.
    pub async fn list_history(&self) -> Result<Vec<HistoryRow>, libsql::Error> {
        let mut out: Vec<HistoryRow> = Vec::new();
        let mut rows = self.conn.query(
            "SELECT file_unique_id, name, path, completed_at FROM downloads",
            (),
        ).await?;
        while let Some(r) = rows.next().await? {
            out.push(HistoryRow {
                kind: HistoryKind::Done,
                file_unique_id: r.get(0)?,
                name: r.get(1)?,
                path: r.get(2)?,
                error: None,
                at: r.get(3)?,
            });
        }
        let mut rows = self.conn.query(
            "SELECT file_unique_id, name, error, failed_at FROM failed",
            (),
        ).await?;
        while let Some(r) = rows.next().await? {
            out.push(HistoryRow {
                kind: HistoryKind::Failed,
                file_unique_id: r.get(0)?,
                name: r.get(1)?,
                path: None,
                error: Some(r.get(2)?),
                at: r.get(3)?,
            });
        }
        out.sort_by(|a, b| b.at.cmp(&a.at));
        Ok(out)
    }

    /// "Remove from list": drop the row from both tables (the file on disk
    /// stays).
    pub async fn remove_history_row(&self, file_unique_id: &str) -> Result<(), libsql::Error> {
        self.conn
            .execute(
                "DELETE FROM downloads WHERE file_unique_id = ?1",
                params![file_unique_id],
            )
            .await?;
        self.conn
            .execute(
                "DELETE FROM failed WHERE file_unique_id = ?1",
                params![file_unique_id],
            )
            .await?;
        Ok(())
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
        db.mark_downloaded("u1", -100, 5, "/tmp/a.mp4", "a.mp4").await.unwrap();
        assert_eq!(
            db.is_downloaded("u1").await.unwrap().as_deref(),
            Some("/tmp/a.mp4")
        );
        assert!(db.is_downloaded("u2").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn download_replaces_on_same_unique_id() {
        let (_t, db) = db().await;
        db.mark_downloaded("u1", -100, 5, "/tmp/a.mp4", "a.mp4").await.unwrap();
        db.mark_downloaded("u1", -100, 5, "/tmp/b.mp4", "b.mp4").await.unwrap();
        assert_eq!(
            db.is_downloaded("u1").await.unwrap().as_deref(),
            Some("/tmp/b.mp4")
        );
    }

    #[tokio::test]
    async fn server_rows_roundtrip_update_and_delete() {
        let (_t, db) = db().await;
        db.upsert_server(ServerRow {
            id: "srv-1".into(),
            api_base_url: "https://a.example.com".into(),
            bearer_key: "tok-a".into(),
            chat_id: Some(-100),
            chat_title: Some("Archive".into()),
        })
        .await
        .unwrap();
        let rows = db.list_server_rows().await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].api_base_url, "https://a.example.com");
        // Same id = replace (a connect edit), not a duplicate.
        db.upsert_server(ServerRow {
            id: "srv-1".into(),
            api_base_url: "https://b.example.com".into(),
            bearer_key: "tok-b".into(),
            chat_id: None,
            chat_title: None,
        })
        .await
        .unwrap();
        let rows = db.list_server_rows().await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].api_base_url, "https://b.example.com");
        assert_eq!(rows[0].chat_id, None);
        db.delete_server_row("srv-1").await.unwrap();
        assert!(db.list_server_rows().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn server_rows_carry_the_token() {
        let (_t, db) = db().await;
        db.upsert_server(ServerRow {
            id: "srv-1".into(),
            api_base_url: "https://x.example.com".into(),
            bearer_key: "tok-1".into(),
            chat_id: None,
            chat_title: None,
        })
        .await
        .unwrap();
        assert_eq!(db.list_server_rows().await.unwrap()[0].bearer_key, "tok-1");
        // Replace: the new token wins.
        db.upsert_server(ServerRow {
            id: "srv-1".into(),
            api_base_url: "https://x.example.com".into(),
            bearer_key: "tok-2".into(),
            chat_id: None,
            chat_title: None,
        })
        .await
        .unwrap();
        assert_eq!(db.list_server_rows().await.unwrap()[0].bearer_key, "tok-2");
    }

    #[test]
    #[cfg(unix)]
    fn state_sqlite_is_0600_on_unix() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("state.sqlite");
        tauri::async_runtime::block_on(StateDb::open(&path)).unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "the db holds tokens: owner-only");
    }

    #[tokio::test]
    async fn config_roundtrips() {
        let (_t, db) = db().await;
        assert_eq!(db.get_config("download_dir").await.unwrap(), None);
        db.set_config("download_dir", "/x/dl").await.unwrap();
        assert_eq!(
            db.get_config("download_dir").await.unwrap().as_deref(),
            Some("/x/dl")
        );
        db.set_config("download_dir", "/y/dl").await.unwrap();
        assert_eq!(
            db.get_config("download_dir").await.unwrap().as_deref(),
            Some("/y/dl")
        );
    }

    #[tokio::test]
    async fn download_persists_name_and_clears_failed() {
        let (_t, db) = db().await;
        db.mark_failed("u1", "clip.mp4", "disk full").await.unwrap();
        db.mark_downloaded("u1", -100, 5, "/x/clip.mp4", "clip.mp4")
            .await
            .unwrap();
        let hist = db.list_history().await.unwrap();
        assert_eq!(hist.len(), 1, "the failed row is cleared by the success");
        assert_eq!(hist[0].kind, HistoryKind::Done);
        assert_eq!(hist[0].file_unique_id, "u1");
        assert_eq!(hist[0].name.as_deref(), Some("clip.mp4"));
        assert_eq!(hist[0].path.as_deref(), Some("/x/clip.mp4"));
        assert_eq!(hist[0].error, None);
    }

    #[tokio::test]
    async fn history_merges_done_and_failed_newest_first() {
        let (_t, db) = db().await;
        // Older row first (timestamps are write-time; the sleep orders them).
        db.mark_failed("u-fail", "old.mp4", "engine gone").await.unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
        db.mark_downloaded("u-done", -100, 6, "/x/new.mp4", "new.mp4")
            .await
            .unwrap();
        let hist = db.list_history().await.unwrap();
        assert_eq!(hist.len(), 2);
        assert_eq!(hist[0].kind, HistoryKind::Done);
        assert_eq!(hist[0].file_unique_id, "u-done");
        assert_eq!(hist[1].kind, HistoryKind::Failed);
        assert_eq!(hist[1].error.as_deref(), Some("engine gone"));
        // Removing the failed row leaves only the done one.
        db.remove_history_row("u-fail").await.unwrap();
        let hist = db.list_history().await.unwrap();
        assert_eq!(hist.len(), 1);
        assert_eq!(hist[0].file_unique_id, "u-done");
    }

    #[tokio::test]
    async fn old_downloads_schema_gains_name_column() {
        // A pre-name db (this branch's earlier builds): open() must add the
        // column without losing the row.
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("state.sqlite");
        {
            let db = libsql::Builder::new_local(&path).build().await.unwrap();
            let conn = db.connect().unwrap();
            conn.execute_batch(
                "CREATE TABLE downloads (
                     file_unique_id TEXT PRIMARY KEY,
                     chat_id        INTEGER NOT NULL,
                     message_id     INTEGER NOT NULL,
                     path           TEXT NOT NULL,
                     completed_at   INTEGER NOT NULL
                 );
                 INSERT INTO downloads VALUES ('old-uid', -100, 5, '/x/old.mp4', 1000);",
            )
            .await
            .unwrap();
        }
        let db = StateDb::open(&path).await.unwrap();
        let hist = db.list_history().await.unwrap();
        assert_eq!(hist.len(), 1);
        assert_eq!(hist[0].file_unique_id, "old-uid");
        assert_eq!(hist[0].name, None, "pre-name rows keep NULL name");
        // And the db stays writable through the new column.
        db.mark_downloaded("old-uid", -100, 5, "/x/old.mp4", "old.mp4")
            .await
            .unwrap();
        assert_eq!(hist.len(), 1);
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
