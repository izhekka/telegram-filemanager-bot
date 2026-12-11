mod api;
mod commands;
mod dl_utils;
mod downloader;
mod links;
mod reveal;
mod resolver;
mod session;
mod settings;
mod source;
mod state;
mod thumbs;
mod types;
mod ytdlp;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Remembers window size/position/maximized to a per-app file and
        // restores it before the window shows (first launch: 800x600 default).
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            use tauri::Manager;
            let app_data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&app_data)?;
            let db = std::sync::Arc::new(
                tauri::async_runtime::block_on(crate::state::StateDb::open(&crate::state::db_path(
                    &app_data,
                )))
                .map_err(|e| format!("state db: {e}"))?,
            );
            let sink = std::sync::Arc::new(crate::commands::TauriSink {
                app: app.handle().clone(),
            });
            // Per-item download routing: the queue asks the resolver for the
            // item's server's engine at process time (lazy connect, cached).
            let resolver: std::sync::Arc<dyn crate::downloader::SourceResolver> =
                std::sync::Arc::new(crate::commands::EngineResolver {
                    app: app.handle().clone(),
                });
            let queue = std::sync::Arc::new(crate::downloader::Queue::new(
                db.clone(),
                std::sync::Arc::new(TokioSleeper),
                std::sync::Arc::new(FsSpaceProbe),
                sink,
                resolver,
            ));
            let q = queue.clone();
            tauri::async_runtime::spawn(async move { q.run().await });
            app.manage(crate::commands::AppState {
                // Reload persisted settings so a restart keeps the app usable
                // (load failure leaves an empty list => first-run gate, never a
                // crash). load_settings also migrates the legacy single-server
                // file to the servers list.
                settings: std::sync::Mutex::new(
                    crate::settings::load_settings(&app_data)
                        .unwrap_or(None)
                        .map(|s| s.servers)
                        .unwrap_or_default(),
                ),
                db,
                queue,
                engines: tokio::sync::Mutex::new(std::collections::HashMap::new()),
                thumbs_memo: std::sync::Mutex::new(std::collections::HashMap::new()),
                connect_guards: std::sync::Mutex::new(std::collections::HashMap::new()),
                yt_runs: std::sync::Mutex::new(std::collections::HashMap::new()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            crate::commands::list_servers,
            crate::commands::add_server,
            crate::commands::update_server,
            crate::commands::delete_server,
            crate::commands::get_settings_view,
            crate::commands::test_connection,
            crate::commands::fetch_chats,
            crate::commands::probe_servers,
            crate::commands::load_catalog,
            crate::commands::get_thumbnail,
            crate::commands::enqueue_download,
            crate::commands::enqueue_youtube_download,
            crate::commands::pause_downloads,
            crate::commands::resume_downloads,
            crate::commands::pause_download,
            crate::commands::resume_download,
            crate::commands::cancel_download,
            crate::commands::reveal_in_folder,
            crate::commands::open_file,
            crate::commands::open_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Real sleeper: tokio::time::sleep.
struct TokioSleeper;
impl crate::downloader::Sleeper for TokioSleeper {
    fn sleep<'a>(
        &'a self,
        secs: u64,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send + 'a>> {
        Box::pin(tokio::time::sleep(std::time::Duration::from_secs(secs)))
    }
}

/// Real disk probe: fs4 (fs4 0.12's root available_space, per the plan's rename note).
struct FsSpaceProbe;
impl crate::downloader::SpaceProbe for FsSpaceProbe {
    fn free_bytes(&self, dir: &std::path::Path) -> u64 {
        fs4::available_space(dir).unwrap_or(0)
    }
}
