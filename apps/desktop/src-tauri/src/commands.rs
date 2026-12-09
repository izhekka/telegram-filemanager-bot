use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::api::{ArchiveClient, ListParams};
use crate::downloader::{DownloadEvent, DownloadItem, EventSink, Queue};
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

#[tauri::command]
pub async fn connect_engine(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let (base, key) = settings_pair(&state)?;
    let client = ArchiveClient::new(&base, &key).map_err(|e| e.to_string())?;
    let cfg = client.get_config().await.map_err(|e| e.to_string())?;
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let sess = session::open_or_create(&session::session_path(&app_data))
        .await
        .map_err(|e| e.to_string())?;
    let engine = session::connect(cfg.api_id, &cfg.api_hash, &cfg.bot_token, sess.clone())
        .await
        .map_err(|e| e.to_string())?;
    state.queue.set_source(Arc::new(GrammersSource {
        client: engine.client.clone(), // Client is Clone in grammers 0.12 (Arc inner)
        view: Arc::new(SessionViewAdapter(sess)),
    }));
    *state.engine.lock().await = Some(Arc::new(engine));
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
pub fn cancel_download(state: State<'_, AppState>, id: String) {
    state.queue.cancel(&id);
}
