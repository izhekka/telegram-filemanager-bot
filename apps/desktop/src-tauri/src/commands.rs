use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::api::{ArchiveClient, ApiChatRow, ListParams};
use crate::downloader::{DownloadEvent, DownloadItem, EventSink, Queue};
use crate::session::{self, Engine, SessionViewAdapter};
use crate::settings::{self, ServerEntry, Settings};
use crate::source::GrammersSource;
use crate::state::StateDb;
use crate::types::MediaFileRow;

pub struct AppState {
    pub settings: Mutex<Vec<ServerEntry>>,
    pub db: Arc<StateDb>,
    pub queue: Arc<Queue>,
    /// Connected MTProto engines keyed by server id. The wrapped Engine must
    /// stay alive: it holds the grammers updates receiver the runner writes to.
    pub engines: tokio::sync::Mutex<HashMap<String, Arc<ServerEngine>>>,
}

/// One server's live engine: the download source plus the engine kept alive.
pub struct ServerEngine {
    pub source: Arc<GrammersSource>,
    _engine: Arc<Engine>,
}

#[derive(Serialize)]
pub struct CatalogRow {
    pub row: MediaFileRow,
    pub downloaded: bool,
    pub unavailable: bool,
}

pub struct TauriSink {
    pub app: AppHandle,
}

impl EventSink for TauriSink {
    fn emit(&self, e: &DownloadEvent) {
        let _ = match e {
            DownloadEvent::Progress { id, file_unique_id, bytes, total } => self.app.emit(
                "download://progress",
                json!({ "id": id, "file_unique_id": file_unique_id, "bytes": bytes, "total": total }),
            ),
            DownloadEvent::Flood { wait_seconds } => {
                self.app.emit("download://flood", json!({ "wait_seconds": wait_seconds }))
            }
            DownloadEvent::Done { id, path } => self
                .app
                .emit("download://done", json!({ "id": id, "path": path.to_string_lossy() })),
            DownloadEvent::Failed { id, error } => {
                self.app.emit("download://failed", json!({ "id": id, "error": error }))
            }
            DownloadEvent::Unavailable { id } => {
                self.app.emit("download://unavailable", json!({ "id": id }))
            }
        };
    }
}

/// HTTP client for one configured server; unknown id is a clean error.
fn server_client(state: &AppState, server_id: &str) -> Result<ArchiveClient, String> {
    let guard = state.settings.lock().unwrap();
    let s = guard
        .iter()
        .find(|s| s.id == server_id)
        .ok_or("unknown server")?;
    ArchiveClient::new(&s.api_base_url, &s.bearer_key).map_err(|e| e.to_string())
}

/// Best-effort removal of a server's MTProto session file (edit/delete): a
/// changed URL or removed server must not leave stale bot credentials behind.
fn remove_session_file(app: &AppHandle, server_id: &str) {
    if let Ok(app_data) = app.path().app_data_dir() {
        let _ = std::fs::remove_file(session::session_path_for(&app_data, server_id));
    }
}

/// Persist the given server list to disk (validated before callers mutate state).
fn persist_servers(app: &AppHandle, servers: &[ServerEntry]) -> Result<(), String> {
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    settings::save_settings(&app_data, &Settings {
        servers: servers.to_vec(),
    })
    .map_err(|e| e.to_string())
}

/// Webview-safe server view: id + base URL, never the bearer key.
#[derive(Serialize)]
pub struct ServerView {
    pub id: String,
    pub api_base_url: String,
}

#[tauri::command]
pub fn list_servers(state: State<'_, AppState>) -> Result<Vec<ServerView>, String> {
    let guard = state.settings.lock().unwrap();
    Ok(guard
        .iter()
        .map(|s| ServerView {
            id: s.id.clone(),
            api_base_url: s.api_base_url.clone(),
        })
        .collect())
}

// rename_all: the webview invokes with snake_case keys (src/lib/tauri.ts),
// but Tauri 2's default arg matching is camelCase.
#[tauri::command(rename_all = "snake_case")]
pub fn add_server(
    app: AppHandle,
    state: State<'_, AppState>,
    api_base_url: String,
    bearer_key: String,
) -> Result<String, String> {
    let entry = ServerEntry {
        id: uuid::Uuid::new_v4().to_string(),
        api_base_url,
        bearer_key,
    };
    entry.validate().map_err(|e| e.to_string())?;
    let mut new_servers = state.settings.lock().unwrap().clone();
    new_servers.push(entry.clone());
    persist_servers(&app, &new_servers)?;
    *state.settings.lock().unwrap() = new_servers;
    Ok(entry.id)
}

// Async because a server change invalidates the MTProto engine (tokio Mutex).
#[tauri::command(rename_all = "snake_case")]
pub async fn update_server(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    api_base_url: String,
    bearer_key: Option<String>,
) -> Result<(), String> {
    let mut new_servers = state.settings.lock().unwrap().clone();
    let entry = new_servers
        .iter_mut()
        .find(|s| s.id == id)
        .ok_or("unknown server")?;
    let url_changed = entry.api_base_url.trim().trim_end_matches('/')
        != api_base_url.trim().trim_end_matches('/');
    entry.api_base_url = api_base_url;
    // Blank/omitted key keeps the existing one (edit form leaves it empty).
    if let Some(k) = bearer_key {
        if !k.trim().is_empty() {
            entry.bearer_key = k;
        }
    }
    entry.validate().map_err(|e| e.to_string())?;
    persist_servers(&app, &new_servers)?;
    *state.settings.lock().unwrap() = new_servers;
    // A changed deployment has different bot credentials: drop the cached
    // engine (and, on a URL change, the stale session) so the next download
    // re-keys fresh instead of failing with old auth.
    state.engines.lock().await.remove(&id);
    if url_changed {
        remove_session_file(&app, &id);
    }
    Ok(())
}

#[tauri::command]
pub async fn delete_server(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let mut new_servers = state.settings.lock().unwrap().clone();
    new_servers.retain(|s| s.id != id);
    persist_servers(&app, &new_servers)?;
    *state.settings.lock().unwrap() = new_servers;
    state.engines.lock().await.remove(&id);
    remove_session_file(&app, &id);
    Ok(())
}

#[tauri::command]
pub fn get_settings_view(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    // Never echo the bearer key to the webview.
    let configured = !state.settings.lock().unwrap().is_empty();
    Ok(json!({ "configured": configured }))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn test_connection(api_base_url: String, bearer_key: String) -> Result<(), String> {
    let client = ArchiveClient::new(&api_base_url, &bearer_key).map_err(|e| e.to_string())?;
    client
        .get_config()
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// After the connect awaits, the settings entry may have changed (an edit or
/// delete raced the connect): a stale-credential engine must never be cached
/// or returned — it would serve every later item with old credentials until
/// the app restarts.
fn connect_target_still_matches(
    used: (&str, &str),
    current: Option<(&str, &str)>,
) -> Result<(), &'static str> {
    match current {
        Some(c) if c == used => Ok(()),
        Some(_) => Err("server changed during connect; retry"),
        None => Err("unknown server"),
    }
}

/// Ensure a connected engine for `server_id`, returning its download source.
/// Fast path: engines-map hit (lock released before any await). Miss: look up
/// the server's settings, fetch `/api/config`, open the per-server session,
/// sign in, cache. The queue is serial, so this is never called concurrently.
pub(crate) async fn ensure_source<R: tauri::Runtime>(
    app: &AppHandle<R>,
    server_id: &str,
) -> Result<Arc<GrammersSource>, String> {
    let state = app.state::<AppState>();
    {
        let engines = state.engines.lock().await;
        if let Some(e) = engines.get(server_id) {
            return Ok(e.source.clone());
        }
    }
    eprintln!("[connect] miss for {server_id}: connecting");
    let (base, key) = {
        let guard = state.settings.lock().unwrap();
        let s = guard
            .iter()
            .find(|s| s.id == server_id)
            .ok_or("unknown server")?;
        (s.api_base_url.clone(), s.bearer_key.clone())
    };
    let client = ArchiveClient::new(&base, &key).map_err(|e| e.to_string())?;
    let cfg = client.get_config().await.map_err(|e| {
        eprintln!("[connect] /api/config FAILED: {e}");
        e.to_string()
    })?;
    eprintln!("[connect] /api/config OK (api_id {})", cfg.api_id);
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let sess = session::open_or_create(&session::session_path_for(&app_data, server_id))
        .await
        .map_err(|e| {
            eprintln!("[connect] session open FAILED: {e}");
            e.to_string()
        })?;
    let engine = session::connect(cfg.api_id, &cfg.api_hash, &cfg.bot_token, sess.clone())
        .await
        .map_err(|e| {
            eprintln!("[connect] bot auth/connect FAILED: {e}");
            e.to_string()
        })?;
    eprintln!("[connect] engine connected");
    // Re-check AFTER the awaits: an edit/delete may have raced the connect.
    {
        let guard = state.settings.lock().unwrap();
        let current = guard
            .iter()
            .find(|s| s.id == server_id)
            .map(|s| (s.api_base_url.as_str(), s.bearer_key.as_str()));
        connect_target_still_matches((base.as_str(), key.as_str()), current)
            .map_err(|e| {
                eprintln!("[connect] aborted: {e}");
                e
            })?;
    }
    let engine = Arc::new(engine);
    let source = Arc::new(GrammersSource {
        client: engine.client.clone(), // Client is Clone in grammers 0.12 (Arc inner)
        view: Arc::new(SessionViewAdapter(sess)),
    });
    let entry = Arc::new(ServerEngine {
        source: source.clone(),
        _engine: engine, // keeps the updates receiver alive
    });
    state
        .engines
        .lock()
        .await
        .insert(server_id.to_string(), entry);
    eprintln!("[connect] DONE for {server_id}");
    Ok(source)
}

/// Bridges the queue's per-item `SourceResolver` to `ensure_source`.
pub struct EngineResolver<R: tauri::Runtime> {
    pub app: AppHandle<R>,
}

impl<R: tauri::Runtime> crate::downloader::SourceResolver for EngineResolver<R> {
    fn resolve<'a>(
        &'a self,
        server_id: &'a str,
    ) -> std::pin::Pin<
        Box<
            dyn std::future::Future<Output = Result<Arc<dyn crate::source::DownloadSource>, String>>
                + Send
                + 'a,
        >,
    > {
        Box::pin(async move {
            let src = ensure_source(&self.app, server_id).await?;
            let s: Arc<dyn crate::source::DownloadSource> = src;
            Ok(s)
        })
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn load_catalog(
    state: State<'_, AppState>,
    server_id: String,
    params: ListParams,
) -> Result<Vec<CatalogRow>, String> {
    let client = server_client(&state, &server_id)?;
    let res = client
        .list_files(&params)
        .await
        .map_err(|e| e.to_string())?;
    // Enrich with local state; the db is lock-free (Connection is Send+Sync).
    let mut rows = Vec::with_capacity(res.data.len());
    for row in res.data {
        let downloaded = state
            .db
            .is_downloaded(&row.file_unique_id)
            .await
            .unwrap_or(None)
            .is_some();
        let unavailable = state
            .db
            .is_unavailable(row.chat_id, row.message_id)
            .await
            .unwrap_or(false);
        rows.push(CatalogRow {
            row,
            downloaded,
            unavailable,
        });
    }
    Ok(rows)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn fetch_chats(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<ApiChatRow>, String> {
    let client = server_client(&state, &server_id)?;
    client.list_chats().await.map_err(|e| e.to_string())
}

/// Webview-safe probe result for the status dots.
#[derive(Serialize)]
pub struct ProbeView {
    pub id: String,
    pub ok: bool,
}

#[tauri::command(rename_all = "snake_case")]
pub async fn probe_servers(state: State<'_, AppState>) -> Result<Vec<ProbeView>, String> {
    // Clone the client list out of the lock, then probe concurrently.
    let clients: Vec<(String, ArchiveClient)> = {
        let guard = state.settings.lock().unwrap();
        guard
            .iter()
            .filter_map(|s| {
                ArchiveClient::new(&s.api_base_url, &s.bearer_key)
                    .ok()
                    .map(|c| (s.id.clone(), c))
            })
            .collect()
    };
    let results = futures::future::join_all(clients.into_iter().map(|(id, c)| async move {
        ProbeView {
            id,
            ok: c.get_config().await.is_ok(),
        }
    }))
    .await;
    Ok(results)
}

#[tauri::command(rename_all = "snake_case")]
pub fn enqueue_download(
    state: State<'_, AppState>,
    server_id: String,
    row: MediaFileRow,
    dir: String,
) -> Result<String, String> {
    let item = DownloadItem {
        id: uuid::Uuid::new_v4().to_string(),
        server_id,
        row,
        dir: std::path::PathBuf::from(dir),
    };
    Ok(state.queue.enqueue(item))
}

#[tauri::command]
pub fn pause_downloads(state: State<'_, AppState>) {
    state.queue.pause_all();
}

#[tauri::command]
pub fn resume_downloads(state: State<'_, AppState>) {
    state.queue.resume_all();
}

#[tauri::command]
pub fn pause_download(state: State<'_, AppState>, id: String) {
    state.queue.pause_item(&id);
}

#[tauri::command]
pub fn resume_download(state: State<'_, AppState>, id: String) {
    state.queue.resume_item(&id);
}

#[tauri::command]
pub fn cancel_download(state: State<'_, AppState>, id: String) {
    state.queue.cancel(&id);
}

#[tauri::command]
pub fn reveal_in_folder(path: String) -> Result<(), String> {
    crate::reveal::reveal(&path)
}

#[tauri::command]
pub fn open_file(path: String) -> Result<(), String> {
    crate::reveal::open(&path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::future::Future;
    use std::pin::Pin;
    use std::sync::atomic::{AtomicU8, Ordering};
    use std::time::Duration;
    use tauri::Manager;

    use crate::downloader::{Sleeper, SpaceProbe};

    struct CountingSink(AtomicU8);
    impl EventSink for CountingSink {
        fn emit(&self, _e: &DownloadEvent) {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }

    struct TestSleeper;
    impl Sleeper for TestSleeper {
        fn sleep<'a>(&'a self, _secs: u64) -> Pin<Box<dyn Future<Output = ()> + Send + 'a>> {
            Box::pin(std::future::ready(()))
        }
    }

    struct TestSpace;
    impl SpaceProbe for TestSpace {
        fn free_bytes(&self, _dir: &std::path::Path) -> u64 {
            u64::MAX
        }
    }

    /// Mock-app dispatch test: `fetch_chats` must actually EXECUTE when the
    /// webview invokes it (regression for the async+borrowed-State dispatch gap
    /// where the command never ran and the promise never settled). The flow is
    /// pointed at a dead port so a working dispatch fails fast (connection
    /// refused), while a non-running command makes the promise hang.
    #[test]
    fn fetch_chats_body_runs_when_invoked() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![fetch_chats])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(
            tauri::async_runtime::block_on(StateDb::open(&tmp.path().join("state.sqlite")))
                .unwrap(),
        );
        app.manage(AppState {
            settings: Mutex::new(vec![ServerEntry {
                id: "srv-test".into(),
                api_base_url: "http://127.0.0.1:1".into(), // dead port: fail fast
                bearer_key: "k".into(),
            }]),
            db: std::sync::Arc::clone(&db),
            queue: Arc::new(Queue::new(
                std::sync::Arc::clone(&db),
                Arc::new(TestSleeper),
                Arc::new(TestSpace),
                Arc::new(CountingSink(AtomicU8::new(0))),
                Arc::new(DeadResolver),
            )),
            engines: tokio::sync::Mutex::new(HashMap::new()),
        });
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        let (tx, rx) = std::sync::mpsc::sync_channel::<
            std::result::Result<tauri::ipc::InvokeResponseBody, serde_json::Value>,
        >(1);
        std::thread::spawn(move || {
            let res = tauri::test::get_ipc_response(
                &webview,
                tauri::webview::InvokeRequest {
                    cmd: "fetch_chats".into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: tauri::ipc::InvokeBody::Json(json!({ "server_id": "srv-test" })),
                    headers: Default::default(),
                    invoke_key: tauri::test::INVOKE_KEY.to_string(),
                },
            );
            let _ = tx.send(res);
        });
        match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(Err(msg)) => {
                // Dispatch works: the flow ran and failed fast at the dead URL.
                let msg = msg.to_string();
                assert!(
                    msg.contains("network") || msg.contains("connection"),
                    "unexpected error: {msg}"
                );
            }
            Ok(Ok(_)) => panic!("unexpected success against a dead server"),
            Err(_) => {
                panic!(
                    "fetch_chats did not execute within 15s — async command \
                     with borrowed State is not dispatching (the webview's \
                     promise never settles, hence 'Save visually does nothing')"
                );
            }
        }
    }

    /// Queue resolver double for the dispatch test: always fails, never runs.
    struct DeadResolver;
    impl crate::downloader::SourceResolver for DeadResolver {
        fn resolve<'a>(
            &'a self,
            _server_id: &'a str,
        ) -> std::pin::Pin<
            Box<
                dyn std::future::Future<
                        Output = Result<Arc<dyn crate::source::DownloadSource>, String>,
                    > + Send
                    + 'a,
            >,
        > {
            Box::pin(std::future::ready(Err("no engines in test".into())))
        }
    }

    #[test]
    fn connect_target_check_rejects_raced_settings() {
        // Same url+key as when the connect started: fine.
        assert!(connect_target_still_matches(("u", "k"), Some(("u", "k"))).is_ok());
        // The entry was edited mid-connect: the stale engine must not cache.
        assert!(connect_target_still_matches(("u", "k"), Some(("u2", "k"))).is_err());
        assert!(connect_target_still_matches(("u", "k"), Some(("u", "k2"))).is_err());
        // The entry was deleted mid-connect: nothing to cache against.
        assert!(connect_target_still_matches(("u", "k"), None).is_err());
    }

    /// Managed state for webview-shape tests: one server whose bearer key is a
    /// distinctive secret that must never appear in any response.
    async fn shape_test_app() -> tauri::App<tauri::test::MockRuntime> {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                list_servers,
                get_settings_view,
                probe_servers
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(StateDb::open(&tmp.path().join("state.sqlite")).await.unwrap());
        app.manage(AppState {
            settings: Mutex::new(vec![ServerEntry {
                id: "srv-shape".into(),
                api_base_url: "https://shape.local".into(),
                bearer_key: "SECRET-KEY-VALUE".into(),
            }]),
            db: std::sync::Arc::clone(&db),
            queue: Arc::new(Queue::new(
                std::sync::Arc::clone(&db),
                Arc::new(TestSleeper),
                Arc::new(TestSpace),
                Arc::new(CountingSink(AtomicU8::new(0))),
                Arc::new(DeadResolver),
            )),
            engines: tokio::sync::Mutex::new(HashMap::new()),
        });
        app
    }

    async fn invoke_on(app: &tauri::App<tauri::test::MockRuntime>, cmd: &str) -> String {
        let webview = tauri::WebviewWindowBuilder::new(app, cmd, Default::default())
            .build()
            .unwrap();
        let res = tauri::test::get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: cmd.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::default(),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        );
        match res {
            Ok(body) => {
                let v: serde_json::Value = body
                    .deserialize()
                    .unwrap_or_else(|e| panic!("{cmd}: body decode failed: {e}"));
                v.to_string()
            }
            Err(e) => panic!("{cmd} failed: {e}"),
        }
    }

    /// Review Focus 2 pin: bearer keys never cross the IPC boundary — the
    /// response shapes are exactly `{id, api_base_url}` / `{configured}`.
    #[tokio::test]
    async fn server_responses_never_contain_the_bearer_key() {
        let app = shape_test_app().await;
        let servers = invoke_on(&app, "list_servers").await;
        assert!(servers.contains("srv-shape"), "{servers}");
        assert!(servers.contains("shape.local"), "{servers}");
        assert!(!servers.contains("SECRET-KEY-VALUE"), "{servers}");
        let view = invoke_on(&app, "get_settings_view").await;
        assert_eq!(view, r#"{"configured":true}"#);
        assert!(!view.contains("SECRET-KEY-VALUE"), "{view}");
    }
}
