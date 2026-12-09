use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::api::{ArchiveClient, ListParams};
use crate::downloader::{DownloadEvent, DownloadItem, EventSink, Queue, Sleeper, SpaceProbe};
use crate::session::{self, Engine, SessionViewAdapter};
use crate::settings::{self, Settings};
use crate::source::GrammersSource;
use crate::state::StateDb;
use crate::types::MediaFileRow;

pub struct AppState {
    pub settings: Mutex<Option<Settings>>,
    pub db: Arc<Mutex<StateDb>>,
    pub queue: Arc<Queue>,
    pub engine: tokio::sync::Mutex<Option<Arc<Engine>>>,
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

fn settings_pair(state: &AppState) -> Result<(String, String), String> {
    let guard = state.settings.lock().unwrap();
    let s = guard
        .as_ref()
        .ok_or("not configured: open Settings first")?;
    Ok((s.api_base_url.clone(), s.bearer_key.clone()))
}

// rename_all: the webview invokes with snake_case keys (src/lib/tauri.ts),
// but Tauri 2's default arg matching is camelCase.
#[tauri::command(rename_all = "snake_case")]
pub fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    api_base_url: String,
    bearer_key: String,
) -> Result<(), String> {
    let s = Settings {
        api_base_url,
        bearer_key,
    };
    s.validate().map_err(|e| e.to_string())?;
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    settings::save_settings(&app_data, &s).map_err(|e| e.to_string())?;
    *state.settings.lock().unwrap() = Some(s);
    Ok(())
}

#[tauri::command]
pub fn get_settings_view(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let configured = settings::load_settings(&app_data)
        .map_err(|e| e.to_string())?
        .is_some();
    let base = state
        .settings
        .lock()
        .unwrap()
        .as_ref()
        .map(|s| s.api_base_url.clone());
    // Never echo the bearer key to the webview.
    Ok(json!({ "configured": configured, "api_base_url": base }))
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

// Runtime-generic so the mock-runtime dispatch test can exercise it.
#[tauri::command]
pub async fn connect_engine<R: tauri::Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    connect_engine_flow(app).await
}

/// Connect the engine: fetch MTProto credentials from `/api/config`, open the
/// session (bot sign-in), wire the download queue's source. Usable both from
/// the settings screen and as the automatic connect on app launch.
pub(crate) async fn connect_engine_flow<R: tauri::Runtime>(
    app: AppHandle<R>,
) -> Result<(), String> {
    eprintln!("[connect] stage 1: start");
    let state = app.state::<AppState>();
    // Already connected (page-load can fire more than once): reuse it.
    if state.engine.lock().await.is_some() {
        eprintln!("[connect] stage 1: engine already connected; reusing");
        return Ok(());
    }
    let (base, key) = settings_pair(&state)?;
    let client = ArchiveClient::new(&base, &key).map_err(|e| e.to_string())?;
    let cfg = client.get_config().await.map_err(|e| {
        eprintln!("[connect] stage 2 FAILED: /api/config -> {e}");
        e.to_string()
    })?;
    eprintln!("[connect] stage 2: /api/config OK (api_id {})", cfg.api_id);
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let sess = session::open_or_create(&session::session_path(&app_data))
        .await
        .map_err(|e| {
            eprintln!("[connect] stage 3 FAILED: session open -> {e}");
            e.to_string()
        })?;
    eprintln!("[connect] stage 3: session file open OK");
    let engine = session::connect(cfg.api_id, &cfg.api_hash, &cfg.bot_token, sess.clone())
        .await
        .map_err(|e| {
            eprintln!("[connect] stage 4 FAILED: bot auth/connect -> {e}");
            e.to_string()
        })?;
    eprintln!("[connect] stage 5: engine connected; wiring queue");
    state.queue.set_source(Arc::new(GrammersSource {
        client: engine.client.clone(), // Client is Clone in grammers 0.12 (Arc inner)
        view: Arc::new(SessionViewAdapter(sess)),
    }));
    *state.engine.lock().await = Some(Arc::new(engine));
    eprintln!("[connect] stage 6: DONE");
    Ok(())
}

#[tauri::command]
pub async fn load_catalog(
    state: State<'_, AppState>,
    params: ListParams,
) -> Result<Vec<CatalogRow>, String> {
    let (base, key) = settings_pair(&state)?;
    let client = ArchiveClient::new(&base, &key).map_err(|e| e.to_string())?;
    let res = client
        .list_files(&params)
        .await
        .map_err(|e| e.to_string())?;
    // Enrich with local state; never hold the db lock across the await above.
    let db = state.db.lock().unwrap();
    let mut rows = Vec::with_capacity(res.data.len());
    for row in res.data {
        let downloaded = db
            .is_downloaded(&row.file_unique_id)
            .unwrap_or(None)
            .is_some();
        let unavailable = db
            .is_unavailable(row.chat_id, row.message_id)
            .unwrap_or(false);
        rows.push(CatalogRow {
            row,
            downloaded,
            unavailable,
        });
    }
    Ok(rows)
}

#[tauri::command]
pub fn enqueue_download(
    state: State<'_, AppState>,
    row: MediaFileRow,
    dir: String,
) -> Result<String, String> {
    let item = DownloadItem {
        id: uuid::Uuid::new_v4().to_string(),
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

    /// Mock-app dispatch test: `connect_engine` must actually EXECUTE when the
    /// webview invokes it (regression for the async+borrowed-State dispatch gap
    /// where the command never ran and the promise never settled). The flow is
    /// pointed at a dead port so a working dispatch fails fast (connection
    /// refused), while a non-running command makes the promise hang.
    #[test]
    fn connect_engine_body_runs_when_invoked() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![connect_engine])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(Mutex::new(
            StateDb::open(&tmp.path().join("state.sqlite")).unwrap(),
        ));
        app.manage(AppState {
            settings: Mutex::new(Some(Settings {
                api_base_url: "http://127.0.0.1:1".into(), // dead port: fail fast
                bearer_key: "k".into(),
            })),
            db: std::sync::Arc::clone(&db),
            queue: Arc::new(Queue::new(
                std::sync::Arc::clone(&db),
                Arc::new(TestSleeper),
                Arc::new(TestSpace),
                Arc::new(CountingSink(AtomicU8::new(0))),
            )),
            engine: tokio::sync::Mutex::new(None),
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
                    cmd: "connect_engine".into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: tauri::ipc::InvokeBody::default(),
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
                    "connect_engine did not execute within 15s — async command \
                     with borrowed State is not dispatching (the webview's \
                     promise never settles, hence 'Save visually does nothing')"
                );
            }
        }
    }
}
