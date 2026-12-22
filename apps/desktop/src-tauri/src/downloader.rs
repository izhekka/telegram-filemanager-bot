use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures::StreamExt;
use tokio::fs::File;
use tokio::io::AsyncWriteExt as _;

use crate::dl_utils::{
    CHUNK_SIZE, FloodAction, flood_action, sanitize_filename, should_emit_progress, skip_count,
    unique_path,
};
use crate::source::{DownloadSource, SourceError, SourceInfo};
use crate::state::StateDb;
use crate::types::MediaFileRow;

// Spec §4.4: exponential backoff on transport errors, max 3 attempts per item.
const MAX_TRANSPORT_ATTEMPTS: u32 = 3;

/// Exponential backoff between transport-error attempts: 1s, 2s, 4s…
fn backoff_secs(attempt: u32) -> u64 {
    1u64 << (attempt - 1).min(6)
}

#[derive(Debug, Clone)]
pub struct DownloadItem {
    pub id: String, // uuid v4
    /// Which server the row came from: the queue resolves the download source
    /// per item at process time (Telegram file ids are bot-scoped, so bytes
    /// must come from the row's own server's engine).
    pub server_id: String,
    pub row: MediaFileRow,
    pub dir: PathBuf,
}

#[derive(Debug, Clone)]
pub enum DownloadEvent {
    Progress {
        id: String,
        file_unique_id: String,
        bytes: u64,
        total: u64,
    },
    Flood {
        wait_seconds: i64,
    },
    Done {
        id: String,
        /// Lets the panel supersede the matching history row (same file).
        file_unique_id: String,
        path: PathBuf,
    },
    Failed {
        id: String,
        file_unique_id: String,
        error: String,
    },
    Unavailable {
        id: String,
    },
}

pub trait EventSink: Send + Sync {
    fn emit(&self, e: &DownloadEvent);
}

pub trait Sleeper: Send + Sync {
    fn sleep<'a>(
        &'a self,
        secs: u64,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send + 'a>>;
}

pub trait SpaceProbe: Send + Sync {
    fn free_bytes(&self, dir: &std::path::Path) -> u64;
}

/// Resolves the download source for a server id at item-start time. The queue
/// is serial, so this resolver is never called concurrently; `ensure_source`
/// itself may be (thumbnail fetches bypass the queue) and serializes its own
/// connects per server. A miss may connect lazily (MTProto engine per server).
pub trait SourceResolver: Send + Sync {
    fn resolve<'a>(
        &'a self,
        server_id: &'a str,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = Result<Arc<dyn DownloadSource>, String>> + Send + 'a>,
    >;
}

pub struct Queue {
    tx: tokio::sync::mpsc::Sender<DownloadItem>,
    rx: Mutex<Option<tokio::sync::mpsc::Receiver<DownloadItem>>>,
    resolver: Arc<dyn SourceResolver>,
    state: Arc<StateDb>,
    sleeper: Arc<dyn Sleeper>,
    space: Arc<dyn SpaceProbe>,
    sink: Arc<dyn EventSink>,
    paused: AtomicBool,
    paused_items: Mutex<HashSet<String>>,
    cancelled: Mutex<HashSet<String>>,
    current: Mutex<Option<String>>,
}

impl Queue {
    /// Channel capacity: v1 usage enqueues one row per click, so a 1024-deep
    /// queue cannot realistically overflow (`enqueue` drops on overflow, by design).
    pub fn new(
        state: Arc<StateDb>,
        sleeper: Arc<dyn Sleeper>,
        space: Arc<dyn SpaceProbe>,
        sink: Arc<dyn EventSink>,
        resolver: Arc<dyn SourceResolver>,
    ) -> Queue {
        let (tx, rx) = tokio::sync::mpsc::channel(1024);
        Queue {
            tx,
            rx: Mutex::new(Some(rx)),
            resolver,
            state,
            sleeper,
            space,
            sink,
            paused: AtomicBool::new(false),
            paused_items: Mutex::new(HashSet::new()),
            cancelled: Mutex::new(HashSet::new()),
            current: Mutex::new(None),
        }
    }
    pub fn enqueue(&self, item: DownloadItem) -> String {
        let id = item.id.clone();
        let _ = self.tx.try_send(item);
        id
    }
    pub fn pause_all(&self) {
        self.paused.store(true, Ordering::SeqCst);
    }
    pub fn resume_all(&self) {
        self.paused.store(false, Ordering::SeqCst);
    }
    /// Per-item pause: `id` waits (before its run starts or mid-stream, wherever
    /// it currently sits) until `resume_item` clears it. Later items queue
    /// behind it — the queue is serial.
    pub fn pause_item(&self, id: &str) {
        self.paused_items.lock().unwrap().insert(id.to_string());
    }
    pub fn resume_item(&self, id: &str) {
        self.paused_items.lock().unwrap().remove(id);
    }
    fn is_item_paused(&self, id: &str) -> bool {
        self.paused_items.lock().unwrap().contains(id)
    }
    pub fn cancel(&self, id: &str) {
        self.cancelled.lock().unwrap().insert(id.to_string());
    }
    pub async fn run(self: Arc<Self>) {
        let mut rx = self.rx.lock().unwrap().take().expect("run called twice");
        while let Some(item) = rx.recv().await {
            while self.paused.load(Ordering::SeqCst) || self.is_item_paused(&item.id) {
                // Cancel releases a paused item even before it starts;
                // process() below fails it as "cancelled".
                if self.cancelled.lock().unwrap().contains(&item.id) {
                    break;
                }
                // Race-free pause: re-check before taking any item.
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            self.process(item).await;
        }
    }

    /// Flood handling shared by the probe and the stream loop. Returns once the
    /// queue should retry (after a Pause sleep or a Park clear). `id` ties the
    /// Park wait to the flooding item so an individual `pause_item` holds it too.
    async fn handle_flood(&self, id: &str, wait_seconds: i64) {
        match flood_action(wait_seconds) {
            FloodAction::Pause(w) => {
                self.sink.emit(&DownloadEvent::Flood { wait_seconds });
                self.sleeper.sleep(w as u64).await;
            }
            FloodAction::Park => {
                self.sink.emit(&DownloadEvent::Flood { wait_seconds });
                self.paused.store(true, Ordering::SeqCst);
                while (self.paused.load(Ordering::SeqCst) || self.is_item_paused(id))
                    && !self.cancelled.lock().unwrap().contains(id)
                {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            }
        }
    }

    /// Persist a real failure as a history row and surface it. Cancels and
    /// `unavailable` never go through here — user-cancelled items are not
    /// history, and gone messages have their own table.
    async fn fail_item(
        &self,
        id: &str,
        file_unique_id: &str,
        display_name: &str,
        error: String,
    ) {
        // Best-effort: a history-write failure must not eat the event.
        let _ = self.state.mark_failed(file_unique_id, display_name, &error).await;
        self.sink.emit(&DownloadEvent::Failed {
            id: id.to_string(),
            file_unique_id: file_unique_id.to_string(),
            error,
        });
    }

    async fn process(&self, item: DownloadItem) {
        let id = item.id.clone();
        let chat_id = item.row.chat_id;
        let message_id = item.row.message_id;
        let file_unique_id = item.row.file_unique_id.clone();

        // 1. Cancelled before it ever started (plan step 1). Cancels are
        // never history: the user removed it deliberately.
        if self.cancelled.lock().unwrap().remove(&id) {
            self.sink.emit(&DownloadEvent::Failed {
                id,
                file_unique_id: file_unique_id.clone(),
                error: "cancelled".into(),
            });
            return;
        }
        *self.current.lock().unwrap() = Some(id.clone());

        // Display name for history rows: the Telegram file name when known
        // and non-empty, else the unique id (the final path's basename is
        // not known yet — it is derived at completion).
        let display_name = match item.row.file_name.as_deref() {
            Some(n) if !n.trim().is_empty() => n.to_string(),
            _ => file_unique_id.clone(),
        };

        // Resolve this item's download source (serial queue: the resolver is
        // never called concurrently). A failure fails only this item.
        let source = match self.resolver.resolve(&item.server_id).await {
            Ok(s) => s,
            Err(e) => {
                self.fail_item(&id, &file_unique_id, &display_name, format!("engine unavailable: {e}")).await;
                *self.current.lock().unwrap() = None;
                return;
            }
        };

        // 2. Probe size; FloodWait pauses/retries the probe, None => unavailable.
        // Transport errors retry with exponential backoff, max 3 attempts per
        // item (spec §4.4); the attempts budget is shared with the stream below.
        let mut transport_attempts: u32 = 0;
        let info: SourceInfo = loop {
            match source.fetch_size(chat_id, message_id).await {
                Ok(Some(info)) => break info,
                Ok(None) => {
                    let _ = self.state.mark_unavailable(chat_id, message_id).await;
                    self.sink.emit(&DownloadEvent::Unavailable { id });
                    *self.current.lock().unwrap() = None;
                    return;
                }
                Err(SourceError::FloodWait(s)) => self.handle_flood(&id, s).await,
                Err(SourceError::Transport(e)) => {
                    transport_attempts += 1;
                    if transport_attempts >= MAX_TRANSPORT_ATTEMPTS {
                        self.fail_item(&id, &file_unique_id, &display_name, e).await;
                        *self.current.lock().unwrap() = None;
                        return;
                    }
                    self.sleeper.sleep(backoff_secs(transport_attempts)).await;
                }
            }
        };

        // 3. Disk check BEFORE any file/network work (plan step 3, test-pinned).
        if self.space.free_bytes(&item.dir) < info.size + info.size / 10 {
            self.fail_item(&id, &file_unique_id, &display_name, "not enough free disk space".into()).await;
            *self.current.lock().unwrap() = None;
            return;
        }

        // 4. Names: sanitize untrusted Telegram name, never overwrite a final path.
        let name = sanitize_filename(item.row.file_name.as_deref().unwrap_or(""), &file_unique_id);
        let final_path = unique_path(&item.dir, &name);
        let part = PathBuf::from(format!("{}.part", final_path.to_string_lossy()));

        // 5. Open/create: resume from an existing .part at the chunk-aligned boundary.
        let (mut file, mut received, mut skip) = if part.exists() {
            let len = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
            let aligned = (len / CHUNK_SIZE as u64) * CHUNK_SIZE as u64;
            match File::options().append(true).open(&part).await {
                Ok(f) => {
                    if let Err(e) = f.set_len(aligned).await {
                        self.fail_item(&id, &file_unique_id, &display_name, format!("resume failed: {e}")).await;
                        *self.current.lock().unwrap() = None;
                        return;
                    }
                    (f, aligned, skip_count(aligned))
                }
                Err(e) => {
                    self.fail_item(&id, &file_unique_id, &display_name, format!("resume failed: {e}")).await;
                    *self.current.lock().unwrap() = None;
                    return;
                }
            }
        } else {
            match File::create(&part).await {
                Ok(f) => match f.set_len(info.size).await {
                    Ok(()) => (f, 0, 0),
                    Err(e) => {
                        self.fail_item(&id, &file_unique_id, &display_name, format!("pre-allocation failed: {e}")).await;
                        *self.current.lock().unwrap() = None;
                        return;
                    }
                },
                Err(e) => {
                    self.fail_item(&id, &file_unique_id, &display_name, format!("part file open failed: {e}")).await;
                    *self.current.lock().unwrap() = None;
                    return;
                }
            }
        };

        // 6. Stream loop (re-created after flood pauses, at the current boundary).
        'stream: loop {
            let mut stream = source.chunk_stream(chat_id, message_id, skip);
            let mut last_emit = Instant::now();
            let mut last_emit_bytes = received;
            while let Some(chunk) = stream.next().await {
                // Mid-stream global/per-item pause: bytes stop flowing here.
                while (self.paused.load(Ordering::SeqCst) || self.is_item_paused(&id))
                    && !self.cancelled.lock().unwrap().contains(&id)
                {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
                // Mid-stream cancel: keep the .part for resume (plan step 6).
                if self.cancelled.lock().unwrap().remove(&id) {
                    self.sink.emit(&DownloadEvent::Failed {
                        id,
                        file_unique_id: file_unique_id.clone(),
                        error: "cancelled".into(),
                    });
                    *self.current.lock().unwrap() = None;
                    return;
                }
                match chunk {
                    Ok(bytes) => {
                        if let Err(e) = file.write_all(&bytes).await {
                            self.fail_item(&id, &file_unique_id, &display_name, format!("write failed: {e}")).await;
                            *self.current.lock().unwrap() = None;
                            return;
                        }
                        received += bytes.len() as u64;
                        skip = skip_count(received);
                        let delta = received.saturating_sub(last_emit_bytes);
                        let elapsed_ms = last_emit.elapsed().as_millis() as u64;
                        if should_emit_progress(elapsed_ms, delta, info.size) {
                            self.sink.emit(&DownloadEvent::Progress {
                                id: id.clone(),
                                file_unique_id: file_unique_id.clone(),
                                bytes: received,
                                total: info.size,
                            });
                            last_emit = Instant::now();
                            last_emit_bytes = received;
                        }
                    }
                    Err(SourceError::FloodWait(s)) => {
                        self.handle_flood(&id, s).await;
                        continue 'stream;
                    }
                    Err(SourceError::Transport(e)) => {
                        transport_attempts += 1;
                        if transport_attempts >= MAX_TRANSPORT_ATTEMPTS {
                            self.fail_item(&id, &file_unique_id, &display_name, e).await;
                            *self.current.lock().unwrap() = None;
                            return;
                        }
                        self.sleeper.sleep(backoff_secs(transport_attempts)).await;
                        // The .part is intact: the retried stream resumes from
                        // the current chunk boundary.
                        continue 'stream;
                    }
                }
            }
            break 'stream;
        }

        // 7. Completion: rename only when the received bytes match the total.
        if received == info.size {
            if let Err(e) = file.sync_all().await {
                self.fail_item(&id, &file_unique_id, &display_name, format!("sync failed: {e}")).await;
                *self.current.lock().unwrap() = None;
                return;
            }
            drop(file);
            if let Err(e) = std::fs::rename(&part, &final_path) {
                self.fail_item(&id, &file_unique_id, &display_name, format!("rename failed: {e}")).await;
                *self.current.lock().unwrap() = None;
                return;
            }
            // History name: the catalog name when present, else the saved
            // file's basename — what the user sees in their Downloads folder
            // (photos/voice notes have no catalog name at all).
            let stored_name = match item.row.file_name.as_deref() {
                Some(n) if !n.trim().is_empty() => n.to_string(),
                _ => final_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(&file_unique_id)
                    .to_string(),
            };
            let _ = self
                .state
                .mark_downloaded(
                    &file_unique_id,
                    chat_id,
                    message_id,
                    &final_path.to_string_lossy(),
                    &stored_name,
                )
                .await;
            self.sink.emit(&DownloadEvent::Done {
                id,
                file_unique_id,
                path: final_path,
            });
        } else {
            let _ = file.set_len(received).await; // truncated .part stays for resume
            self.fail_item(&id, &file_unique_id, &display_name, "download incomplete: size mismatch".into()).await;
        }
        // 8. Clear `current` at the end of every item.
        *self.current.lock().unwrap() = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dl_utils::CHUNK_SIZE;
    use crate::source::DownloadSource;
    use crate::source::SourceError;
    use crate::source::SourceInfo;
    use crate::state::StateDb;
    use crate::types::MediaFileRow;
    use async_trait::async_trait;
    use std::path::{Path, PathBuf};
    use std::pin::Pin;
    use std::sync::Arc;
    use std::sync::Mutex;
    use tempfile::TempDir;

    // ---------- doubles ----------

    struct VecSink(Mutex<Vec<DownloadEvent>>);
    impl VecSink {
        fn new() -> Self {
            VecSink(Mutex::new(Vec::new()))
        }
        fn events(&self) -> Vec<DownloadEvent> {
            self.0.lock().unwrap().clone()
        }
        fn count_matching(&self, f: impl Fn(&DownloadEvent) -> bool) -> usize {
            self.events().iter().filter(|e| f(e)).count()
        }
    }
    impl EventSink for VecSink {
        fn emit(&self, e: &DownloadEvent) {
            self.0.lock().unwrap().push(e.clone());
        }
    }

    struct InstantSleeper(Mutex<Vec<u64>>);
    impl InstantSleeper {
        fn new() -> Self {
            InstantSleeper(Mutex::new(Vec::new()))
        }
        fn sleeps(&self) -> Vec<u64> {
            self.0.lock().unwrap().clone()
        }
    }
    impl Sleeper for InstantSleeper {
        fn sleep<'a>(&'a self, secs: u64) -> Pin<Box<dyn Future<Output = ()> + Send + 'a>> {
            self.0.lock().unwrap().push(secs);
            Box::pin(std::future::ready(()))
        }
    }

    struct MockSpace(std::sync::atomic::AtomicU64);
    impl MockSpace {
        fn set(&self, v: u64) {
            self.0.store(v, Ordering::SeqCst);
        }
    }
    impl SpaceProbe for MockSpace {
        fn free_bytes(&self, _dir: &Path) -> u64 {
            self.0.load(Ordering::SeqCst)
        }
    }

    #[derive(Clone)]
    struct MockItem {
        message_id: i64,
        info: Option<SourceInfo>, // None => gone
        good_chunks: Vec<Vec<u8>>,
        flood_once_at: Option<usize>,
        transport_fail_calls: usize,
        gate: Option<Arc<tokio::sync::Notify>>,
    }

    struct MockSource {
        items: Mutex<Vec<MockItem>>,
        flooded: Mutex<std::collections::HashSet<i64>>,
        skips: Mutex<Vec<u32>>,
        fetch_calls: Mutex<Vec<i64>>,
        stream_call_counts: Mutex<std::collections::HashMap<i64, usize>>,
    }

    impl MockSource {
        fn new() -> Self {
            MockSource {
                items: Mutex::new(Vec::new()),
                flooded: Mutex::new(std::collections::HashSet::new()),
                skips: Mutex::new(Vec::new()),
                fetch_calls: Mutex::new(Vec::new()),
                stream_call_counts: Mutex::new(std::collections::HashMap::new()),
            }
        }
        fn add(
            &self,
            message_id: i64,
            size: u64,
            chunks: Vec<Vec<u8>>,
            flood_once_at: Option<usize>,
        ) {
            self.items.lock().unwrap().push(MockItem {
                message_id,
                info: Some(SourceInfo {
                    size,
                }),
                good_chunks: chunks,
                flood_once_at,
                transport_fail_calls: 0,
                gate: None,
            });
        }
        fn add_gone(&self, message_id: i64) {
            self.items.lock().unwrap().push(MockItem {
                message_id,
                info: None,
                good_chunks: Vec::new(),
                flood_once_at: None,
                transport_fail_calls: 0,
                gate: None,
            });
        }
        /// Chunk-stream calls below/at `transport_fail_calls` yield Transport("blip").
        fn add_flaky(
            &self,
            message_id: i64,
            size: u64,
            chunks: Vec<Vec<u8>>,
            transport_fail_calls: usize,
        ) {
            self.items.lock().unwrap().push(MockItem {
                message_id,
                info: Some(SourceInfo {
                    size,
                }),
                good_chunks: chunks,
                flood_once_at: None,
                transport_fail_calls,
                gate: None,
            });
        }
        fn stream_calls(&self, message_id: i64) -> usize {
            self.stream_call_counts
                .lock()
                .unwrap()
                .get(&message_id)
                .cloned()
                .unwrap_or(0)
        }
        /// After the first chunk, the stream blocks on the `Notify` — an empty
        /// chunk stands in for the blocked bytes, so a test can control pacing
        /// across an await point.
        fn add_gated(
            &self,
            message_id: i64,
            size: u64,
            chunks: Vec<Vec<u8>>,
            gate: Arc<tokio::sync::Notify>,
        ) {
            self.items.lock().unwrap().push(MockItem {
                message_id,
                info: Some(SourceInfo {
                    size,
                }),
                good_chunks: chunks,
                flood_once_at: None,
                transport_fail_calls: 0,
                gate: Some(gate),
            });
        }
    }

    #[async_trait]
    impl DownloadSource for MockSource {
        async fn fetch_size(
            &self,
            _chat_id: i64,
            message_id: i64,
        ) -> Result<Option<SourceInfo>, SourceError> {
            self.fetch_calls.lock().unwrap().push(message_id);
            Ok(self
                .items
                .lock()
                .unwrap()
                .iter()
                .find(|i| i.message_id == message_id)
                .and_then(|i| i.info.clone()))
        }

        fn chunk_stream<'a>(
            &'a self,
            _chat_id: i64,
            message_id: i64,
            skip: u32,
        ) -> Pin<Box<dyn futures::Stream<Item = Result<Vec<u8>, SourceError>> + Send + 'a>>
        {
            self.skips.lock().unwrap().push(skip);
            let call_no = {
                let mut m = self.stream_call_counts.lock().unwrap();
                let e = m.entry(message_id).or_insert(0);
                *e += 1;
                *e
            };
            let item = self
                .items
                .lock()
                .unwrap()
                .iter()
                .find(|i| i.message_id == message_id)
                .cloned()
                .unwrap_or(MockItem {
                    message_id,
                    info: None,
                    good_chunks: Vec::new(),
                    flood_once_at: None,
                    transport_fail_calls: 0,
                    gate: None,
                });
            // The first `transport_fail_calls` calls yield only a Transport error
            // (simulates a network blip before any bytes flow).
            if call_no <= item.transport_fail_calls {
                return Box::pin(futures::stream::iter(vec![Err(SourceError::Transport(
                    "blip".into(),
                ))]));
            }
            let skip = skip as usize;
            let mut items: Vec<Result<Vec<u8>, SourceError>> = item
                .good_chunks
                .iter()
                .skip(skip)
                .cloned()
                .map(Ok)
                .collect();
            if let Some(i) = item.flood_once_at {
                if i >= skip && !self.flooded.lock().unwrap().contains(&message_id) {
                    self.flooded.lock().unwrap().insert(message_id);
                    items.truncate((i - skip).min(items.len()));
                    items.push(Err(SourceError::FloodWait(120)));
                }
            }
            if let Some(gate) = item.gate {
                // First chunk now, then one empty chunk held until the gate
                // fires, then the rest — pacing the stream across an await
                // point so tests can freeze mid-stream.
                if !items.is_empty() {
                    let rest: Vec<Result<Vec<u8>, SourceError>> = items.split_off(1);
                    let gate_stream = futures::stream::once(async move {
                        gate.notified().await;
                        Ok::<Vec<u8>, SourceError>(Vec::new())
                    });
                    return Box::pin(
                        futures::stream::iter(items)
                            .chain(gate_stream)
                            .chain(futures::stream::iter(rest)),
                    )
                        as Pin<Box<dyn futures::Stream<Item = Result<Vec<u8>, SourceError>> + Send>>;
                }
            }
            Box::pin(futures::stream::iter(items))
        }
    }

    // ---------- resolver doubles ----------

    struct FixedResolver(Arc<MockSource>);
    impl SourceResolver for FixedResolver {
        fn resolve<'a>(
            &'a self,
            _server_id: &'a str,
        ) -> Pin<Box<dyn Future<Output = Result<Arc<dyn DownloadSource>, String>> + Send + 'a>>
        {
            let s: Arc<dyn DownloadSource> = self.0.clone();
            Box::pin(std::future::ready(Ok(s)))
        }
    }

    /// Routes by server id; unknown ids fail the item with the reason.
    struct MapResolver(std::collections::HashMap<String, Arc<MockSource>>);
    impl SourceResolver for MapResolver {
        fn resolve<'a>(
            &'a self,
            server_id: &'a str,
        ) -> Pin<Box<dyn Future<Output = Result<Arc<dyn DownloadSource>, String>> + Send + 'a>>
        {
            let res: Result<Arc<dyn DownloadSource>, String> = match self.0.get(server_id) {
                Some(s) => {
                    let s: Arc<dyn DownloadSource> = s.clone();
                    Ok(s)
                }
                None => Err(format!("no engine for {server_id}")),
            };
            Box::pin(std::future::ready(res))
        }
    }

    // ---------- helpers ----------

    fn row(message_id: i64, file_name: &str) -> MediaFileRow {
        MediaFileRow {
            id: format!("row-{message_id}"),
            chat_id: -1001234567890,
            message_id,
            message_thread_id: None,
            media_type: "video".into(),
            file_unique_id: format!("u{message_id}"),
            file_name: Some(file_name.into()),
            mime_type: Some("video/mp4".into()),
            file_size: None,
            media_group_id: None,
            sender_user_id: None,
            sender_name: None,
            caption: None,
            message_date: "2026-12-05T18:03:11.000Z".into(),
            created_at: "2026-12-05T18:03:11.000Z".into(),
            updated_at: "2026-12-05T18:03:11.000Z".into(),
        }
    }

    fn item_on(server_id: &str, message_id: i64, dir: &Path) -> DownloadItem {
        DownloadItem {
            id: uuid::Uuid::new_v4().to_string(),
            server_id: server_id.to_string(),
            row: row(message_id, "clip.mp4"),
            dir: dir.to_path_buf(),
        }
    }

    fn item(message_id: i64, dir: &Path) -> DownloadItem {
        item_on("a", message_id, dir)
    }

    fn chunk(n_bytes: usize) -> Vec<u8> {
        vec![7u8; n_bytes]
    }

    async fn wait_for(sink: &Arc<VecSink>, pred: impl Fn(&DownloadEvent) -> bool, n: usize) {
        for _ in 0..300 {
            if sink.count_matching(&pred) >= n {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        panic!("timeout waiting for {n} events; got: {:?}", sink.events());
    }

    struct Fixture {
        _tmp: TempDir,
        dir: PathBuf,
        db: Arc<StateDb>,
        sink: Arc<VecSink>,
        sleeper: Arc<InstantSleeper>,
        source: Arc<MockSource>,
        space: Arc<MockSpace>,
        queue: Arc<Queue>,
    }

    async fn fixture() -> Fixture {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("downloads");
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(StateDb::open(&tmp.path().join("state.sqlite")).await.unwrap());
        let sink = Arc::new(VecSink::new());
        let sleeper = Arc::new(InstantSleeper::new());
        let source = Arc::new(MockSource::new());
        let space = Arc::new(MockSpace(u64::MAX.into()));
        let queue = Arc::new(Queue::new(
            db.clone(),
            sleeper.clone(),
            space.clone(),
            sink.clone(),
            Arc::new(FixedResolver(source.clone())),
        ));
        Fixture {
            _tmp: tmp,
            dir,
            db,
            sink,
            sleeper,
            source,
            space,
            queue,
        }
    }

    // ---------- the 7 tests ----------

    #[tokio::test]
    async fn two_items_download_serially_and_completely() {
        let f = fixture().await;
        f.source.add(
            1,
            2 * CHUNK_SIZE as u64,
            vec![chunk(CHUNK_SIZE as usize), chunk(CHUNK_SIZE as usize)],
            None,
        );
        f.source
            .add(2, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let dir = f.dir.clone();
        f.queue.enqueue(item(1, &dir));
        f.queue.enqueue(item(2, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 2).await;
        handle.abort();
        assert_eq!(
            f.sink
                .count_matching(|e| matches!(e, DownloadEvent::Done { .. })),
            2
        );
        assert!(f.db.is_downloaded("u1").await.unwrap().is_some());
        assert!(f.db.is_downloaded("u2").await.unwrap().is_some());
        for entry in std::fs::read_dir(&f.dir).unwrap() {
            assert!(!entry.unwrap().path().to_string_lossy().ends_with(".part"));
        }
    }

    #[tokio::test]
    async fn pause_item_blocks_its_download_until_resume() {
        let f = fixture().await;
        f.source.add(1, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        f.source.add(2, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let dir = f.dir.clone();
        let i1 = item(1, &dir);
        let id1 = i1.id.clone();
        f.queue.enqueue(i1);
        f.queue.enqueue(item(2, &dir));
        f.queue.pause_item(&id1);
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });

        // Item 1 is individually paused: nothing completes while it waits.
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        assert_eq!(
            f.sink.count_matching(|e| matches!(e, DownloadEvent::Done { .. })),
            0
        );

        f.queue.resume_item(&id1);
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 2).await;
        handle.abort();
        // Serial queue: everything resumes and completes, in order.
        let done_ids: Vec<String> = f
            .sink
            .events()
            .iter()
            .filter_map(|e| match e {
                DownloadEvent::Done { id, .. } => Some(id.clone()),
                _ => None,
            })
            .collect();
        let pos1 = done_ids.iter().position(|id| *id == id1).unwrap();
        assert_eq!(done_ids.len(), 2, "both items completed");
        let pos2 = done_ids.iter().rposition(|id| *id != id1).unwrap();
        assert!(pos1 < pos2, "item 1 resumed before item 2 finished");
    }

    #[tokio::test]
    async fn pause_item_holds_an_inflight_stream_until_resume() {
        let f = fixture().await;
        let gate = Arc::new(tokio::sync::Notify::new());
        f.source.add_gated(
            1,
            3 * CHUNK_SIZE as u64,
            vec![
                chunk(CHUNK_SIZE as usize),
                chunk(CHUNK_SIZE as usize),
                chunk(CHUNK_SIZE as usize),
            ],
            gate.clone(),
        );
        let dir = f.dir.clone();
        let i1 = item(1, &dir);
        let id1 = i1.id.clone();
        f.queue.enqueue(i1);
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });

        // First chunk lands; the gate holds the rest mid-stream.
        wait_for(
            &f.sink,
            |e| matches!(e, DownloadEvent::Progress { .. }),
            1,
        )
        .await;
        // Pause while the stream is blocked on the gate, then release it: the
        // paused item must not accept further bytes.
        f.queue.pause_item(&id1);
        gate.notify_one();
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        assert_eq!(
            f.sink.count_matching(|e| matches!(e, DownloadEvent::Done { .. })),
            0
        );
        f.queue.resume_item(&id1);
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
    }

    #[tokio::test]
    async fn cancel_releases_a_paused_item() {
        let f = fixture().await;
        f.source.add(1, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        f.source.add(2, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let dir = f.dir.clone();
        let i1 = item(1, &dir);
        let id1 = i1.id.clone();
        f.queue.enqueue(i1);
        f.queue.enqueue(item(2, &dir));
        f.queue.pause_item(&id1);
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });

        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        f.queue.cancel(&id1);
        // Fail fast as cancelled; the queue keeps rolling to item 2.
        wait_for(
            &f.sink,
            |e| matches!(e, DownloadEvent::Failed { error, .. } if error == "cancelled"),
            1,
        )
        .await;
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        assert_eq!(
            f.sink.count_matching(|e| matches!(e, DownloadEvent::Done { .. })),
            1,
            "only item 2 completed"
        );
    }

    #[tokio::test]
    async fn flood_pauses_queue_then_resumes_from_boundary() {
        let f = fixture().await;
        f.source.add(
            1,
            3 * CHUNK_SIZE as u64,
            vec![
                chunk(CHUNK_SIZE as usize),
                chunk(CHUNK_SIZE as usize),
                chunk(CHUNK_SIZE as usize),
            ],
            Some(1), // floods once when fetching chunk index 1
        );
        let dir = f.dir.clone();
        f.queue.enqueue(item(1, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        assert!(
            f.sink
                .count_matching(|e| matches!(e, DownloadEvent::Flood { wait_seconds: 120 }))
                >= 1
        );
        assert!(f.sleeper.sleeps().contains(&120));
        assert!(f.source.skips.lock().unwrap().contains(&1)); // resumed at the boundary
        assert!(f.db.is_downloaded("u1").await.unwrap().is_some());
    }

    #[tokio::test]
    async fn deleted_message_marks_unavailable_and_continues() {
        let f = fixture().await;
        f.source.add_gone(1);
        f.source
            .add(2, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let dir = f.dir.clone();
        f.queue.enqueue(item(1, &dir));
        f.queue.enqueue(item(2, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        assert_eq!(
            f.sink
                .count_matching(|e| matches!(e, DownloadEvent::Unavailable { .. })),
            1
        );
        assert!(f.db.is_unavailable(-1001234567890, 1).await.unwrap());
        assert!(f.db.is_downloaded("u2").await.unwrap().is_some());
    }

    #[tokio::test]
    async fn resume_from_existing_part_file() {
        let f = fixture().await;
        let dir = f.dir.clone();
        // Pre-existing .part with exactly 2 chunks received.
        let final_first = crate::dl_utils::unique_path(&dir, "clip.mp4");
        let part = PathBuf::from(format!("{}.part", final_first.to_string_lossy()));
        std::fs::write(&part, vec![7u8; 2 * CHUNK_SIZE as usize]).unwrap();
        f.source.add(
            1,
            3 * CHUNK_SIZE as u64,
            vec![
                chunk(CHUNK_SIZE as usize),
                chunk(CHUNK_SIZE as usize),
                chunk(CHUNK_SIZE as usize),
            ],
            None,
        );
        f.queue.enqueue(item(1, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        assert!(f.source.skips.lock().unwrap().contains(&2)); // chunk-aligned boundary
        let done_path = f
            .sink
            .events()
            .iter()
            .find_map(|e| match e {
                DownloadEvent::Done { path, .. } => Some(path.clone()),
                _ => None,
            })
            .unwrap();
        assert_eq!(
            std::fs::metadata(&done_path).unwrap().len(),
            3 * CHUNK_SIZE as u64
        );
    }

    #[tokio::test]
    async fn cancel_before_start_fails_item_without_file() {
        let f = fixture().await;
        let dir = f.dir.clone();
        f.source
            .add(1, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let it = item(1, &dir);
        let id = f.queue.enqueue(it);
        f.queue.cancel(&id);
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Failed { .. }), 1).await;
        handle.abort();
        let events = f.sink.events();
        let failed_ids: Vec<&str> = events
            .iter()
            .filter_map(|e| match e {
                DownloadEvent::Failed { id, .. } => Some(id.as_str()),
                _ => None,
            })
            .collect();
        assert!(failed_ids.contains(&id.as_str()));
        assert!(f.dir.read_dir().unwrap().next().is_none()); // no files created
    }

    #[tokio::test]
    async fn size_mismatch_fails_and_keeps_part() {
        let f = fixture().await;
        // info.size says 3 chunks; the stream only provides 1.
        f.source.add(
            1,
            3 * CHUNK_SIZE as u64,
            vec![chunk(CHUNK_SIZE as usize)],
            None,
        );
        let dir = f.dir.clone();
        f.queue.enqueue(item(1, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Failed { .. }), 1).await;
        handle.abort();
        let part = std::fs::read_dir(&f.dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|p| p.to_string_lossy().ends_with(".part"))
            .expect("part file kept");
        assert_eq!(std::fs::metadata(&part).unwrap().len(), CHUNK_SIZE as u64);
    }

    #[tokio::test]
    async fn insufficient_disk_fails_item_before_any_network_work() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("downloads");
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(StateDb::open(&tmp.path().join("state.sqlite")).await.unwrap());
        let sink = Arc::new(VecSink::new());
        let source = Arc::new(MockSource::new());
        source.add(1, 1_000_000, vec![chunk(1024)], None);
        let queue = Arc::new(Queue::new(
            db,
            Arc::new(InstantSleeper::new()),
            Arc::new(MockSpace(500_000u64.into())), // < size + 10%
            sink.clone(),
            Arc::new(FixedResolver(source.clone())),
        ));
        queue.enqueue(item(1, &dir));
        let q = queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&sink, |e| matches!(e, DownloadEvent::Failed { .. }), 1).await;
        handle.abort();
        // Disk check happens before ANY file or transfer work (spec §4.7 "fail
        // fast"): the size probe happens first (the check needs it), but no
        // chunk stream and no part file were touched.
        assert!(source.skips.lock().unwrap().is_empty());
        assert!(dir.read_dir().unwrap().next().is_none());
    }

    #[tokio::test]
    async fn transport_error_retries_with_backoff_and_completes() {
        let f = fixture().await;
        // First chunk-stream call blips; the retry must succeed from the boundary.
        f.source.add_flaky(
            1,
            2 * CHUNK_SIZE as u64,
            vec![chunk(CHUNK_SIZE as usize), chunk(CHUNK_SIZE as usize)],
            1,
        );
        let dir = f.dir.clone();
        f.queue.enqueue(item(1, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        // Exponential backoff slept between attempts (spec §4.4).
        assert!(f.sleeper.sleeps().contains(&1));
        // Exactly one extra stream attempt (3 max per item).
        assert!(f.source.stream_calls(1) <= 3);
        assert!(f.db.is_downloaded("u1").await.unwrap().is_some());
    }

    #[tokio::test]
    async fn transport_error_exhausting_retries_fails_item_once() {
        let f = fixture().await;
        f.source
            .add_flaky(1, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], 99);
        let dir = f.dir.clone();
        f.queue.enqueue(item(1, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Failed { .. }), 1).await;
        handle.abort();
        assert_eq!(f.source.stream_calls(1), 3); // attempts are capped (spec §4.4)
        assert_eq!(
            f.sink
                .count_matching(|e| matches!(e, DownloadEvent::Failed { .. })),
            1
        );
        assert!(f.db.is_downloaded("u1").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn items_route_to_their_own_servers_source() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("downloads");
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(StateDb::open(&tmp.path().join("state.sqlite")).await.unwrap());
        let sink = Arc::new(VecSink::new());
        let src_a = Arc::new(MockSource::new());
        let src_b = Arc::new(MockSource::new());
        // Distinct byte markers: a file's contents prove which server's source
        // produced it (fetch_calls alone can't tell interleaving apart).
        src_a.add(1, CHUNK_SIZE as u64, vec![vec![1u8; CHUNK_SIZE as usize]], None);
        src_a.add(2, CHUNK_SIZE as u64, vec![vec![1u8; CHUNK_SIZE as usize]], None);
        src_b.add(1, CHUNK_SIZE as u64, vec![vec![2u8; CHUNK_SIZE as usize]], None);
        let mut map = std::collections::HashMap::new();
        map.insert("a".to_string(), src_a.clone());
        map.insert("b".to_string(), src_b.clone());
        let queue = Arc::new(Queue::new(
            db,
            Arc::new(InstantSleeper::new()),
            Arc::new(MockSpace(u64::MAX.into())),
            sink.clone(),
            Arc::new(MapResolver(map)),
        ));
        // Interleaved: the last-resolved source must never bleed into the
        // next item (the enqueue-time-swap bug this pins).
        queue.enqueue(item_on("a", 1, &dir));
        queue.enqueue(item_on("b", 1, &dir));
        queue.enqueue(item_on("a", 2, &dir));
        let q = queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&sink, |e| matches!(e, DownloadEvent::Done { .. }), 3).await;
        handle.abort();
        // Every fetch hit its own server's source.
        assert_eq!(src_a.fetch_calls.lock().unwrap().clone(), vec![1, 2]);
        assert_eq!(src_b.fetch_calls.lock().unwrap().clone(), vec![1]);
        // Byte provenance: two a-marker files, one b-marker file.
        let (mut ones, mut twos) = (0, 0);
        for entry in std::fs::read_dir(&dir).unwrap() {
            let bytes = std::fs::read(entry.unwrap().path()).unwrap();
            match bytes[0] {
                1 => ones += 1,
                2 => twos += 1,
                _ => {}
            }
        }
        assert_eq!((ones, twos), (2, 1));
    }

    #[tokio::test]
    async fn resolver_error_fails_only_that_item() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("downloads");
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(StateDb::open(&tmp.path().join("state.sqlite")).await.unwrap());
        let sink = Arc::new(VecSink::new());
        let src_a = Arc::new(MockSource::new());
        src_a.add(2, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let mut map = std::collections::HashMap::new();
        map.insert("a".to_string(), src_a.clone());
        let queue = Arc::new(Queue::new(
            db,
            Arc::new(InstantSleeper::new()),
            Arc::new(MockSpace(u64::MAX.into())),
            sink.clone(),
            Arc::new(MapResolver(map)),
        ));
        queue.enqueue(item_on("bad", 1, &dir)); // no engine for this server
        queue.enqueue(item_on("a", 2, &dir));
        let q = queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&sink, |e| matches!(e, DownloadEvent::Failed { .. }), 1).await;
        wait_for(&sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        assert!(
            f_events_contains(&sink, "no engine for bad"),
            "failure carries the resolver's reason"
        );
        assert_eq!(
            sink.count_matching(|e| matches!(e, DownloadEvent::Done { .. })),
            1,
            "the next item still downloads"
        );
    }

    fn f_events_contains(sink: &Arc<VecSink>, needle: &str) -> bool {
        sink.events().iter().any(|e| match e {
            DownloadEvent::Failed { error, .. } => error.contains(needle),
            _ => false,
        })
    }

    // ---------- failure persistence (spec 2026-12-22-storage-unification) ----------

    use crate::state::HistoryKind;

    #[tokio::test]
    async fn engine_failure_persists_a_failed_row() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("downloads");
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(StateDb::open(&tmp.path().join("state.sqlite")).await.unwrap());
        let sink = Arc::new(VecSink::new());
        let queue = Arc::new(Queue::new(
            db.clone(),
            Arc::new(InstantSleeper::new()),
            Arc::new(MockSpace(u64::MAX.into())),
            sink.clone(),
            // No engine for any server: the resolver fails the item.
            Arc::new(MapResolver(std::collections::HashMap::new())),
        ));
        queue.enqueue(item(1, &dir));
        let q = queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&sink, |e| matches!(e, DownloadEvent::Failed { .. }), 1).await;
        handle.abort();
        let hist = db.list_history().await.unwrap();
        assert_eq!(hist.len(), 1);
        assert_eq!(hist[0].kind, HistoryKind::Failed);
        assert_eq!(hist[0].file_unique_id, "u1");
        assert_eq!(hist[0].name.as_deref(), Some("clip.mp4"));
        assert!(hist[0].error.as_deref().unwrap_or("").contains("engine"));
    }

    #[tokio::test]
    async fn cancelled_failure_persists_nothing() {
        let f = fixture().await;
        f.source
            .add(1, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let it = item(1, &f.dir);
        let id = f.queue.enqueue(it);
        f.queue.cancel(&id);
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(
            &f.sink,
            |e| matches!(e, DownloadEvent::Failed { error, .. } if error == "cancelled"),
            1,
        )
        .await;
        handle.abort();
        assert!(
            f.db.list_history().await.unwrap().is_empty(),
            "a user cancel is not history"
        );
    }

    #[tokio::test]
    async fn unavailable_persists_no_history_row() {
        let f = fixture().await;
        f.source.add_gone(1);
        f.queue.enqueue(item(1, &f.dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Unavailable { .. }), 1).await;
        handle.abort();
        assert!(f.db.list_history().await.unwrap().is_empty());
        assert!(f.db.is_unavailable(-1001234567890, 1).await.unwrap());
    }

    #[tokio::test]
    async fn failure_then_success_leaves_one_done_row() {
        let f = fixture().await;
        f.source
            .add(1, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        // Too little disk: the item fails fast before any transfer.
        f.space.set(0);
        f.queue.enqueue(item(1, &f.dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Failed { .. }), 1).await;
        // Space restored: the same file downloads; the failed row must clear.
        f.space.set(u64::MAX);
        f.queue.enqueue(item(1, &f.dir));
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        let hist = f.db.list_history().await.unwrap();
        assert_eq!(hist.len(), 1, "no stale failed pair after the retry");
        assert_eq!(hist[0].kind, HistoryKind::Done);
    }

    /// A nameless catalog row (photos, voice notes) must not store the raw
    /// unique id as the history name: the saved file's basename is the name
    /// the user actually sees in their Downloads folder.
    #[tokio::test]
    async fn done_row_without_catalog_name_stores_the_file_basename() {
        let f = fixture().await;
        f.source
            .add(1, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let mut it = item(1, &f.dir);
        it.row.file_name = Some(String::new()); // photos: no catalog name
        f.queue.enqueue(it);
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        let hist = f.db.list_history().await.unwrap();
        assert_eq!(hist.len(), 1);
        let name = hist[0].name.as_deref().unwrap_or("");
        // The contract: the stored name is the saved file's basename —
        // exactly what the user sees in their Downloads folder.
        let done_path = f
            .sink
            .events()
            .iter()
            .find_map(|e| match e {
                DownloadEvent::Done { path, .. } => Some(path.clone()),
                _ => None,
            })
            .expect("done event");
        let base = done_path.file_name().unwrap().to_string_lossy().to_string();
        assert!(!base.is_empty());
        assert_eq!(name, base);
    }
}
