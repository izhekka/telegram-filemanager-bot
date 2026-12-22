use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use grammers_client::tl;
use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::api::{ArchiveClient, ApiChatRow, ListParams};
use crate::downloader::{DownloadEvent, DownloadItem, EventSink, Queue};
use crate::resolver;
use crate::session::{self, Engine, SessionViewAdapter};
use crate::source::GrammersSource;
use crate::state::StateDb;
use crate::types::MediaFileRow;

/// In-memory settings cache entry: the full server row, token included
/// (loaded from sqlite at startup, written on connect). Never serialized to
/// the webview.
#[derive(Debug, Clone)]
pub struct ServerEntry {
    pub id: String,
    pub api_base_url: String,
    pub bearer_key: String,
    pub chat_id: Option<i64>,
    pub chat_title: Option<String>,
}

impl ServerEntry {
    fn validate(&self) -> Result<(), String> {
        let base = self.api_base_url.trim();
        let ok = (base.starts_with("http://") || base.starts_with("https://"))
            && base.trim_start_matches("http://").trim_start_matches("https://").len() > 0;
        if !ok {
            return Err("api_base_url must be an http(s) URL".into());
        }
        if self.bearer_key.trim().is_empty() {
            return Err("token must not be empty".into());
        }
        Ok(())
    }
}

pub struct AppState {
    pub settings: Mutex<Vec<ServerEntry>>,
    pub db: Arc<StateDb>,
    pub queue: Arc<Queue>,
    /// Connected MTProto engines keyed by server id. The wrapped Engine must
    /// stay alive: it holds the grammers updates receiver the runner writes to.
    pub engines: tokio::sync::Mutex<HashMap<String, Arc<ServerEngine>>>,
    /// Per-server connect handshakes: concurrent `ensure_source` misses (a
    /// thumb fetch racing a download) await the same mutex instead of both
    /// opening the same session file. Insert-or-get via `connect_guard`.
    pub connect_guards: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Session-scoped thumbnail memo: file_unique_id → data URL for thumbs
    /// fetched this session (the disk cache answers for older ones).
    pub thumbs_memo: Mutex<HashMap<String, String>>,
    /// Live yt-dlp children keyed by download id (cancel = kill + remove;
    /// the spawned task notices the removal and reports "cancelled").
    pub yt_runs: Mutex<HashMap<String, tokio::process::Child>>,
}

impl AppState {
    /// The connect-guard mutex for `server_id` (insert-or-get; same Arc for
    /// every caller of the same server so misses serialize on it).
    pub fn connect_guard(&self, server_id: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut guards = self.connect_guards.lock().unwrap();
        guards
            .entry(server_id.to_string())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    }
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
            DownloadEvent::Done { id, file_unique_id, path } => self.app.emit(
                "download://done",
                json!({ "id": id, "file_unique_id": file_unique_id, "path": path.to_string_lossy() }),
            ),
            DownloadEvent::Failed { id, file_unique_id, error } => self.app.emit(
                "download://failed",
                json!({ "id": id, "file_unique_id": file_unique_id, "error": error }),
            ),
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

/// Webview-safe view: id + base URL + chat title, never the token.
#[derive(Serialize)]
pub struct ServerView {
    pub id: String,
    pub api_base_url: String,
    pub chat_title: Option<String>,
}

#[tauri::command]
pub fn list_servers(state: State<'_, AppState>) -> Result<Vec<ServerView>, String> {
    let guard = state.settings.lock().unwrap();
    Ok(guard
        .iter()
        .map(|s| ServerView {
            id: s.id.clone(),
            api_base_url: s.api_base_url.clone(),
            chat_title: s.chat_title.clone(),
        })
        .collect())
}

/// Persist one connected server: the row (token included) is the whole
/// truth — upsert, then replaced rows go away, cache last. A failure
/// anywhere leaves the old state fully intact (no zombie rows).
async fn save_server_entry(
    state: &AppState,
    entry: ServerEntry,
    replaced: &[String],
) -> Result<(), String> {
    // Single store now: the row (with its token) is the whole truth, so a
    // failure leaves the old state intact by construction.
    state
        .db
        .upsert_server(crate::state::ServerRow {
            id: entry.id.clone(),
            api_base_url: entry.api_base_url.clone(),
            bearer_key: entry.bearer_key.clone(),
            chat_id: entry.chat_id,
            chat_title: entry.chat_title.clone(),
        })
        .await
        .map_err(|e| format!("save server: {e}"))?;
    // Replaced rows die in the store too — the old settings.json rewrite
    // removed them wholesale, and so must sqlite (no zombies after restart).
    for id in replaced {
        state
            .db
            .delete_server_row(id)
            .await
            .map_err(|e| format!("replace server: {e}"))?;
    }
    let mut new_servers = state.settings.lock().unwrap().clone();
    new_servers.retain(|s| !replaced.contains(&s.id));
    new_servers.push(entry);
    *state.settings.lock().unwrap() = new_servers;
    Ok(())
}

/// Connect a chat: swap the login code for a token and save it as a new entry.
/// Connecting the same chat on the same server again replaces the old entry.
// rename_all: the webview invokes with snake_case keys (src/lib/tauri.ts),
// but Tauri 2's default arg matching is camelCase.
#[tauri::command(rename_all = "snake_case")]
pub async fn connect_chat(
    app: AppHandle,
    state: State<'_, AppState>,
    api_base_url: String,
    code: String,
) -> Result<String, String> {
    let client = ArchiveClient::new(&api_base_url, "").map_err(|e| e.to_string())?;
    let res = client.login(&code).await.map_err(|e| e.to_string())?;
    let entry = ServerEntry {
        id: uuid::Uuid::new_v4().to_string(),
        api_base_url,
        bearer_key: res.token,
        chat_id: Some(res.chat.id),
        chat_title: Some(res.chat.title),
    };
    entry.validate().map_err(|e| e.to_string())?;

    let norm = |u: &str| u.trim().trim_end_matches('/').to_string();
    let replaced: Vec<String> = state
        .settings
        .lock()
        .unwrap()
        .iter()
        .filter(|s| {
            norm(&s.api_base_url) == norm(&entry.api_base_url) && s.chat_id == entry.chat_id
        })
        .map(|s| s.id.clone())
        .collect();
    save_server_entry(&state, entry.clone(), &replaced).await?;
    for id in replaced {
        state.engines.lock().await.remove(&id);
        remove_session_file(&app, &id);
    }
    Ok(entry.id)
}

#[tauri::command]
pub async fn delete_server(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state
        .db
        .delete_server_row(&id)
        .await
        .map_err(|e| format!("delete server: {e}"))?;
    state.settings.lock().unwrap().retain(|s| s.id != id);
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

/// The saved download folder, or the OS Downloads folder when none is saved.
#[tauri::command]
pub async fn get_download_dir(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let saved = state
        .db
        .get_config("download_dir")
        .await
        .map_err(|e| e.to_string())?;
    resolve_download_dir(saved, &app).await
}

/// Saved value wins; otherwise the OS default. Generic over the runtime so
/// the MockRuntime harness can exercise the saved-wins path.
async fn resolve_download_dir<R: tauri::Runtime>(
    saved: Option<String>,
    app: &tauri::AppHandle<R>,
) -> Result<String, String> {
    if let Some(dir) = saved {
        return Ok(dir);
    }
    app.path()
        .download_dir()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| format!("download dir: {e}"))
}

#[tauri::command]
pub async fn set_download_dir(state: State<'_, AppState>, dir: String) -> Result<(), String> {
    state
        .db
        .set_config("download_dir", &dir)
        .await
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
/// Fast path: engines-map hit (lock released before any await). Miss: the
/// per-server connect guard serializes concurrent misses (a thumb fetch can
/// race a download — the queue is no longer the only caller); after
/// acquiring it, re-check the engines map (a racing connect may have cached
/// the engine while we waited), then look up the server's settings, fetch
/// `/api/config`, open the per-server session, sign in, cache.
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
    let connect_guard = state.connect_guard(server_id);
    let _connect = connect_guard.lock().await;
    {
        // A racing miss may have finished the connect while we waited on the
        // guard — never open the session a second time.
        let engines = state.engines.lock().await;
        if let Some(e) = engines.get(server_id) {
            return Ok(e.source.clone());
        }
    }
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

/// Map the getForumTopicsById response to thread id → title, skipping
/// deleted topics (they carry no title).
fn topic_titles(topics: &[tl::enums::ForumTopic]) -> HashMap<i64, String> {
    topics
        .iter()
        .filter_map(|t| match t {
            tl::enums::ForumTopic::Topic(t) => Some((t.id as i64, t.title.clone())),
            tl::enums::ForumTopic::Deleted(_) => None,
        })
        .collect()
}

/// MTProto backfill of forum topic names for the file-table sections
/// (spec 2026-12-20-topic-name-backfill). Topic ids are Telegram message
/// ids, so the i64 → i32 cast for the TL Vector<int> is safe.
#[tauri::command(rename_all = "snake_case")]
pub async fn topic_names<R: tauri::Runtime>(
    app: AppHandle<R>,
    server_id: String,
    chat_id: i64,
    thread_ids: Vec<i64>,
) -> Result<HashMap<i64, String>, String> {
    let source = ensure_source(&app, &server_id).await?;
    let peer = resolver::resolve_or_learn(&*source.view, chat_id, |ambient| {
        let client = source.client.clone();
        async move {
            client
                .resolve_peer(ambient)
                .await
                .map(|_| ())
                .map_err(|e| e.to_string())
        }
    })
    .await?;
    let req = tl::functions::messages::GetForumTopicsById {
        peer: tl::enums::InputPeer::from(peer),
        topics: thread_ids.iter().map(|&t| t as i32).collect(),
    };
    let res = match source.client.invoke(&req).await.map_err(|e| e.to_string())? {
        tl::enums::messages::ForumTopics::Topics(res) => res,
    };
    Ok(topic_titles(&res.topics))
}

/// Thumbnail for the selected file, as a base64 data URL. `Ok(None)` = the
/// media has no thumbnail (negative result, persisted as a `.none` marker);
/// `Err` = transient failure (gone, flood, transport — retry on re-select).
/// Flow (spec §Design): disk cache → none marker → session memo → fetch.
/// Link rows pass their `url`: YouTube thumbs come over plain HTTP from
/// ytimg (a `.none` marker is written only for permanent negatives —
/// transient failures write nothing, per the media path's cache-poisoning
/// rule); other links are a permanent negative. No MTProto connect here.
#[tauri::command(rename_all = "snake_case")]
pub async fn get_thumbnail<R: tauri::Runtime>(
    app: AppHandle<R>,
    server_id: String,
    chat_id: i64,
    message_id: i64,
    file_unique_id: String,
    url: Option<String>,
) -> Result<Option<String>, String> {
    let state = app.state::<AppState>();
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = crate::thumbs::thumb_dir(&app_data);
    // Hostile-server guard: the uid becomes a cache filename; never let it
    // build a path outside the thumbnails dir (see `uid_is_safe`).
    if !crate::thumbs::uid_is_safe(&file_unique_id) {
        return Err("invalid file unique id".into());
    }
    // Cache/memo key: versioned so rule changes re-fetch instead of serving
    // stale entries (see `thumbs::cache_key`).
    let cache_key = crate::thumbs::cache_key(&file_unique_id);
    if let Some(answer) = crate::thumbs::cached_answer(&dir, &state.thumbs_memo, &cache_key) {
        return answer;
    }
    if let Some(url) = url {
        return match crate::links::youtube_id(&url) {
            None => {
                // Permanent negative: a link with no YouTube thumbnail.
                crate::thumbs::write_none_marker(&dir, &cache_key)
                    .map_err(|e| e.to_string())?;
                Ok(None)
            }
            Some(id) => {
                let client = reqwest::Client::new();
                let fetched =
                    crate::thumbs::fetch_url_bytes(&client, &crate::links::yt_thumb_url(&id))
                        .await?;
                match fetched {
                    Err(crate::thumbs::ThumbHttpDisposition::Permanent) => {
                        crate::thumbs::write_none_marker(&dir, &cache_key)
                            .map_err(|e| e.to_string())?;
                        Ok(None)
                    }
                    // Transient: no marker, no memo — retry on re-select.
                    Err(_) => Err("thumb fetch failed transiently".into()),
                    Ok(bytes) => {
                        let Some(mime) = crate::thumbs::sniff_mime(&bytes) else {
                            crate::thumbs::write_none_marker(&dir, &cache_key)
                                .map_err(|e| e.to_string())?;
                            return Ok(None);
                        };
                        crate::thumbs::store(&dir, &cache_key, mime, &bytes)
                            .map_err(|e| e.to_string())?;
                        let data_url = crate::thumbs::data_url(mime, &bytes);
                        state
                            .thumbs_memo
                            .lock()
                            .unwrap()
                            .insert(cache_key.clone(), data_url.clone());
                        Ok(Some(data_url))
                    }
                }
            }
        };
    }
    let source = ensure_source(&app, &server_id).await?;
    crate::thumbs::resolve_thumbnail(
        &dir,
        &state.thumbs_memo,
        source.as_ref(),
        chat_id,
        message_id,
        &cache_key,
    )
    .await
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

/// Download a YouTube link via the managed yt-dlp (separate lane from the
/// MTProto queue — no server involved). Emits the same download:// events
/// the MTProto lane uses; progress carries the video url as
/// `file_unique_id` so the panel can name the item. Pause/resume: not
/// supported (the DownloadsPanel hides those buttons for yt ids).
#[tauri::command(rename_all = "snake_case")]
pub async fn enqueue_youtube_download<R: tauri::Runtime>(
    app: AppHandle<R>,
    url: String,
    dir: String,
) -> Result<String, String> {
    // Validation first: nothing spawns for non-YouTube urls (exact message
    // is a dispatch-test pin).
    if crate::links::youtube_id(&url).is_none() {
        return Err("not a youtube url".into());
    }
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let bin = crate::ytdlp::ensure_binary(&app_data).await?;
    let ffmpeg = crate::ytdlp::ensure_ffmpeg(&app_data).await?;
    let args = crate::ytdlp::download_args(&url, std::path::Path::new(&dir), &ffmpeg);
    let id = uuid::Uuid::new_v4().to_string();

    use std::process::Stdio;
    let mut child = tokio::process::Command::new(&bin)
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("yt-dlp spawn: {e}"))?;
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");

    let state = app.state::<AppState>();
    state.yt_runs.lock().unwrap().insert(id.clone(), child);

    let app2 = app.clone();
    let run_id = id.clone();
    let run_url = url.clone();
    tauri::async_runtime::spawn(async move {
        use tauri::Emitter;
        use tokio::io::{AsyncBufReadExt, BufReader};
        // Drain stderr concurrently (a full pipe would stall yt-dlp).
        let err_task = tauri::async_runtime::spawn(async move {
            use tokio::io::AsyncReadExt;
            let mut buf = String::new();
            let _ = BufReader::new(stderr).read_to_string(&mut buf).await;
            buf
        });
        let mut lines = BufReader::new(stdout).lines();
        let mut final_path: Option<String> = None;
        let mut destination: Option<String> = None;
        loop {
            let line = match lines.next_line().await {
                Ok(Some(l)) => l,
                _ => break,
            };
            // The --print after_move:filepath answer: a bare path line.
            if !line.starts_with('[') && !line.trim().is_empty() {
                final_path = Some(line.trim().to_string());
                continue;
            }
            if let Some(dest) = line.strip_prefix("[download] Destination:") {
                destination = Some(dest.trim().to_string());
            }
            if let Some((bytes, total)) = crate::ytdlp::parse_progress(&line) {
                let _ = app2.emit(
                    "download://progress",
                    json!({ "id": run_id, "file_unique_id": run_url, "bytes": bytes, "total": total }),
                );
            }
        }
        // Cancel path: cancel_download removed + killed the child; stdout
        // closed early and there is no Child left to wait on. Cancels are
        // never history.
        let state = app2.state::<AppState>();
        let Some(mut child) = state.yt_runs.lock().unwrap().remove(&run_id) else {
            let _ = app2.emit(
                "download://failed",
                json!({ "id": run_id, "file_unique_id": run_url, "error": "cancelled" }),
            );
            return;
        };
        let status = child.wait().await.map_err(|e| e.to_string());
        let err_text = err_task.await.unwrap_or_default();
        let outcome = match status {
            Ok(st) => crate::ytdlp::download_outcome(
                st.success(),
                final_path.or(destination),
                false,
                crate::ytdlp::last_error_line(&err_text),
            ),
            Err(e) => Err(e),
        };
        match outcome {
            Ok(path) => {
                let name = std::path::Path::new(&path)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(&run_url)
                    .to_string();
                // yt rows use (0, 0) chat/message: no catalog coupling, so
                // trashing one never clears a catalog badge.
                let _ = state.db.mark_downloaded(&run_url, 0, 0, &path, &name).await;
                let _ = app2.emit(
                    "download://done",
                    json!({ "id": run_id, "file_unique_id": run_url, "path": path }),
                );
            }
            Err(error) => {
                let _ = state.db.mark_failed(&run_url, &run_url, &error).await;
                let _ = app2.emit(
                    "download://failed",
                    json!({ "id": run_id, "file_unique_id": run_url, "error": error }),
                );
            }
        }
    });
    Ok(id)
}

/// The persisted downloads history (done + failed), newest first — the
/// panel restores this after a reload.
#[tauri::command]
pub async fn list_download_history(
    state: State<'_, AppState>,
) -> Result<Vec<crate::state::HistoryRow>, String> {
    state.db.list_history().await.map_err(|e| e.to_string())
}

/// "Remove from list" for a history row: drops it from both tables. The
/// file on disk stays.
#[tauri::command(rename_all = "snake_case")]
pub async fn remove_download_history(
    state: State<'_, AppState>,
    file_unique_id: String,
) -> Result<(), String> {
    state
        .db
        .remove_history_row(&file_unique_id)
        .await
        .map_err(|e| e.to_string())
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
    // yt-dlp lane first: remove + kill; its task reports "cancelled".
    let child = state.yt_runs.lock().unwrap().remove(&id);
    if let Some(mut c) = child {
        let _ = c.start_kill();
        return;
    }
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

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    crate::reveal::open_url(&url)
}

/// Whether the downloaded file is still on disk (missing-file row state).
#[tauri::command]
pub fn file_exists(path: String) -> bool {
    crate::reveal::exists(&path)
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

    // --- topic_names response mapping (spec 2026-12-20-topic-name-backfill) ---

    #[test]
    fn topic_titles_maps_topics_and_skips_deleted() {
        let channel =
            || tl::enums::Peer::Channel(tl::types::PeerChannel { channel_id: 1 });
        let topics = vec![
            tl::enums::ForumTopic::Topic(tl::types::ForumTopic {
                my: false,
                closed: false,
                pinned: false,
                short: false,
                hidden: false,
                title_missing: false,
                id: 7,
                date: 0,
                peer: channel(),
                title: "Design".into(),
                icon_color: 0,
                icon_emoji_id: None,
                top_message: 0,
                read_inbox_max_id: 0,
                read_outbox_max_id: 0,
                unread_count: 0,
                unread_mentions_count: 0,
                unread_reactions_count: 0,
                unread_poll_votes_count: 0,
                from_id: channel(),
                notify_settings: tl::enums::PeerNotifySettings::Settings(
                    tl::types::PeerNotifySettings {
                        show_previews: None,
                        silent: None,
                        mute_until: None,
                        ios_sound: None,
                        android_sound: None,
                        other_sound: None,
                        stories_muted: None,
                        stories_hide_sender: None,
                        stories_ios_sound: None,
                        stories_android_sound: None,
                        stories_other_sound: None,
                    },
                ),
                draft: None,
            }),
            tl::enums::ForumTopic::Deleted(tl::types::ForumTopicDeleted { id: 9 }),
        ];
        let m = topic_titles(&topics);
        assert_eq!(m.get(&7).map(String::as_str), Some("Design"));
        assert!(!m.contains_key(&9));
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
                chat_id: None,
                chat_title: None,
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
            thumbs_memo: Mutex::new(HashMap::new()),
            connect_guards: Mutex::new(HashMap::new()),
            yt_runs: Mutex::new(HashMap::new()),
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

    /// Trust-boundary regression (Review Focus 4): a non-http url must be
    /// rejected by the command's own guard. Exact-message assert — an
    /// arg-mapping failure ("invalid args ...") also contains "invalid",
    /// which must not pass.
    #[test]
    fn open_url_rejects_non_http_schemes() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![open_url])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let res = tauri::test::get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: "open_url".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(json!({ "url": "file:///etc/passwd" })),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        );
        match res {
            Ok(_) => panic!("file:// url must not reach the OS opener"),
            Err(e) => {
                let msg = e.to_string();
                assert!(
                    msg.contains("unsupported url scheme"),
                    "expected the scheme guard, got: {msg}"
                );
            }
        }
    }

    /// Validation runs before any download/network work: a non-YouTube url
    /// must fail with the pinned message (exact assert — the rename_all
    /// arg-mapping failure mode also mentions keys, not this text).
    #[test]
    fn enqueue_youtube_download_rejects_non_youtube_urls() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![enqueue_youtube_download])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(
            tauri::async_runtime::block_on(StateDb::open(&tmp.path().join("state.sqlite")))
                .unwrap(),
        );
        app.manage(AppState {
            settings: Mutex::new(vec![]),
            db: std::sync::Arc::clone(&db),
            queue: Arc::new(Queue::new(
                db,
                Arc::new(TestSleeper),
                Arc::new(TestSpace),
                Arc::new(CountingSink(AtomicU8::new(0))),
                Arc::new(DeadResolver),
            )),
            engines: tokio::sync::Mutex::new(HashMap::new()),
            thumbs_memo: Mutex::new(HashMap::new()),
            connect_guards: Mutex::new(HashMap::new()),
            yt_runs: Mutex::new(HashMap::new()),
        });
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let res = tauri::test::get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: "enqueue_youtube_download".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(json!({
                    "url": "https://example.com/x",
                    "dir": "/tmp"
                })),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        );
        match res {
            Ok(_) => panic!("non-youtube url must not enqueue"),
            Err(e) => {
                let msg = e.to_string();
                assert!(msg.contains("not a youtube url"), "got: {msg}");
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

    /// Minimal AppState for the connect-guard tests (no Tauri app needed —
    /// `connect_guard` is a plain method on the state struct).
    fn guard_test_state() -> AppState {
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(
            tauri::async_runtime::block_on(StateDb::open(&tmp.path().join("state.sqlite")))
                .unwrap(),
        );
        AppState {
            settings: Mutex::new(vec![]),
            db: std::sync::Arc::clone(&db),
            queue: Arc::new(Queue::new(
                db,
                Arc::new(TestSleeper),
                Arc::new(TestSpace),
                Arc::new(CountingSink(AtomicU8::new(0))),
                Arc::new(DeadResolver),
            )),
            engines: tokio::sync::Mutex::new(HashMap::new()),
            thumbs_memo: Mutex::new(HashMap::new()),
            connect_guards: Mutex::new(HashMap::new()),
            yt_runs: Mutex::new(HashMap::new()),
        }
    }

    #[test]
    fn connect_guard_same_arc_for_same_server() {
        let state = guard_test_state();
        let a = state.connect_guard("srv-a");
        let b = state.connect_guard("srv-a");
        assert!(Arc::ptr_eq(&a, &b));
    }

    #[test]
    fn connect_guard_different_arc_per_server() {
        let state = guard_test_state();
        let a = state.connect_guard("srv-a");
        let b = state.connect_guard("srv-b");
        assert!(!Arc::ptr_eq(&a, &b));
    }

    /// Security regression test (review fix): a hostile/malfunctioning server
    /// must not be able to point `file_unique_id` outside the thumbnails
    /// cache — the command rejects it before any path is built or probed.
    #[test]
    fn get_thumbnail_rejects_traversal_uid() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![get_thumbnail])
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
                api_base_url: "http://127.0.0.1:1".into(),
                bearer_key: "k".into(),
                chat_id: None,
                chat_title: None,
            }]),
            db: std::sync::Arc::clone(&db),
            queue: Arc::new(Queue::new(
                db,
                Arc::new(TestSleeper),
                Arc::new(TestSpace),
                Arc::new(CountingSink(AtomicU8::new(0))),
                Arc::new(DeadResolver),
            )),
            engines: tokio::sync::Mutex::new(HashMap::new()),
            thumbs_memo: Mutex::new(HashMap::new()),
            connect_guards: Mutex::new(HashMap::new()),
            yt_runs: Mutex::new(HashMap::new()),
        });
        let webview = tauri::WebviewWindowBuilder::new(&app, "traversal", Default::default())
            .build()
            .unwrap();
        let (tx, rx) = std::sync::mpsc::sync_channel::<
            std::result::Result<tauri::ipc::InvokeResponseBody, serde_json::Value>,
        >(1);
        std::thread::spawn(move || {
            let res = tauri::test::get_ipc_response(
                &webview,
                tauri::webview::InvokeRequest {
                    cmd: "get_thumbnail".into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: tauri::ipc::InvokeBody::Json(json!({
                        "server_id": "srv-test",
                        "chat_id": 1,
                        "message_id": 1,
                        "file_unique_id": "../../evil"
                    })),
                    headers: Default::default(),
                    invoke_key: tauri::test::INVOKE_KEY.to_string(),
                },
            );
            let _ = tx.send(res);
        });
        match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(Err(msg)) => {
                let msg = msg.to_string();
                // The GUARD's message — not the arg-mapping error this test
                // once masked: "invalid args `serverId` ..." (missing
                // rename_all) also contains "invalid".
                assert!(
                    msg.contains("invalid file unique id"),
                    "expected the traversal rejection, got: {msg}"
                );
            }
            Ok(Ok(_)) => panic!("traversal uid must not resolve to a thumbnail"),
            Err(_) => panic!("get_thumbnail did not execute within 15s"),
        }
    }

    /// Managed state for webview-shape tests: one server whose bearer key is a
    /// distinctive secret that must never appear in any response.
    async fn shape_test_app() -> (tauri::App<tauri::test::MockRuntime>, tempfile::TempDir) {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![
                list_servers,
                get_settings_view,
                probe_servers,
                list_download_history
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
                chat_id: None,
                chat_title: None,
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
            thumbs_memo: Mutex::new(HashMap::new()),
            connect_guards: Mutex::new(HashMap::new()),
            yt_runs: Mutex::new(HashMap::new()),
        });
        // The TempDir guard must outlive the test: the db lives inside it.
        (app, tmp)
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
        let (app, _db_path) = shape_test_app().await;
        let servers = invoke_on(&app, "list_servers").await;
        assert!(servers.contains("srv-shape"), "{servers}");
        assert!(servers.contains("shape.local"), "{servers}");
        assert!(!servers.contains("SECRET-KEY-VALUE"), "{servers}");
        let view = invoke_on(&app, "get_settings_view").await;
        assert_eq!(view, r#"{"configured":true}"#);
        assert!(!view.contains("SECRET-KEY-VALUE"), "{view}");
    }

    // Note: the old bearer_keys_never_reach_disk pin was removed by design
    // (spec 2026-12-22-token-to-sqlite): the token now lives in this sqlite
    // file, 0600 on unix. The IPC boundary pin above still holds — the token
    // never crosses to the webview.

    // --- connect replacement (final-review Important 1) ---

    /// A replaced server must not survive in sqlite: the old code (wholesale
    /// settings.json rewrite) removed replaced rows permanently; the sqlite
    /// swap must too, or they resurrect as token-less zombies after restart.
    #[tokio::test]
    async fn save_server_entry_deletes_replaced_rows_and_tokens() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(
            StateDb::open(&tmp.path().join("state.sqlite")).await.unwrap(),
        );
        db.upsert_server(crate::state::ServerRow {
            id: "old-1".into(),
            api_base_url: "https://x.example.com".into(),
            bearer_key: "old-token".into(),
            chat_id: Some(-100),
            chat_title: None,
        })
        .await
        .unwrap();
        let state = AppState {
            settings: Mutex::new(vec![ServerEntry {
                id: "old-1".into(),
                api_base_url: "https://x.example.com".into(),
                bearer_key: "old-token".into(),
                chat_id: Some(-100),
                chat_title: None,
            }]),
            db: std::sync::Arc::clone(&db),
            queue: Arc::new(Queue::new(
                db.clone(),
                Arc::new(TestSleeper),
                Arc::new(TestSpace),
                Arc::new(CountingSink(AtomicU8::new(0))),
                Arc::new(DeadResolver),
            )),
            engines: tokio::sync::Mutex::new(HashMap::new()),
            thumbs_memo: Mutex::new(HashMap::new()),
            connect_guards: Mutex::new(HashMap::new()),
            yt_runs: Mutex::new(HashMap::new()),
        };
        save_server_entry(
            &state,
            ServerEntry {
                id: "new-1".into(),
                api_base_url: "https://x.example.com".into(),
                bearer_key: "new-token".into(),
                chat_id: Some(-100),
                chat_title: Some("Archive".into()),
            },
            &["old-1".to_string()],
        )
        .await
        .unwrap();
        // The store keeps only the new row — with its token; the old row
        // (and its token) is gone.
        let rows = db.list_server_rows().await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "new-1");
        assert_eq!(rows[0].bearer_key, "new-token");
        // And the cache reflects the same truth.
        let cache = state.settings.lock().unwrap();
        assert_eq!(cache.len(), 1);
        assert_eq!(cache[0].id, "new-1");
        assert_eq!(cache[0].bearer_key, "new-token");
    }

    // --- download folder setting (spec 2026-12-22-storage-unification) ---

    /// T5: the history read exists over IPC (shape pin). The yt lane's
    /// writes are two straight calls into the Task-1-tested db methods.
    #[tokio::test]
    async fn list_download_history_returns_an_empty_array_over_ipc() {
        let (app, _db_dir) = shape_test_app().await;
        let v = invoke_on(&app, "list_download_history").await;
        assert_eq!(v, "[]");
    }

    /// T3 pin: the saved config value wins over the OS default. The old
    /// settings.json wipe-bug class is structurally gone — servers and
    /// config are separate sqlite tables (pinned by the state.rs tests).
    #[tokio::test]
    async fn saved_download_dir_wins_over_the_os_default() {
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let dir = resolve_download_dir(Some("/x/dl".into()), &app.handle())
            .await
            .unwrap();
        assert_eq!(dir, "/x/dl");
    }

    // get_download_dir/set_download_dir read/write the sqlite config table;
    // file_exists is pinned by reveal::exists tests.
}
