# Telegram Media Archiver — Desktop App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Tauri desktop app that lists the team's Telegram media catalog from the Vercel API and downloads files at full size (up to ~4 GB) over MTProto, authenticated as the bot.

**Architecture:** One Tauri process: React webview is pure presentation over Tauri commands/events; **all** network I/O, secrets, and the grammers MTProto engine live in the Rust core. Downloads are a serial queue streaming chunks to `.part` files, with injectable sleeper/source traits so flood-waits and interrupted downloads are testable without Telegram.

**Tech Stack:** Tauri 2 (React + Vite + TS template), Rust: `grammers-client`/`grammers-session` 0.12 (repo now on Codeberg; GitHub is archived), tokio, reqwest (rustls), rusqlite (bundled), serde, thiserror, async-trait, futures; vitest for the webview.

**Spec:** `docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md` — §3.2/§3.3 API contracts (incl. the `webhook_secret` field added during planning), §4 MTProto flow & edge cases, §5.3 secret handling. Read both the plan and the spec.

**Prerequisite:** the monorepo scaffold from the **Server Bot plan, Task 1** (pnpm workspaces, `.gitignore`, git repo). If that plan hasn't run, run its Task 1 first. Tasks 1–2 and 12 below are **owner-gated** (need real Telegram credentials, which don't exist yet — see spec §5.5).

## Global Constraints

- Every `chat_id`/`message_id`/`file_size` fits in i64; Bot API `chat_id` → MTProto peer mapping is pinned in Task 8 (the classic −100-prefix strip) and unit-tested.
- grammers 0.12 API facts (researched, confirmed): `bot_sign_in(token, api_hash)`; `grammers_session::storages::Sqlite`; `SenderPool` → destructure → `Client::new(handle)`, runner spawned on tokio; `get_messages_by_id(peer, &[i32]) -> Vec<Option<Message>>`; `iter_download(…) → DownloadIter` with `chunk_size(4KiB..=512KiB)`, `skip_chunks(n)`; flood-wait = `InvocationError::Rpc { code: 420, value: Some(secs) }`; `FILE_MIGRATE`/DC reconnect handled inside grammers — do not re-implement.
- Download rules: concurrency **1**; chunk size `524_288` (512 KiB); write to `<dir>/<safe_name>.part`, `fsync` + atomic rename only after total bytes verified; resume from `.part` length via `skip_chunks(received / chunk_size)`; pre-allocate fresh downloads with `set_len(total)`.
- Progress events: emit when ≥ 250 ms elapsed **or** ≥ 1% of total since last emit.
- Flood handling: wait ≤ 3600 s → pause queue, emit event, sleep, resume; > 3600 s → park queue (user must resume).
- Filename hygiene: strip path separators/control chars, leading dots, cap length — pinned in Task 7; never overwrite existing files (` (n)` numbering).
- Secrets: session dir `0700`, settings file `0600` (unix); the webview never sees the bearer key or any Telegram credential; never log secrets.
- The server API contract is **additive-only**; this app must tolerate unknown extra fields in responses (serde: use `#[serde(default)]` on nullable fields; unknown fields are ignored by default).
- Every task ends with `cargo test` (or `pnpm --filter desktop exec vitest run` for UI helpers) passing and a conventional commit. Rust tests run in `apps/desktop/src-tauri`.

## Review Focus

The failure modes most likely to bite a person using this app; each pinned by a test in its owning task:

1. Malicious/ugly `file_name` (`../../x`, absolute paths, `\0`, empty) → sanitized to a safe name, never escapes the target dir → Task 7.
2. Bot-API `chat_id` → MTProto peer mapping (−100 prefix for supergroups, plain negative for basic groups, positive = user) → a wrong guess fails *every* download → Task 8 unit tests.
3. `FloodWait` mid-download → queue pauses with event + countdown, sleeps via injectable sleeper, resumes; no busy retry loop → Task 9.
4. Message deleted after ingest → `get_messages_by_id` returns `None` → local `unavailable` mark (persisted), queue continues to next item → Tasks 6 + 9.
5. Interrupted 4 GB download → resumed at the exact chunk boundary from the `.part` file; final rename only when bytes match total → Tasks 7 + 9.
6. Corrupt/missing session file → deleted + silent re-auth on next launch, no crash → Task 8.

## File Structure

```
apps/desktop/
├─ src/                          # React webview
│  ├─ components/
│  │  ├─ CatalogList.tsx         # Task 10 (list + album cards)
│  │  ├─ SearchBar.tsx           # Task 10
│  │  ├─ MediaTypeFilter.tsx     # Task 10
│  │  ├─ QueuePanel.tsx          # Task 11 (progress, flood banner, controls)
│  │  ├─ SettingsScreen.tsx      # Task 11
│  │  └─ FirstRunGate.tsx        # Task 11
│  ├─ lib/
│  │  ├─ tauri.ts                # typed invoke/listen wrappers
│  │  └─ format.ts               # formatBytes/formatDate/speedEta (pure)
│  └─ catalog.ts                 # groupAlbums (pure) + tests   # Task 10
├─ src/format.test.ts            # Task 11 tests for format.ts
├─ spike/                        # Task 2 — throwaway cargo bin, not part of the app
│  ├─ Cargo.toml
│  └─ src/main.rs
└─ src-tauri/
   ├─ Cargo.toml
   └─ src/
      ├─ main.rs                 # Task 3: builder + state wiring
      ├─ settings.rs              # Task 4: API base URL + bearer key (app-data, 0600)
      ├─ types.rs                 # Task 5: serde mirrors of the API contract
      ├─ api.rs                   # Task 5: ArchiveClient (reqwest)
      ├─ state.rs                 # Task 6: local SQLite (downloads + unavailable)
      ├─ dl_utils.rs              # Task 7: sanitize/unique_path/progress/flood/skip
      ├─ resolver.rs              # Task 8: chat_id → PeerRef (+ seeding fallback)
      ├─ session.rs               # Task 8: grammers session + bot auth
      ├─ source.rs                # Task 9: DownloadSource trait + GrammersSource
      ├─ downloader.rs            # Task 9: serial queue worker
      └─ commands.rs              # Task 9: #[tauri::command] surface
```

---

### Task 1: Guided setup with the owner ⚠️ OWNER-GATED

**Files:**
- Create: `apps/desktop/.env.desktop.local` (gitignored — `.env.desktop.local` is already in the root `.gitignore`)

No code. The spec (§5.5) says **none of the Telegram prerequisites exist yet**; this task creates them with the owner, in one sitting.

- [ ] **Step 1: BotFather** — `/newbot` (record `TELEGRAM_BOT_TOKEN`), then `/setprivacy` → **Disable** for that bot.
- [ ] **Step 2: my.telegram.org** — create an app under the owner's account; record `TELEGRAM_API_ID` (number) and `TELEGRAM_API_HASH`.
- [ ] **Step 3: Test group** — create a private group, add the bot, add the owner; send: a photo, a 2-photo album, and one video > 50 MB (e.g. any screen recording).
- [ ] **Step 4: Discover the chat id** — run `curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getUpdates"`; the media message's `chat.id` (negative, typically `-100…`) is `TEST_CHAT_ID`; the photo's `message_id` is `TEST_MESSAGE_ID`. Verify: response is `200` with `"ok":true` and the group message visible (privacy mode off).
- [ ] **Step 5: Write `.env.desktop.local`** — five names: `TELEGRAM_BOT_TOKEN=`, `TELEGRAM_API_ID=`, `TELEGRAM_API_HASH=`, `TEST_CHAT_ID=`, `TEST_MESSAGE_ID=`. Values only here and the owner's password manager; never in git.

---

### Task 2: Milestone-0 spike — fresh-session zero-hash fetch ⚠️ GATED ON TASK 1

**Files:**
- Create: `apps/desktop/spike/Cargo.toml`, `apps/desktop/spike/src/main.rs` (throwaway crate; its outcome decides Task 8's primary resolution path; delete the crate after Task 12)

This is the spec's §4.2 residual risk: no public end-to-end example of a fresh grammers bot session fetching by id with an ambient (zero-hash) peer ref. ~10 minutes settles it. A spike gets no tests — it stays throwaway.

- [ ] **Step 1: Create the crate** — `cd apps/desktop && cargo new spike --bin`; `Cargo.toml`: `grammers-client = "0.12"`, `grammers-session = "0.12"`, `tokio = { version = "1", features = ["full"] }`, `dotenvy = "0.15"`.

- [ ] **Step 2: Write `src/main.rs`** — read `.env.desktop.local`; open `SqliteSession::open("spike.session")`; `SenderPool::new(Arc::new(session), api_id)` → destructure `{ runner, updates: _, handle }` → `tokio::spawn(runner.run())` → `Client::new(handle)`; if `!client.is_authorized()` → `client.bot_sign_in(&token, &api_hash)`. Map `TEST_CHAT_ID` with the pinned Task-8 algorithm (channel: `-(id) - 1_000_000_000_000`; basic group: `-id`), then `session.peer_ref(peer_id)` else `peer_id.to_ambient_ref()`; `client.get_messages_by_id(&peer_ref, &[TEST_MESSAGE_ID as i32])`; print `Some` (message text/date) or `None`.

- [ ] **Step 3: Run it and record the outcome**

Run: `cargo run` (in `apps/desktop/spike`)
Expected: prints the test group's photo message. If it prints `Some` → ambient resolution is the confirmed primary path; if it errors `PEER_ID_INVALID` → the Task-8 seeding fallback becomes the required path for fresh installs. Record which in the commit message and in Task 8's implementation notes.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/spike && git commit -m "spike: verify fresh-bot-session ambient peer fetch (outcome: …)"
```

---

### Task 3: Tauri scaffold + dependencies

**Files:**
- Create: `apps/desktop/**` (create-tauri-app), `src-tauri/Cargo.toml` additions, `src-tauri/src/main.rs` (template, minimally touched)

**Interfaces:**
- Produces: runnable Tauri 2 app (React + Vite + TS, package name `desktop`) that later tasks extend; all Rust deps present.

- [ ] **Step 1: Scaffold**

Run (from `apps/`): `pnpm create tauri-app@latest desktop --template react-ts --manager pnpm --yes`
Then in `apps/desktop/src-tauri/tauri.conf.json` set `"identifier": "com.tgarchive.desktop"`.

- [ ] **Step 2: Add dependencies**

`apps/desktop/package.json`: `@tauri-apps/plugin-dialog`, devDeps `vitest`.
`src-tauri/Cargo.toml`: `tauri = { version = "2", features = [] }`, `tauri-plugin-dialog = "2"`, `tokio = { version = "1", features = ["full"] }`, `reqwest = { version = "0.12", default-features = false, features = ["rustls-tls", "json"] }`, `serde = { version = "1", features = ["derive"] }`, `serde_json = "1"`, `thiserror = "1"`, `rusqlite = { version = "0.32", features = ["bundled"] }`, `uuid = { version = "1", features = ["v4"] }`, `async-trait = "0.1"`, `futures = "0.3"`, `grammers-client = "0.12"`, `grammers-session = "0.12"`, `dirs = "5"`, `fs4 = "0.12"`; dev-deps: `tempfile = "3"`, `axum = "0.7"`.
Register the dialog plugin in `main.rs` (`tauri::Builder::default().plugin(tauri_plugin_dialog::init())`).

- [ ] **Step 3: Verify**

Run: `cargo check` (in `src-tauri`) and `pnpm --filter desktop exec vite build`
Expected: both exit 0.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop && git commit -m "feat(desktop): tauri 2 scaffold with engine dependencies"
```

---

### Task 4: `settings.rs` — API base URL + bearer key

**Files:**
- Create: `apps/desktop/src-tauri/src/settings.rs` (with `#[cfg(test)] mod tests`)

**Interfaces:**
- Produces:
  - `pub struct Settings { pub api_base_url: String, pub bearer_key: String }`
  - `impl Settings { pub fn validate(&self) -> Result<(), SettingsError> }` — `api_base_url` must parse as http/https URL with a host; `bearer_key` non-empty.
  - `pub fn settings_path(app_data: &Path) -> PathBuf` — `settings.json`
  - `pub fn load_settings(app_data: &Path) -> Result<Option<Settings>, SettingsError>` — `Ok(None)` when the file doesn't exist.
  - `pub fn save_settings(app_data: &Path, s: &Settings) -> Result<(), SettingsError>` — creates dir with `0700` (unix), file with `0600` (unix), JSON body.
  - `#[derive(thiserror::Error)] pub enum SettingsError` variants: `InvalidUrl`, `InvalidKey`, `Io(#[from] std::io::Error)`, `Serde(#[from] serde_json::Error)`.

- [ ] **Step 1: Write the failing tests**

1. `validate_rejects_garbage_url_and_empty_key` — `Settings { api_base_url: "not a url", bearer_key: "" }` → `Err`.
2. `validate_accepts_https_base_url` — `https://tg.example.com` + non-empty key → `Ok`.
3. `load_returns_none_when_file_missing` (tempdir).
4. `save_then_load_roundtrips` — save → load → fields equal; on unix assert metadata permissions are `0o600` for the file and `0o700` for the dir.
5. `corrupt_file_is_an_error_not_a_crash` — write `"{}"`… write invalid JSON → `load_settings` returns `Err(Serde)`.

- [ ] **Step 2: Run tests to verify they fail** — Run: `cargo test` in `src-tauri` → FAIL (module missing).

- [ ] **Step 3: Implement `settings.rs`**; declare `mod settings;` in `main.rs`. Unix permissions via `std::os::unix::fs::PermissionsExt` under `#[cfg(unix)]`.

- [ ] **Step 4: Run tests to verify they pass** — Run: `cargo test` → PASS.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): persisted settings with validation and tight permissions"
```

---

### Task 5: `types.rs` + `api.rs` — catalog client

**Files:**
- Create: `apps/desktop/src-tauri/src/types.rs`, `apps/desktop/src-tauri/src/api.rs` (tests in-file under `#[cfg(test)] mod tests`)

**Interfaces:**
- Produces (`types.rs` — serde mirrors of spec §3.2/§3.3; nullable fields are `Option<…>`; `chat_id: i64`, `message_id: i64`, `file_size: Option<i64>`, `file_unique_id: String`):
  - `pub struct MediaFileRow`, `pub struct Pagination { total: i64, limit: i32, offset: i32 }`, `pub struct FilesResponse { data: Vec<MediaFileRow>, pagination: Pagination }`
  - `pub struct TgConfig { pub api_id: i64, pub api_hash: String, pub bot_token: String, pub webhook_secret: String }`
  - `pub enum ApiError { Unauthorized, InvalidQuery(String), ConfigMissing, Server(String), Network(String) }` + `impl ApiError { pub fn from_status(status: u16, body: &str) -> ApiError }` (maps the §3 error envelope codes).
- Produces (`api.rs`):
  - `pub struct ArchiveClient { … }`; `impl ArchiveClient { pub fn new(base_url: &str, bearer: &str) -> Result<Self, ApiError> }` (rejects non-http(s), stores `Url`).
  - `pub struct ListParams { pub q: Option<String>, pub media_type: Option<String>, pub chat_id: Option<i64>, pub limit: i32, pub offset: i32 }` + `impl Default for ListParams` (`limit: 50, offset: 0`).
  - `pub async fn list_files(&self, p: &ListParams) -> Result<FilesResponse, ApiError>` — GET `<base>/api/files` with `Authorization: Bearer <key>`; serializes only `Some` params.
  - `pub async fn get_config(&self) -> Result<TgConfig, ApiError>` — GET `<base>/api/config`, same header.

- [ ] **Step 1: Write the failing tests** (tokio tests; spin an `axum` server on an ephemeral port; point `ArchiveClient::new` at it)

1. `parses_a_files_response` — serve the spec §3.2 example JSON (2 rows, `total: 1337`) → `list_files` returns 2 rows; assert `data[0].file_name == "design-review-12.mp4"` and `pagination.total == 1337`.
2. `sends_bearer_header_and_query_params` — server echoes headers+query back; assert `authorization == "Bearer k1"`, `media_type=video&q=review&limit=100&offset=50` round-trip.
3. `maps_401_to_unauthorized` — serve 401 envelope → `Err(ApiError::Unauthorized)`.
4. `maps_400_to_invalid_query` — serve 400 with code `invalid_query` → `Err(ApiError::InvalidQuery(_))`.
5. `maps_500_config_missing` — serve 500 with code `config_missing` on `/api/config` → `Err(ApiError::ConfigMissing)`.
6. `connection_refused_is_network_error` — point at `http://127.0.0.1:1` → `Err(ApiError::Network(_))`.

- [ ] **Step 2: Run tests to verify they fail** — `cargo test` → FAIL.

- [ ] **Step 3: Implement both files**; `mod types; mod api;` in `main.rs`.

- [ ] **Step 4: Run tests to verify they pass** — `cargo test` → PASS.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): archive API client with typed errors"
```

---

### Task 6: `state.rs` — local availability DB

**Files:**
- Create: `apps/desktop/src-tauri/src/state.rs` (tests in-file)

**Interfaces:**
- Produces:
  - `pub struct StateDb` wrapping `rusqlite::Connection` (not `Sync`-shared; one per command call via `Mutex`).
  - `StateDb::open(path: &Path) -> Result<Self, rusqlite::Error>` — runs `CREATE TABLE IF NOT EXISTS` for:
    ```sql
    downloads (file_unique_id TEXT PRIMARY KEY, chat_id INTEGER NOT NULL,
               message_id INTEGER NOT NULL, path TEXT NOT NULL, completed_at INTEGER NOT NULL)
    unavailable (chat_id INTEGER NOT NULL, message_id INTEGER NOT NULL,
                 detected_at INTEGER NOT NULL, PRIMARY KEY (chat_id, message_id))
    ```
  - `pub fn mark_downloaded(&self, file_unique_id: &str, chat_id: i64, message_id: i64, path: &str) -> rusqlite::Result<()>` (INSERT OR REPLACE)
  - `pub fn is_downloaded(&self, file_unique_id: &str) -> rusqlite::Result<Option<String>>` (the path)
  - `pub fn mark_unavailable(&self, chat_id: i64, message_id: i64) -> rusqlite::Result<()>` (INSERT OR IGNORE)
  - `pub fn is_unavailable(&self, chat_id: i64, message_id: i64) -> rusqlite::Result<bool>`
  - `pub fn db_path(app_data: &Path) -> PathBuf` — `state.sqlite`

- [ ] **Step 1: Write the failing tests**

1. `download_mark_and_query_roundtrip` — mark → `is_downloaded` returns the path; unknown id → `None`.
2. `download_replaces_on_same_unique_id` — mark twice same `file_unique_id` → one row, newest path.
3. `unavailable_roundtrip_and_persistence` — mark → reopen the same tempdir file → `is_unavailable == true`.
4. `unavailable_is_keyed_by_chat_and_message` — same message_id different chat → `false`.

- [ ] **Step 2: Run tests to verify they fail** — `cargo test` → FAIL.

- [ ] **Step 3: Implement `state.rs`**; `mod state;` in `main.rs`.

- [ ] **Step 4: Run tests to verify they pass** — `cargo test` → PASS.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): local download/unavailable state db"
```

---

### Task 7: `dl_utils.rs` — download pure functions

**Files:**
- Create: `apps/desktop/src-tauri/src/dl_utils.rs` (tests in-file)

**Interfaces:**
- Produces (all pure, all unit-tested — these are the parts of §4 a wrong guess would corrupt data):
  - `pub fn sanitize_filename(raw: &str, unique_id: &str) -> String` — rules, in order: replace `/`, `\`, `\0`, and control chars (code < 0x20 and 0x7F) with `_`; strip leading dots; trim; `.`/`..`/empty → `file_<unique_id>`; cap the result at 180 chars.
  - `pub fn unique_path(dir: &Path, name: &str) -> PathBuf` — if `<dir>/<name>` exists, `name (n)` before the extension, n = 1, 2, …; never overwrites.
  - `pub fn should_emit_progress(elapsed_ms: u64, delta_bytes: u64, total: u64) -> bool` — `elapsed_ms >= 250 || delta_bytes * 100 >= total`.
  - `pub enum FloodAction { Pause(i64), Park }`; `pub fn flood_action(seconds: i64) -> FloodAction` — `<= 3600` → `Pause(seconds)`, else `Park`.
  - `pub const CHUNK_SIZE: u32 = 524_288;`
  - `pub fn skip_count(received_bytes: u64) -> u32` — `(received_bytes / CHUNK_SIZE as u64) as u32`.

- [ ] **Step 1: Write the failing tests**

1. `sanitize_strips_traversal` — `"../../etc/passwd"` → `"___etc_passwd"` (no `/`), `"..\\evil"` → no `\`, `"."`/`""` → `file_<uid>`, `".hidden"` → `"hidden"`.
2. `sanitize_caps_300_char_names` — 300-char input → len ≤ 180.
3. `unique_path_numbers_collisions` — existing `a.txt` → `a (1).txt`, then `a (1).txt` existing → `a (2).txt`; absent name → plain path.
4. `progress_throttles` — `(0, 0, 1_000_000)` → false; `(249, 9_999, 1_000_000)` → false; `(250, 0, _)` → true; `(0, 10_000, 1_000_000)` → true (1%).
5. `flood_boundaries` — `flood_action(3600)` → `Pause(3600)`; `flood_action(3601)` → `Park`; `flood_action(0)` → `Pause(0)`.
6. `skip_count_math` — `0` → 0; `524_288` → 1; `1_500_000` → 2.

- [ ] **Step 2: Run tests to verify they fail** — `cargo test` → FAIL.

- [ ] **Step 3: Implement**; `mod dl_utils;` in `main.rs`.

- [ ] **Step 4: Run tests to verify they pass** — `cargo test` → PASS.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): download pure functions (sanitizers, throttle, flood, resume math)"
```

---

### Task 8: `resolver.rs` + `session.rs` — MTProto session, bot auth, chat resolution

**Files:**
- Create: `apps/desktop/src-tauri/src/resolver.rs`, `apps/desktop/src-tauri/src/session.rs` (tests in-file)

**Interfaces:**
- Produces (`resolver.rs`):
  - `pub fn peer_from_chat_id(chat_id: i64) -> PeerId` — **pinned mapping**: `chat_id <= -1_000_000_000_000` → channel/supergroup, id `(-chat_id) - 1_000_000_000_000`; `-1_000_000_000_000 < chat_id < 0` → basic group, id `-chat_id`; `chat_id > 0` → user. (Peer constructors from `grammers-session`/`grammers-client` re-exports — verify exact import path at implementation; the tests pin behavior, not imports.)
  - `pub enum Resolution { Cached(PeerRef), Ambient(PeerRef) }`
  - `pub fn resolve(session: &dyn SessionView, chat_id: i64) -> Resolution` — `session.peer_ref(peer_from_chat_id(chat_id))` → `Cached`, else `Ambient` via `PeerId::to_ambient_ref()` (zero access hash — spec §4.2, sanctioned for bots).
  - `pub trait SessionView: Send + Sync { fn peer_ref(&self, id: PeerId) -> Option<PeerRef>; }` (mirror of grammers' session trait so tests can mock it; the real `SqliteSession` implements it via a thin adapter).
  - `pub async fn seed_peer_via_webhook_toggle(cfg: &TgConfig, base_url: &str, client: &Client, chat_id: i64) -> Result<PeerRef, SessionError>` — the §4.2 scripted fallback: reqwest `POST api.telegram.org/bot<token>/deleteWebhook` → `stream_updates` until a message from `chat_id` arrives (60 s timeout) → auto-cache → re-register the webhook with `setWebhook(url = <base_url>/api/webhook, secret = cfg.webhook_secret, allowed_updates = ["message","edited_message","channel_post","edited_channel_post"], drop_pending_updates: false, max_connections: 40)`. Live-verified in Task 12 (or by a manual drill); unit tests cover only `peer_from_chat_id`/`resolve`.
- Produces (`session.rs`):
  - `pub fn session_path(app_data: &Path) -> PathBuf` — `session.sqlite`
  - `pub async fn open_or_create(path: &Path) -> Result<Arc<SqliteSession>, SessionError>` — corrupt/unreadable file → remove it and reopen fresh (silent re-auth).
  - `pub async fn connect(api_id: i64, api_hash: &str, bot_token: &str, session: Arc<SqliteSession>) -> Result<Client, SessionError>` — `SenderPool::new(session, api_id)` → destructure → `tokio::spawn(runner.run())` → `Client::new(handle)`; `if !client.is_authorized()` → `client.bot_sign_in(bot_token, api_hash)`.
  - `#[derive(thiserror::Error)] pub enum SessionError { Auth(String), Io(#[from] std::io::Error), Rpc(String) }`

- [ ] **Step 1: Write the failing tests**

1. `supergroup_mapping_strips_100_prefix` — `peer_from_chat_id(-1001234567890)` equals `peer_from_chat_id` of channel id `1234567890` (assert via `PeerId` equality of the two constructions / `packed_type`).
2. `basic_group_and_user_mapping` — `-42` → basic group `42`; `42` → user `42`.
3. `resolve_prefers_cache_and_falls_back_to_ambient` — mock `SessionView`: cache hit → `Resolution::Cached`; miss → `Ambient`.
4. `open_or_create_recovers_from_corrupt_file` — tempdir + garbage bytes at `session.sqlite` → `open_or_create` succeeds (file replaced).
5. `session_path_and_settings_paths_live_in_app_data` — `session_path` ends `session.sqlite`.

- [ ] **Step 2: Run tests to verify they fail** — `cargo test` → FAIL.

- [ ] **Step 3: Implement both files**; `mod resolver; mod session;` in `main.rs`. If the Task-2 spike reported ambient failure, wire `seed_peer_via_webhook_toggle` into the resolve path (fetch config → toggle → retry once); otherwise implement it but call it only on `PEER_ID_INVALID`.

- [ ] **Step 4: Run tests to verify they pass** — `cargo test` → PASS.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): grammers session boot and chat resolution"
```

---

### Task 9: `source.rs` + `downloader.rs` + `commands.rs` — the download engine

**Files:**
- Create: `apps/desktop/src-tauri/src/source.rs`, `apps/desktop/src-tauri/src/downloader.rs`, `apps/desktop/src-tauri/src/commands.rs`; modify `main.rs` (state management + spawn queue)

**Interfaces:**
- Produces (`source.rs`):
  ```rust
  pub struct SourceMedia { pub size: u64, pub file_name: Option<String> }
  #[derive(thiserror::Error, Debug)]
  pub enum SourceError {
    #[error("flood wait {0}s")] FloodWait(i64),
    #[error("message gone")] MessageGone,
    #[error("{0}")] Transport(String),
  }
  #[async_trait]
  pub trait DownloadSource: Send + Sync {
    async fn fetch_message(&self, chat_id: i64, message_id: i64) -> Result<Option<SourceMedia>, SourceError>;
    fn chunk_stream<'a>(&'a self, media: &'a SourceMedia, skip: u32)
      -> Pin<Box<dyn Stream<Item = Result<Vec<u8>, SourceError>> + Send + 'a>>;
  }
  ```
  `GrammersSource { client: Client, session_view: Arc<dyn SessionView> }` implements it: resolve → `get_messages_by_id(peer, &[message_id as i32])`; `None` or no media → `Ok(None)`/`MessageGone`; media size + document `file_name` → `SourceMedia`; `chunk_stream` = `iter_download(&media_ref).chunk_size(CHUNK_SIZE).skip_chunks(skip)`, mapping `InvocationError::Rpc { code: 420, value: Some(s) }` → `FloodWait(s)`, other errors → `Transport`.
- Produces (`downloader.rs`):
  ```rust
  pub struct DownloadItem { pub id: String, pub row: MediaFileRow, pub dir: PathBuf } // id = uuid v4
  pub enum DownloadEvent {
    Progress { id: String, file_unique_id: String, bytes: u64, total: u64 },
    Flood { wait_seconds: i64 },
    Done { id: String, path: PathBuf },
    Failed { id: String, error: String },
    Unavailable { id: String },
  }
  pub trait EventSink: Send + Sync { fn emit(&self, e: &DownloadEvent); }        // impl wraps tauri Emitter
  pub trait Sleeper: Send + Sync { fn sleep<'a>(&'a self, secs: u64) -> Pin<Box<dyn Future<Output = ()> + Send + 'a>>; } // tokio impl + Instant impl for tests
  pub trait SpaceProbe: Send + Sync { fn free_bytes(&self, dir: &Path) -> u64; } // real impl wraps fs4; tests mock it
  pub struct Queue { … }
  impl Queue {
    pub fn new(source: Arc<dyn DownloadSource>, state: StateDb, sleeper: Arc<dyn Sleeper>,
               space: Arc<dyn SpaceProbe>, sink: Arc<dyn EventSink>) -> Self;
    pub fn enqueue(&self, item: DownloadItem) -> String;
    pub fn pause_all(&self); pub fn resume_all(&self); pub fn cancel(&self, id: &str);
    pub async fn run(self);   // single worker: mpsc receiver, concurrency 1
  }
  ```
  Worker algorithm per item: `fetch_message` → `Err(FloodWait(s))` → `flood_action(s)`; `Pause(s)` → emit `Flood`, `sleeper.sleep(s)`, retry item; `Park` → emit `Flood`, park queue (no retry until user resumes) → `Ok(None)`/`MessageGone` → `state.mark_unavailable` + emit `Unavailable` → `Ok(media)` → **disk check first: `space.free_bytes(dir) >= media.size + media.size/10` else emit `Failed { error: "not enough free disk space" }` and move to the next item** → `sanitize_filename(row.file_name.unwrap_or_default(), row.file_unique_id)` → `unique_path(dir, name)` → `.part` path: if it exists, `skip_count(len)` + seek to `len`; else create + `set_len(media.size)` → stream chunks, write, `should_emit_progress`-gated `Progress` events → after stream: `received == media.size`? → `sync_all` + rename to final path → `state.mark_downloaded` → emit `Done`; mismatch → truncate `.part` to `received`, emit `Failed`. `cancel` mid-item → stop writing, keep `.part`, emit `Failed` with `"cancelled"`.
- Produces (`commands.rs` — thin `#[tauri::command]` wrappers; state in `tauri::State<AppState>` where `AppState { settings: RwLock<Option<Settings>>, queue: Arc<Queue>, state_db: Mutex<StateDb> }`):
  - `save_settings(app, base_url: String, bearer_key: String) -> Result<(), String>`
  - `get_settings_view(app) -> Result<Value, String>` — `{ configured: bool, api_base_url: Option<String> }` — never echoes the key.
  - `test_connection(app, base_url: String, bearer_key: String) -> Result<(), String>` — `ArchiveClient::get_config()` → `Ok`/`Err(msg)`.
  - `load_catalog(app, params: ListParams) -> Result<Vec<CatalogRow>, String>` — `CatalogRow { row: MediaFileRow, downloaded: bool, unavailable: bool }` (state-db enrichment; album grouping is UI-side).
  - `enqueue_download(app, row: MediaFileRow, dir: String) -> Result<String, String>` (returns the item id)
  - `pause_downloads()`, `resume_downloads()`, `cancel_download(id: String)`.
  - Events emitted on channels `download://progress`, `download://flood`, `download://done`, `download://failed`, `download://unavailable` (EventSink impl maps the enum).
  - `main.rs` builds `Queue` with `GrammersSource` (lazily connected per run using `session::connect` + config from `/api/config`; if config fetch fails, enqueue returns an error string) and spawns `queue.run()` on `tauri::async_runtime::spawn`.

- [ ] **Step 1: Write the failing tests** (tokio; `MockSource` implementing `DownloadSource` with canned `SourceMedia { size, file_name }`, configurable chunk payloads and injectable `FloodWait`; `InstantSleeper` (records sleeps, returns immediately); `Vec<EventSink>` (collects events); tempdir `StateDb` + tempdir download dir)

1. `two_items_download_serially_and_completely` — 2 items × 3 chunks (1024 B each) → both `Done` with correct final sizes, no `.part` files remain, both recorded via `is_downloaded`.
2. `flood_pauses_queue_then_resumes` — item 1's stream yields one chunk then `FloodWait(120)` then remaining chunks; item 2 enqueued → assert `Flood { wait_seconds: 120 }` emitted, `InstantSleeper` recorded 120, item 2's `Done` arrives after item 1's, both complete.
3. `deleted_message_marks_unavailable_and_continues` — item 1 `fetch_message` → `Ok(None)` → `Unavailable` emitted, `state.is_unavailable(chat_id, message_id)` true, item 2 still completes.
4. `resume_from_existing_part_file` — pre-write a `.part` of `2 × CHUNK_SIZE` bytes → MockSource asserts `skip == 2`, stream continues, final file is exactly `size` bytes.
5. `cancel_leaves_part_file` — start 1 item, `cancel(id)` after first `Progress` → no `Done`, `.part` file exists.
6. `size_mismatch_fails_and_keeps_part` — stream ends early (bytes < size) → `Failed`, `.part` truncated to received bytes.
7. `insufficient_disk_fails_item_before_any_network_work` — mock `SpaceProbe` reports `size - 1` bytes free → `Failed` with the disk message, `MockSource::fetch_message` never called for that item, queue proceeds to the next.

- [ ] **Step 2: Run tests to verify they fail** — `cargo test` → FAIL.

- [ ] **Step 3: Implement all three files + `main.rs` wiring**

- [ ] **Step 4: Run tests to verify they pass** — `cargo test` → PASS (all suites: settings, api, state, dl_utils, resolver/session, downloader).

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop && git commit -m "feat(desktop): serial download queue with flood handling and resume"
```

---

### Task 10: UI — catalog, search, albums, download actions

**Files:**
- Create: `apps/desktop/src/lib/tauri.ts`, `apps/desktop/src/lib/format.ts`, `apps/desktop/src/catalog.ts`, `apps/desktop/src/catalog.test.ts`, `apps/desktop/src/components/{CatalogList,SearchBar,MediaTypeFilter}.tsx`; modify `App.tsx`

**Interfaces:**
- Consumes: commands from Task 9 (`load_catalog`, `enqueue_download`), `CatalogRow`, plugin-dialog folder picker.
- Produces:
  - `groupAlbums(rows: CatalogRow[]): AlbumGroup[]` — pure: `AlbumGroup = { rows: CatalogRow[], isAlbum: boolean }`; consecutive rows sharing non-null `row.media_group_id` become one group; order preserved; solo rows are `isAlbum: false`.
  - `formatBytes(n: number): string` (KiB/MiB/GiB, 1 decimal), `formatDate(iso: string): string` (locale date).
  - `src/lib/tauri.ts`: `typed invoke wrappers: loadCatalog(params)`, `enqueueDownload(row, dir)`, `openFolderDialog(): Promise<string | null>` (plugin-dialog), `listenProgress(cb)`, … — one thin module, no logic.

- [ ] **Step 1: Write the failing tests (`catalog.test.ts`)**

1. `groups_album_rows_and_keeps_order` — 3 rows sharing `media_group_id: "g1"` between 2 singles → `[single, album(3), single]` with `isAlbum` flags right.
2. `album_group_takes_caption_from_first_non_null` — helper `albumCaption(group)` returns the first non-null `caption` (rows often carry caption only on the first message).
3. `formatBytes` — `0 → "0 B"`, `524288 → "512 KiB"`, `486400000 → "463.9 MiB"` (assert the exact pattern; pick the implementation to match).

- [ ] **Step 2: Run tests to verify they fail** — Run: `pnpm --filter desktop exec vitest run` → FAIL.

- [ ] **Step 3: Implement helpers + components**

First: `pnpm --filter desktop add "@tgarchive/shared@workspace:*"` (the shared zod types feed `CatalogRow`'s TS mirror and the media-type chip list).

Components (builder's layout taste, pinned behavior): `SearchBar` (debounced `q` → reload), `MediaTypeFilter` (8 chips from the shared type list), `CatalogList` (renders `AlbumGroup`s; each row shows `file_name`, `formatBytes(file_size)`, `sender_name ?? "Anonymous"`, `formatDate(message_date)`, a ✓ badge when `downloaded`, a ⊘ badge when `unavailable`; "Download" button per row, "Download all N" per album group; first download click opens the folder dialog, then reuses the chosen dir for the session).

- [ ] **Step 4: Run tests + build to verify they pass**

Run: `pnpm --filter desktop exec vitest run && pnpm --filter desktop exec vite build`
Expected: PASS + exit 0.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop/src && git commit -m "feat(desktop): catalog ui with search, albums, and download actions"
```

---

### Task 11: UI — queue panel, settings, first run

**Files:**
- Create: `apps/desktop/src/components/{QueuePanel,SettingsScreen,FirstRunGate}.tsx`, `apps/desktop/src/lib/format.test.ts` additions

**Interfaces:**
- Consumes: events from Task 9 (`download://progress|flood|done|failed|unavailable`), commands `pause_downloads`/`resume_downloads`/`cancel_download`/`save_settings`/`get_settings_view`/`test_connection`.
- Produces: `speedEta(elapsedMs: number, bytes: number, total: number): { bps: number, etaSec: number | null }` (pure; `null` when `bps == 0`).

- [ ] **Step 1: Write the failing test**

`speedEta_computes_from_elapsed` — `(1000, 5000, 50000)` → `{ bps: 5000, etaSec: 9 }`; `(0, 0, 100)` → `etaSec: null`. (vitest, `format.test.ts`.)

- [ ] **Step 2: Run tests to verify they fail** — `pnpm --filter desktop exec vitest run` → FAIL.

- [ ] **Step 3: Implement the components**

Pinned behavior: `FirstRunGate` — if `get_settings_view().configured === false`, only `SettingsScreen` is reachable. `SettingsScreen` — base URL + key inputs, "Test connection" (calls `test_connection`, shows ✓/✗ + message), "Save". `QueuePanel` — active item name, progress bar (`bytes/total`), speed + ETA via `speedEta`, pause/resume/cancel buttons, and a flood banner showing the countdown from the last `download://flood` event; failed rows show the error; unavailable rows are excluded here (they surface as catalog badges).

- [ ] **Step 4: Run tests + build to verify they pass**

Run: `pnpm --filter desktop exec vitest run && pnpm --filter desktop exec vite build`
Expected: PASS + exit 0.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop/src && git commit -m "feat(desktop): queue panel, settings, and first-run flow"
```

---

### Task 12: End-to-end live verification ⚠️ OWNER-GATED (needs Task 1 credentials + deployed server-bot)

**Files:**
- Create: nothing (verification task; fixes discovered go through their owning task)

- [ ] **Step 1: Start the desktop app** — `pnpm --filter desktop tauri dev`. First run → `FirstRunGate` → settings screen. Enter the server base URL (deployed Vercel URL from server-bot Task 9, or `http://localhost:3000` against `pnpm --filter server dev`) + `DESKTOP_API_KEY` → "Test connection" → ✓. Verify: a `session.sqlite` file exists in the app-data dir, and `spike.session`-style auth succeeded without any phone/code prompt.

- [ ] **Step 2: Catalog renders the test group's media** — the photo, album (grouped as one card), and >50 MB video from Task 1 appear; sizes and sender names correct.

- [ ] **Step 3: Download the big video** — pick a folder, download. Verify: progress bar moves (≥1 event per second of wall clock), the file lands at the chosen path, byte count equals `file_size` from the row, no `.part` remains.

- [ ] **Step 4: Interrupt and resume** — start the video download, quit the app mid-transfer, relaunch, re-enqueue the same row. Verify: completes (`.part` existed → resumed; completion is fast/normal), final size still exact.

- [ ] **Step 5: Deleted message becomes unavailable** — delete the photo message in Telegram, attempt its download, restart the app. Verify: `unavailable` badge persists after the restart (state DB), the queue moved on, and the catalog row remains server-side (v1 has no writeback).

- [ ] **Step 6: Commit any fixes (through their owning tasks) and record evidence in the PR description.** Delete `apps/desktop/spike` (its findings live in Task 8's implementation notes).

---

### Task 13: Release build + runbook

**Files:**
- Create: `docs/runbook.md`; build artifacts (not committed)

- [ ] **Step 1: Build** — Run: `pnpm --filter desktop tauri build` → expect `apps/desktop/src-tauri/target/release/bundle/` to contain the `.app`/`.dmg` (macOS). Verify: the built app launches, settings persist across relaunch, one real download works from the built binary.

- [ ] **Step 2: Write `docs/runbook.md`** — sections: (a) team distribution: share the `.dmg`/`.exe` + `DESKTOP_API_KEY` via password manager only; (b) macOS first launch: Gatekeeper "unidentified developer" → right-click → Open (one-time, unsigned v1); (c) Windows first launch: SmartScreen → "More info" → "Run anyway" (build on a Windows machine for v1: `pnpm --filter desktop tauri build` there; no signing in v1 per spec §Constraints); (d) member offboarding: rotate `DESKTOP_API_KEY` + `TELEGRAM_BOT_TOKEN` in Vercel (spec §5.3), old installs fail closed at `/api/config`; (e) lost laptop: same rotation — a stale session file dies with the rotated token.

- [ ] **Step 3: Commit**

```bash
git add docs/runbook.md && git commit -m "docs: desktop distribution and secret-rotation runbook"
```
