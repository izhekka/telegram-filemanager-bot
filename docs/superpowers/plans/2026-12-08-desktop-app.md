# Telegram Media Archiver — Desktop App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Revision 2 (2026-12-08): flash-tuned.** Written for implementation by **glm-5.3-flash**
> subagents: every task is self-contained, grammers/Tauri-touching code and all test
> scaffolding appear in full (single authoritative version — no alternatives inline),
> steps are single actions with checks, and there is a strict escalation protocol.
> Where code is given, it is the requirement — not a suggestion.

**Goal:** A Tauri desktop app that lists the team's Telegram media catalog from the Vercel API and downloads files at full size (up to ~4 GB) over MTProto, authenticated as the bot.

**Architecture:** One Tauri process: the React webview is pure presentation over Tauri commands/events; ALL network I/O, secrets, and the grammers MTProto engine live in the Rust core. Downloads are a serial queue streaming chunks to `.part` files. Testability seams: `DownloadSource`, `Sleeper`, `SpaceProbe`, `EventSink`, `SessionView` are traits with mocks — the queue is fully unit-tested without Telegram.

**Tech Stack:** Tauri 2 (React + Vite + TS template), Rust: `grammers-client`/`grammers-session` 0.12 (repo on Codeberg; GitHub archived), tokio, reqwest (rustls), rusqlite (bundled), serde, thiserror, async-trait, futures; vitest for the webview.

**Spec:** `docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md` — §3.2/§3.3 API contracts, §4 MTProto flow & edge cases, §5.3 secret handling. Read both the plan and the spec.

**Prerequisite:** the monorepo scaffold from the **Server Bot plan, Task 1** (pnpm workspaces, `.gitignore` incl. `.env.desktop.local`, git repo). If that plan hasn't run, run its Task 1 first. Tasks 1–2 and 15 are **owner-gated** (real Telegram credentials, which don't exist yet — spec §5.5).

## Flash Executor Contract

Every implementer dispatch MUST carry this section verbatim. The implementer:

1. **Transcribes, doesn't design.** Where this plan gives code, copy it exactly (only the step's named adjustments). Where it gives a test, the code must make that exact test pass.
2. **Verifies every step.** Run the step's command (`cargo check` / `cargo test` / `pnpm …`); if output differs from expected, stop and fix before moving on. Never commit with failing tests or warnings.
3. **Never invents grammers/Tauri APIs.** Rust code touching grammers or Tauri is given in full, with a link to the authoritative example. If the real API differs (compile error), consult the linked example, adapt minimally, and note the adaptation in your report. If you cannot resolve it in 3 compile-fix attempts, report **BLOCKED** with the exact `cargo` error — do not guess, do not swap libraries, do not comment out functionality.
4. **Never adds dependencies** beyond those already in `Cargo.toml`/`package.json`. Never edit `Cargo.toml` to bump or downgrade a version.
5. **Builds nothing extra.** No files, refactorings, renames, or "improvements" beyond what a step names. YAGNI.
6. **Commits only at the task's commit step**, with the exact message given. Run `cargo fmt` on files you created before committing.

## Global Constraints

- Download rules (spec §4): concurrency **1**; chunk size `524_288` bytes (512 KiB); write to `<dir>/<safe_name>.part`, `sync_all` + atomic rename to the final path only after received bytes == expected size; resume from an existing `.part` at the last **chunk-aligned** boundary; pre-allocate fresh downloads with `set_len(size)`.
- Progress events: emit when ≥ 250 ms elapsed **or** ≥ 1% of total since the last emit.
- Flood-wait (spec §4.4): RPC 420 with seconds; wait ≤ 3600 s → pause queue + emit event + sleep (injectable) + resume; > 3600 s → park the queue until the user resumes.
- Filename hygiene (spec §4.1): never overwrite an existing file (` (n)` numbering); sanitize untrusted Telegram names (pinned in Task 7).
- Secrets (spec §5.3): the webview never receives the bearer key or any Telegram credential; session dir `0700`, settings file `0600` (unix); never log secrets.
- The server API contract is **additive-only**; serde structs tolerate unknown extra fields (serde ignores unknown keys by default) and use `#[serde(default)]` on nullable fields.
- `chat_id` mapping (pinned + unit-tested in Task 8): `chat_id <= -1_000_000_000_000` → channel/supergroup id `(-chat_id) - 1_000_000_000_000`; `-1_000_000_000_000 < chat_id < 0` → basic group id `-chat_id`; `chat_id > 0` → user id.
- Rust tests live in-file under `#[cfg(test)] mod tests;` and run with `cargo test` from `apps/desktop/src-tauri`. Every task ends with all tests passing + a conventional commit.
- Task order is a hard dependency chain; do not reorder.

## Review Focus

The failure modes most likely to bite a person using this app; each pinned by a test in its owning task:

1. Malicious/ugly `file_name` (`../../x`, `..\\evil`, `\0`, empty) → sanitized; never escapes the target dir → Task 7.
2. Bot-API `chat_id` → MTProto peer mapping — a wrong guess fails every download → Task 8.
3. `FloodWait` mid-download → queue pauses with event + countdown, sleeps via injectable sleeper, resumes from the exact chunk boundary; no busy retry loop → Task 11.
4. Message deleted after ingest → `fetch_size` returns `Ok(None)` → local `unavailable` mark (persisted), queue continues → Tasks 6 + 11.
5. Interrupted download → resumed at the chunk-aligned boundary from the `.part` file; final rename only when bytes match total → Tasks 7 + 11.
6. Corrupt/missing session file → deleted + silent re-auth on next launch, no crash → Task 9.

## File Structure

```
apps/desktop/
├─ src/                          # React webview
│  ├─ components/
│  │  ├─ CatalogList.tsx         # Task 13
│  │  ├─ SearchBar.tsx           # Task 13
│  │  ├─ MediaTypeFilter.tsx     # Task 13
│  │  ├─ QueuePanel.tsx          # Task 14
│  │  ├─ SettingsScreen.tsx      # Task 14
│  │  └─ FirstRunGate.tsx        # Task 14
│  ├─ lib/
│  │  ├─ tauri.ts                # Task 13 (typed invoke/listen wrappers)
│  │  ├─ format.ts               # Task 13 (speedEta added in Task 14)
│  │  └─ format.test.ts          # Task 14
│  └─ catalog.ts                 # Task 13 (groupAlbums, pure) + catalog.test.ts
├─ spike/                        # Task 2 — throwaway cargo bin; deleted in Task 15
│  ├─ Cargo.toml
│  └─ src/main.rs
└─ src-tauri/
   ├─ Cargo.toml                 # Task 3
   └─ src/
      ├─ main.rs                 # Task 12: builder, AppState, queue spawn
      ├─ settings.rs             # Task 4
      ├─ types.rs                # Task 5 (serde mirrors of the API contract)
      ├─ api.rs                  # Task 5 (ArchiveClient)
      ├─ state.rs                # Task 6 (local downloads/unavailable SQLite)
      ├─ dl_utils.rs             # Task 7 (sanitize, unique_path, progress, flood, resume math)
      ├─ resolver.rs             # Task 8 (chat_id → PeerId/PeerRef)
      ├─ session.rs              # Task 9 (grammers session, bot auth, seeding)
      ├─ source.rs               # Task 10 (DownloadSource trait + GrammersSource)
      ├─ downloader.rs           # Task 11 (serial queue; fully unit-tested via mocks)
      └─ commands.rs              # Task 12 (#[tauri::command] surface)
```

---

### Task 1: Guided setup with the owner ⚠️ OWNER-GATED

**Files:**
- Create: `apps/desktop/.env.desktop.local` (gitignored via server-plan Task 1)

No code. Spec §5.5: none of the Telegram prerequisites exist yet; this task creates them with the owner in one sitting.

- [ ] **Step 1: BotFather** — `/newbot` (record `TELEGRAM_BOT_TOKEN`), then `/setprivacy` → **Disable** for that bot.
- [ ] **Step 2: my.telegram.org** — create an app under the owner's account; record `TELEGRAM_API_ID` (number) and `TELEGRAM_API_HASH`.
- [ ] **Step 3: Test group** — create a private group, add the bot, add the owner; send: a photo, a 2-photo album, one video > 50 MB.
- [ ] **Step 4: Discover chat id + message id** — `curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getUpdates"`; the media message's `chat.id` (negative, typically `-100…`) is `TEST_CHAT_ID`; the photo's `message_id` is `TEST_MESSAGE_ID`. Verify: HTTP 200, `"ok":true`, the group message visible (privacy mode off).
- [ ] **Step 5: Write `.env.desktop.local`** — five names: `TELEGRAM_BOT_TOKEN=`, `TELEGRAM_API_ID=`, `TELEGRAM_API_HASH=`, `TEST_CHAT_ID=`, `TEST_MESSAGE_ID=`. Values live only here and the owner's password manager.

---

### Task 2: Milestone-0 spike — fresh-session zero-hash fetch ⚠️ GATED ON TASK 1

**Files:**
- Create: `apps/desktop/spike/Cargo.toml`, `apps/desktop/spike/src/main.rs` (throwaway crate; its validated code becomes the template for Task 9; delete in Task 15)

This settles spec §4.2's residual risk: no public end-to-end example of a fresh grammers bot session fetching by id with an ambient (zero-hash) peer ref. ~10 minutes with a real bot.

- [ ] **Step 1: Create the crate**

Run: `cd apps/desktop && cargo new spike --bin`
Then replace `spike/Cargo.toml` dependencies (exact):

```toml
[package]
name = "spike"
version = "0.0.0"
edition = "2021"

[dependencies]
grammers-client = "0.12"
grammers-session = "0.12"
tokio = { version = "1", features = ["full"] }
dotenvy = "0.15"
```

- [ ] **Step 2: Replace `spike/src/main.rs` (exact content)**

```rust
// Spike: fresh bot session -> ambient (zero-hash) peer -> get_messages_by_id.
// Validates spec §4.2. Throwaway; becomes the template for src-tauri session.rs.
// API reference: https://codeberg.org/Lonami/grammers/src/branch/master/grammers-client/examples/echo.rs
use std::sync::Arc;
use grammers_client::Client;
use grammers_client::sender::SenderPool;
use grammers_client::session::storages::Sqlite as SqliteSession;
use grammers_session::PeerId;

// Bot API chat_id -> MTProto PeerId (spec §4.2; same rule as src-tauri resolver.rs).
fn peer_id_from_chat_id(chat_id: i64) -> PeerId {
    if chat_id <= -1_000_000_000_000 {
        PeerId::Channel(-chat_id - 1_000_000_000_000)
    } else if chat_id < 0 {
        PeerId::Chat(-chat_id)
    } else {
        PeerId::User(chat_id)
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::from_path("../.env.desktop.local")?; // run from apps/desktop/spike
    let token = std::env::var("TELEGRAM_BOT_TOKEN")?;
    let api_id: i64 = std::env::var("TELEGRAM_API_ID")?.parse()?;
    let api_hash = std::env::var("TELEGRAM_API_HASH")?;
    let chat_id: i64 = std::env::var("TEST_CHAT_ID")?.parse()?;
    let message_id: i32 = std::env::var("TEST_MESSAGE_ID")?.parse()?;

    let session = Arc::new(SqliteSession::open("spike.session").await?);
    let pool = SenderPool::new(session.clone(), api_id).await?;
    let SenderPool { runner, updates: _updates, handle } = pool;
    tokio::spawn(runner.run());
    let client = Client::new(handle);

    if !client.is_authorized().await? {
        client.bot_sign_in(&token, &api_hash).await?;
        println!("signed in as bot");
    }

    let peer_id = peer_id_from_chat_id(chat_id);
    let is_ambient = session.peer_ref(peer_id).await.is_none();
    let peer_ref = session
        .peer_ref(peer_id)
        .await
        .unwrap_or_else(|| peer_id.to_ambient_ref());
    println!("peer: {}", if is_ambient { "ambient(0)" } else { "cached" });

    let messages = client.get_messages_by_id(peer_ref, &[message_id]).await?;
    match messages.into_iter().next().flatten() {
        Some(message) => {
            println!("SUCCESS: message id={} date={:?}", message.id(), message.date());
        }
        None => println!("RESULT: None (message not retrievable with ambient ref)"),
    }
    Ok(())
}
```

**Adaptation rule (contract #3):** if a grammers name here differs in 0.12 — e.g. the `SenderPool` destructure shape, the `storages::Sqlite` path, or `peer_ref` being async — open the echo.rs example link above, adapt minimally, and record the exact final call shapes in your report; Task 9 depends on them. Do not proceed past an unresolved compile error.

- [ ] **Step 3: Run it and record the outcome**

Run: `cargo run` (from `apps/desktop/spike`)
Expected: prints `SUCCESS: message id=<TEST_MESSAGE_ID> …` — either with `peer: ambient(0)` (zero-hash path confirmed: Task 8's primary path stands) or `peer: cached` (the session already knew the peer: seeding is the fresh-install path). If it prints `RESULT: None` or errors with `PEER_ID_INVALID`, the seeding fallback (Task 9) becomes the required path for fresh installs. Record which in the commit message and Task 9's notes.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/spike && git commit -m "spike: fresh-bot-session ambient peer fetch (outcome: <result>)"
```

---

### Task 3: Tauri scaffold + dependencies

**Files:**
- Create: `apps/desktop/**` (create-tauri-app); Modify: `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/src/main.rs` (plugin registration)

**Interfaces:**
- Produces: runnable Tauri 2 app (React + Vite + TS, package name `desktop`) that later tasks extend; all Rust deps present.

- [ ] **Step 1: Scaffold**

Run from `apps/`: `pnpm create tauri-app@latest desktop --template react-ts --manager pnpm --yes`
Then edit `apps/desktop/src-tauri/tauri.conf.json`: set `"identifier": "com.tgarchive.desktop"`.

- [ ] **Step 2: Add JS dependencies**

Run from `apps/desktop`: `pnpm add @tauri-apps/plugin-dialog && pnpm add -D vitest`
Add script to `apps/desktop/package.json`: `"test": "vitest run"`.

- [ ] **Step 3: Set `src-tauri/Cargo.toml` `[dependencies]` (exact)** — keep whatever create-tauri-app generated for `tauri`/`serde`/etc., and make the full set match:

```toml
[dependencies]
tauri = { version = "2", features = [] }
tauri-plugin-dialog = "2"
tokio = { version = "1", features = ["full"] }
reqwest = { version = "0.12", default-features = false, features = ["rustls-tls", "json"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
thiserror = "1"
rusqlite = { version = "0.32", features = ["bundled"] }
uuid = { version = "1", features = ["v4"] }
async-trait = "0.1"
futures = "0.3"
dirs = "5"
fs4 = "0.12"
grammers-client = "0.12"
grammers-session = "0.12"

[dev-dependencies]
tempfile = "3"
axum = "0.7"
```

- [ ] **Step 4: Register the dialog plugin in `src-tauri/src/main.rs`** — replace the builder line so it reads `.plugin(tauri_plugin_dialog::init())` (keep the rest of the template main).

- [ ] **Step 5: Verify**

Run: `cargo check` (from `apps/desktop/src-tauri`) and `pnpm --filter desktop exec vite build` (repo root)
Expected: both exit 0. (First `cargo check` downloads and builds all deps — several minutes is normal.)

- [ ] **Step 6: Commit**

```bash
git add apps/desktop && git commit -m "feat(desktop): tauri 2 scaffold with engine dependencies"
```

---

### Task 4: `settings.rs` — API base URL + bearer key

**Files:**
- Create: `apps/desktop/src-tauri/src/settings.rs`; Modify: `main.rs` (add `mod settings;`)

**Interfaces:**
- Produces: `Settings { api_base_url: String, bearer_key: String }`; `SettingsError { InvalidUrl, InvalidKey, Io, Serde }`; `Settings::validate()`; `settings_path(app_data) -> PathBuf` (`settings.json`); `load_settings(app_data) -> Result<Option<Settings>, SettingsError>` (`Ok(None)` if file missing); `save_settings(app_data, &Settings)` (dir `0700`, file `0600` on unix).

- [ ] **Step 1: Create `settings.rs` with this EXACT code (tests included)**

```rust
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct Settings {
    pub api_base_url: String,
    pub bearer_key: String,
}

#[derive(Debug, thiserror::Error)]
pub enum SettingsError {
    #[error("api_base_url must be an http(s) URL")]
    InvalidUrl,
    #[error("bearer_key must not be empty")]
    InvalidKey,
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Serde(#[from] serde_json::Error),
}

impl Settings {
    pub fn validate(&self) -> Result<(), SettingsError> {
        let base = self.api_base_url.trim();
        let scheme_ok = base.starts_with("http://") || base.starts_with("https://");
        let has_rest = base.trim_start_matches("http://").trim_start_matches("https://").len() > 0;
        if !scheme_ok || !has_rest {
            return Err(SettingsError::InvalidUrl);
        }
        if self.bearer_key.trim().is_empty() {
            return Err(SettingsError::InvalidKey);
        }
        Ok(())
    }
}

pub fn settings_path(app_data: &Path) -> PathBuf {
    app_data.join("settings.json")
}

pub fn load_settings(app_data: &Path) -> Result<Option<Settings>, SettingsError> {
    let path = settings_path(app_data);
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path)?;
    let s: Settings = serde_json::from_str(&raw)?;
    Ok(Some(s))
}

pub fn save_settings(app_data: &Path, s: &Settings) -> Result<(), SettingsError> {
    s.validate()?;
    fs::create_dir_all(app_data)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(app_data, fs::Permissions::from_mode(0o700))?;
    }
    let path = settings_path(app_data);
    fs::write(&path, serde_json::to_string_pretty(s)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn app_data() -> (TempDir, PathBuf) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("appdata");
        (dir, path)
    }

    #[test]
    fn validate_rejects_garbage_url_and_empty_key() {
        let s = Settings {
            api_base_url: "not a url".into(),
            bearer_key: "".into(),
        };
        assert!(matches!(s.validate(), Err(SettingsError::InvalidUrl | SettingsError::InvalidKey)));
    }

    #[test]
    fn validate_accepts_https_base_url() {
        let s = Settings {
            api_base_url: "https://tg.example.com".into(),
            bearer_key: "k".into(),
        };
        assert!(s.validate().is_ok());
    }

    #[test]
    fn load_returns_none_when_file_missing() {
        let (_t, dir) = app_data();
        assert!(load_settings(&dir).unwrap().is_none());
    }

    #[test]
    fn save_then_load_roundtrips() {
        let (_t, dir) = app_data();
        let s = Settings {
            api_base_url: "https://tg.example.com".into(),
            bearer_key: "key123".into(),
        };
        save_settings(&dir, &s).unwrap();
        let loaded = load_settings(&dir).unwrap().unwrap();
        assert_eq!(loaded.api_base_url, "https://tg.example.com");
        assert_eq!(loaded.bearer_key, "key123");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let meta = fs::metadata(settings_path(&dir)).unwrap();
            assert_eq!(meta.permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn corrupt_file_is_an_error_not_a_crash() {
        let (_t, dir) = app_data();
        fs::create_dir_all(&dir).unwrap();
        fs::write(settings_path(&dir), "{oops").unwrap();
        assert!(matches!(load_settings(&dir), Err(SettingsError::Serde(_))));
    }
}
```

- [ ] **Step 2: Register the module** — `main.rs`: add `mod settings;`

- [ ] **Step 3: Run tests**

Run: `cargo test` (from `apps/desktop/src-tauri`)
Expected: 5 tests PASS. If a test fails, fix `settings.rs` — not the test.

- [ ] **Step 4: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): persisted settings with validation and tight permissions"
```

---

### Task 5: `types.rs` + `api.rs` — catalog client

**Files:**
- Create: `apps/desktop/src-tauri/src/types.rs`, `apps/desktop/src-tauri/src/api.rs`; Modify: `main.rs` (`mod types; mod api;`)

**Interfaces:**
- Produces (`types.rs`): `MediaFileRow`, `Pagination`, `FilesResponse`, `TgConfig` (serde mirrors; `chat_id: i64`, `message_id: i64`), `ApiError { Unauthorized, InvalidQuery(String), ConfigMissing, Server(String), Network(String) }` with `ApiError::from_status(status: u16, body: &str) -> ApiError`.
- Produces (`api.rs`): `ArchiveClient::new(base_url: &str, bearer: &str) -> Result<Self, ApiError>`; `ListParams` (Default `limit: 50, offset: 0`) implementing `Display` (query building); `list_files(&self, &ListParams) -> Result<FilesResponse, ApiError>`; `get_config(&self) -> Result<TgConfig, ApiError>`.

- [ ] **Step 1: Create `types.rs` with this EXACT code**

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaFileRow {
    pub id: String,
    pub chat_id: i64,
    pub message_id: i64,
    pub media_type: String,
    pub file_unique_id: String,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub file_size: Option<i64>,
    #[serde(default)]
    pub media_group_id: Option<String>,
    #[serde(default)]
    pub sender_user_id: Option<i64>,
    #[serde(default)]
    pub sender_name: Option<String>,
    #[serde(default)]
    pub caption: Option<String>,
    pub message_date: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pagination {
    pub total: i64,
    pub limit: i32,
    pub offset: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilesResponse {
    pub data: Vec<MediaFileRow>,
    pub pagination: Pagination,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TgConfig {
    pub api_id: i64,
    pub api_hash: String,
    pub bot_token: String,
    pub webhook_secret: String,
}

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("unauthorized: bad or missing API key")]
    Unauthorized,
    #[error("invalid query: {0}")]
    InvalidQuery(String),
    #[error("server Telegram credentials are not configured")]
    ConfigMissing,
    #[error("server error: {0}")]
    Server(String),
    #[error("network error: {0}")]
    Network(String),
}

impl ApiError {
    pub fn from_status(status: u16, body: &str) -> ApiError {
        let parsed = serde_json::from_str::<serde_json::Value>(body).ok();
        let code = parsed
            .as_ref()
            .and_then(|v| v.get("error"))
            .and_then(|e| e.get("code"))
            .and_then(|c| c.as_str())
            .map(|s| s.to_string());
        let message = parsed
            .as_ref()
            .and_then(|v| v.get("error"))
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .unwrap_or("")
            .to_string();
        match (status, code.as_deref()) {
            (401, _) => ApiError::Unauthorized,
            (400, Some("invalid_query")) => ApiError::InvalidQuery(message),
            (500, Some("config_missing")) => ApiError::ConfigMissing,
            _ => ApiError::Server(format!("HTTP {status}: {body}")),
        }
    }
}
```

- [ ] **Step 2: Create `api.rs` with this EXACT code (tests included)**

```rust
use std::fmt;

use crate::types::{ApiError, FilesResponse, TgConfig};

pub struct ListParams {
    pub q: Option<String>,
    pub media_type: Option<String>,
    pub chat_id: Option<i64>,
    pub limit: i32,
    pub offset: i32,
}

impl Default for ListParams {
    fn default() -> Self {
        ListParams { q: None, media_type: None, chat_id: None, limit: 50, offset: 0 }
    }
}

impl fmt::Display for ListParams {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut parts: Vec<String> = Vec::new();
        if let Some(q) = &self.q {
            parts.push(format!("q={}", urlencode(q)));
        }
        if let Some(m) = &self.media_type {
            parts.push(format!("media_type={}", urlencode(m)));
        }
        if let Some(c) = self.chat_id {
            parts.push(format!("chat_id={c}"));
        }
        parts.push(format!("limit={}", self.limit));
        parts.push(format!("offset={}", self.offset));
        write!(f, "{}", parts.join("&"))
    }
}

fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(*b as char),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

pub struct ArchiveClient {
    base: String,
    bearer: String,
    http: reqwest::Client,
}

impl ArchiveClient {
    pub fn new(base_url: &str, bearer: &str) -> Result<Self, ApiError> {
        let trimmed = base_url.trim().trim_end_matches('/');
        if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
            return Err(ApiError::Network(format!("invalid base URL: {base_url}")));
        }
        Ok(ArchiveClient {
            base: trimmed.to_string(),
            bearer: bearer.to_string(),
            http: reqwest::Client::new(),
        })
    }

    async fn get_json<T: serde::de::DeserializeOwned>(&self, path_and_query: &str) -> Result<T, ApiError> {
        let url = format!("{}{}", self.base, path_and_query);
        let res = self
            .http
            .get(&url)
            .header("authorization", format!("Bearer {}", self.bearer))
            .send()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        let status = res.status().as_u16();
        let body = res.text().await.map_err(|e| ApiError::Network(e.to_string()))?;
        if !(200..300).contains(&status) {
            return Err(ApiError::from_status(status, &body));
        }
        serde_json::from_str(&body)
            .map_err(|e| ApiError::Server(format!("bad JSON from server: {e}")))
    }

    pub async fn list_files(&self, p: &ListParams) -> Result<FilesResponse, ApiError> {
        self.get_json(&format!("/api/files?{p}")).await
    }

    pub async fn get_config(&self) -> Result<TgConfig, ApiError> {
        self.get_json("/api/config").await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get as route_get;
    use axum::Router;

    async fn spawn_server(routes: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, routes).await.unwrap();
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn parses_a_files_response() {
        let row = serde_json::json!({
            "id": "0a1b2c3d-0000-4000-8000-000000000000",
            "chat_id": -1001234567890_i64,
            "message_id": 4821,
            "media_type": "video",
            "file_unique_id": "AQADUp8AAavI0Us",
            "file_name": "design-review-12.mp4",
            "mime_type": "video/mp4",
            "file_size": 486400000_i64,
            "media_group_id": "1327481290123",
            "sender_user_id": 987654321,
            "sender_name": "Yauheni",
            "caption": "Final cut — v2",
            "message_date": "2026-12-05T18:03:11.000Z",
            "created_at": "2026-12-05T18:03:12.400Z",
            "updated_at": "2026-12-05T18:03:12.400Z"
        });
        let routes = Router::new().route(
            "/api/files",
            route_get(move || async move {
                axum::Json(serde_json::json!({
                    "data": [row],
                    "pagination": { "total": 1337, "limit": 50, "offset": 0 }
                }))
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "k1").unwrap();
        let res = client.list_files(&ListParams::default()).await.unwrap();
        assert_eq!(res.data[0].file_name.as_deref(), Some("design-review-12.mp4"));
        assert_eq!(res.pagination.total, 1337);
    }

    #[tokio::test]
    async fn sends_bearer_header_and_builds_query() {
        // The server 401s unless the Authorization header is exactly "Bearer k1".
        let routes = Router::new().route(
            "/api/files",
            route_get(|req: axum::extract::Request| async move {
                let auth = req
                    .headers()
                    .get("authorization")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");
                if auth != "Bearer k1" {
                    return (
                        axum::http::StatusCode::UNAUTHORIZED,
                        axum::Json(serde_json::json!({
                            "error": { "code": "unauthorized", "message": "no" }
                        })),
                    );
                }
                axum::Json(serde_json::json!({
                    "data": [],
                    "pagination": { "total": 0, "limit": 100, "offset": 50 }
                }))
            }),
        );
        let base = spawn_server(routes).await;
        let p = ListParams {
            q: Some("review".into()),
            media_type: Some("video".into()),
            chat_id: Some(-1001234567890),
            limit: 100,
            offset: 50,
        };
        // Wrong key => 401 through the client (proves the header is sent).
        let bad = ArchiveClient::new(&base, "wrong").unwrap();
        assert!(matches!(bad.list_files(&p).await, Err(ApiError::Unauthorized)));
        // Right key => 200 through the client.
        let client = ArchiveClient::new(&base, "k1").unwrap();
        client.list_files(&p).await.unwrap();
        // Query building is pinned by Display.
        let qs = p.to_string();
        assert!(qs.contains("media_type=video"));
        assert!(qs.contains("q=review"));
        assert!(qs.contains("limit=100"));
        assert!(qs.contains("offset=50"));
        assert!(qs.contains("chat_id=-1001234567890"));
    }

    #[tokio::test]
    async fn maps_400_to_invalid_query() {
        let routes = Router::new().route(
            "/api/files",
            route_get(|| async {
                (
                    axum::http::StatusCode::BAD_REQUEST,
                    axum::Json(serde_json::json!({
                        "error": { "code": "invalid_query", "message": "media_type must be one of: x" }
                    })),
                )
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "k1").unwrap();
        match client.list_files(&ListParams::default()).await {
            Err(ApiError::InvalidQuery(msg)) => assert!(msg.contains("media_type")),
            other => panic!("expected InvalidQuery, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn maps_500_config_missing() {
        let routes = Router::new().route(
            "/api/config",
            route_get(|| async {
                (
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    axum::Json(serde_json::json!({
                        "error": { "code": "config_missing", "message": "Server Telegram credentials are not configured" }
                    })),
                )
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "k1").unwrap();
        match client.get_config().await {
            Err(ApiError::ConfigMissing) => {}
            other => panic!("expected ConfigMissing, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn connection_refused_is_network_error() {
        let client = ArchiveClient::new("http://127.0.0.1:1", "k1").unwrap();
        match client.get_config().await {
            Err(ApiError::Network(_)) => {}
            other => panic!("expected Network, got {other:?}"),
        }
    }
}
```

- [ ] **Step 3: Register modules** — `main.rs`: `mod types; mod api;`

- [ ] **Step 4: Run tests**

Run: `cargo test`
Expected: 5 api tests + 5 settings tests PASS.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): archive API client with typed errors"
```

---

### Task 6: `state.rs` — local availability DB

**Files:**
- Create: `apps/desktop/src-tauri/src/state.rs`; Modify: `main.rs` (`mod state;`)

**Interfaces:**
- Produces: `StateDb::open(path) -> Result<StateDb, rusqlite::Error>`; `mark_downloaded(file_unique_id, chat_id, message_id, path)`; `is_downloaded(file_unique_id) -> Option<String>` (the path); `mark_unavailable(chat_id, message_id)`; `is_unavailable(chat_id, message_id) -> bool`; `db_path(app_data) -> PathBuf` (`state.sqlite`).

- [ ] **Step 1: Create `state.rs` with this EXACT code (tests included)**

```rust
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
            std::fs::create_dir_all(parent).map_err(rusqlite::Error::from)?;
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
        assert_eq!(db.is_downloaded("u1").unwrap().as_deref(), Some("/tmp/a.mp4"));
        assert!(db.is_downloaded("u2").unwrap().is_none());
    }

    #[test]
    fn download_replaces_on_same_unique_id() {
        let (_t, db) = db();
        db.mark_downloaded("u1", -100, 5, "/tmp/a.mp4").unwrap();
        db.mark_downloaded("u1", -100, 5, "/tmp/b.mp4").unwrap();
        assert_eq!(db.is_downloaded("u1").unwrap().as_deref(), Some("/tmp/b.mp4"));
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
```

- [ ] **Step 2: Register module** — `main.rs`: `mod state;`

- [ ] **Step 3: Run tests**

Run: `cargo test`
Expected: all PASS (settings, api, state).

- [ ] **Step 4: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): local download/unavailable state db"
```

---

### Task 7: `dl_utils.rs` — download pure functions

**Files:**
- Create: `apps/desktop/src-tauri/src/dl_utils.rs`; Modify: `main.rs` (`mod dl_utils;`)

**Interfaces:**
- Produces: `sanitize_filename(raw, unique_id) -> String`; `unique_path(dir, name) -> PathBuf`; `should_emit_progress(elapsed_ms, delta_bytes, total) -> bool`; `FloodAction { Pause(i64), Park }` + `flood_action(seconds) -> FloodAction`; `CHUNK_SIZE: u32 = 524_288`; `skip_count(received_bytes) -> u32`.

- [ ] **Step 1: Create `dl_utils.rs` with this EXACT code (tests included)**

```rust
use std::path::{Path, PathBuf};

pub const CHUNK_SIZE: u32 = 524_288; // 512 KiB — grammers' max chunk size

/// Sanitize an untrusted Telegram file name (spec §4.1).
/// Order: replace separators/control chars with '_', strip leading dots,
/// trim; fall back to file_<unique_id> when empty; cap at 180 bytes on a char boundary.
pub fn sanitize_filename(raw: &str, unique_id: &str) -> String {
    let replaced: String = raw
        .chars()
        .map(|c| match c {
            '/' | '\\' | '\0' => '_',
            c if (c as u32) < 0x20 || (c as u32) == 0x7f => '_',
            c => c,
        })
        .collect();
    let trimmed = replaced.trim();
    let no_leading_dots = trimmed.trim_start_matches('.');
    let mut name = no_leading_dots.trim().to_string();
    if name.is_empty() || name == "." || name == ".." {
        name = format!("file_{unique_id}");
    }
    if name.len() > 180 {
        let mut end = 180;
        while !name.is_char_boundary(end) {
            end -= 1;
        }
        name.truncate(end);
    }
    name
}

/// Never overwrite: find name, name (1), name (2), … before the extension.
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) => (s.to_string(), format!(".{e}")),
        None => (name.to_string(), String::new()),
    };
    for n in 1.. {
        let candidate = dir.join(format!("{stem} ({n}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    unreachable!()
}

/// Emit a progress event when >=250ms elapsed OR >=1% of total arrived.
pub fn should_emit_progress(elapsed_ms: u64, delta_bytes: u64, total: u64) -> bool {
    elapsed_ms >= 250 || (total > 0 && delta_bytes * 100 >= total)
}

pub enum FloodAction {
    Pause(i64),
    Park,
}

/// <= 3600s: pause and auto-resume. > 3600s: park until the user resumes (spec §4.4).
pub fn flood_action(seconds: i64) -> FloodAction {
    if seconds <= 3600 {
        FloodAction::Pause(seconds)
    } else {
        FloodAction::Park
    }
}

/// How many whole chunks to skip when resuming from `received_bytes`.
pub fn skip_count(received_bytes: u64) -> u32 {
    (received_bytes / CHUNK_SIZE as u64) as u32
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn sanitize_strips_traversal() {
        assert_eq!(sanitize_filename("../../etc/passwd", "u1"), "_.._etc_passwd");
        assert_eq!(sanitize_filename("..\\evil", "u1"), "_evil");
        assert_eq!(sanitize_filename(".", "u1"), "file_u1");
        assert_eq!(sanitize_filename("", "u1"), "file_u1");
        assert_eq!(sanitize_filename(".hidden", "u1"), "hidden");
        assert_eq!(sanitize_filename("video.mp4", "u1"), "video.mp4");
        assert!(!sanitize_filename("a\0b", "u1").contains('\0'));
    }

    #[test]
    fn sanitize_caps_300_char_names() {
        let long = "x".repeat(300);
        assert!(sanitize_filename(&long, "u1").len() <= 180);
    }

    #[test]
    fn unique_path_numbers_collisions() {
        let dir = TempDir::new().unwrap();
        let path = dir.path();
        std::fs::write(path.join("a.txt"), b"x").unwrap();
        assert_eq!(unique_path(path, "a.txt"), path.join("a (1).txt"));
        std::fs::write(path.join("a (1).txt"), b"x").unwrap();
        assert_eq!(unique_path(path, "a.txt"), path.join("a (2).txt"));
        assert_eq!(unique_path(path, "b.txt"), path.join("b.txt"));
    }

    #[test]
    fn progress_throttles() {
        assert!(!should_emit_progress(0, 0, 1_000_000));
        assert!(!should_emit_progress(249, 9_999, 1_000_000));
        assert!(should_emit_progress(250, 0, 1_000_000));
        assert!(should_emit_progress(0, 10_000, 1_000_000));
    }

    #[test]
    fn flood_boundaries() {
        assert!(matches!(flood_action(3600), FloodAction::Pause(3600)));
        assert!(matches!(flood_action(3601), FloodAction::Park));
        assert!(matches!(flood_action(0), FloodAction::Pause(0)));
    }

    #[test]
    fn skip_count_math() {
        assert_eq!(skip_count(0), 0);
        assert_eq!(skip_count(524_288), 1);
        assert_eq!(skip_count(1_500_000), 2);
    }
}
```

- [ ] **Step 2: Register module** — `main.rs`: `mod dl_utils;`

- [ ] **Step 3: Run tests**

Run: `cargo test`
Expected: all PASS.

- [ ] **Step 4: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): download pure functions (sanitizers, throttle, flood, resume math)"
```

---

### Task 8: `resolver.rs` — chat_id → PeerId/PeerRef

**Files:**
- Create: `apps/desktop/src-tauri/src/resolver.rs`; Modify: `main.rs` (`mod resolver;`)

**Interfaces:**
- Produces: `peer_from_chat_id(chat_id: i64) -> PeerId` (mapping pinned in Global Constraints); `enum Resolution { Cached(PeerRef), Ambient(PeerRef) }`; `#[async_trait] trait SessionView: Send + Sync { async fn peer_ref(&self, id: PeerId) -> Option<PeerRef>; }`; `pub async fn resolve(view: &dyn SessionView, chat_id: i64) -> Resolution` — cache hit → `Cached`; miss → `Ambient` via `to_ambient_ref()` (zero access hash — sanctioned for bots, spec §4.2).

- [ ] **Step 1: Create `resolver.rs` with this EXACT code (tests included)**

```rust
use async_trait::async_trait;
use grammers_session::{PeerId, PeerRef};

/// Bot API chat_id -> MTProto PeerId (spec §4.2 / Global Constraints).
pub fn peer_from_chat_id(chat_id: i64) -> PeerId {
    if chat_id <= -1_000_000_000_000 {
        PeerId::Channel(-chat_id - 1_000_000_000_000)
    } else if chat_id < 0 {
        PeerId::Chat(-chat_id)
    } else {
        PeerId::User(chat_id)
    }
}

pub enum Resolution {
    Cached(PeerRef),
    Ambient(PeerRef),
}

/// Mirror of grammers' session lookup so tests can mock it.
#[async_trait]
pub trait SessionView: Send + Sync {
    async fn peer_ref(&self, id: PeerId) -> Option<PeerRef>;
}

pub async fn resolve(view: &dyn SessionView, chat_id: i64) -> Resolution {
    let id = peer_from_chat_id(chat_id);
    match view.peer_ref(id).await {
        Some(r) => Resolution::Cached(r),
        None => Resolution::Ambient(id.to_ambient_ref()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeView {
        hit: bool,
    }

    #[async_trait]
    impl SessionView for FakeView {
        async fn peer_ref(&self, id: PeerId) -> Option<PeerRef> {
            if self.hit {
                // Any PeerRef is fine for asserting the variant.
                Some(id.to_ambient_ref())
            } else {
                None
            }
        }
    }

    #[test]
    fn supergroup_mapping_strips_100_prefix() {
        assert!(matches!(
            peer_from_chat_id(-1001234567890),
            PeerId::Channel(1234567890)
        ));
    }

    #[test]
    fn basic_group_and_user_mapping() {
        assert!(matches!(peer_from_chat_id(-42), PeerId::Chat(42)));
        assert!(matches!(peer_from_chat_id(42), PeerId::User(42)));
    }

    #[tokio::test]
    async fn resolve_prefers_cache_and_falls_back_to_ambient() {
        assert!(matches!(
            resolve(&FakeView { hit: true }, -1001234567890).await,
            Resolution::Cached(_)
        ));
        assert!(matches!(
            resolve(&FakeView { hit: false }, -1001234567890).await,
            Resolution::Ambient(_)
        ));
    }
}
```

**Adaptation rule:** if `PeerId`/`PeerRef`/`to_ambient_ref` import paths or variant names differ in grammers-session 0.12, adapt minimally from the spike's validated code (Task 2) and note it in the report. The mapping formula itself is fixed.

- [ ] **Step 2: Register module** — `main.rs`: `mod resolver;`

- [ ] **Step 3: Run tests**

Run: `cargo test`
Expected: all PASS.

- [ ] **Step 4: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): chat id to peer resolution with ambient fallback"
```

---

### Task 9: `session.rs` — grammers session, bot auth, seeding fallback

**Files:**
- Create: `apps/desktop/src-tauri/src/session.rs`; Modify: `main.rs` (`mod session;`)

**Interfaces:**
- Consumes: the spike's validated grammers call shapes (Task 2 report), `TgConfig` (Task 5), `SessionView` (Task 8).
- Produces:
  - `SessionError { Auth(String), Io(std::io::Error), Rpc(String) }`
  - `session_path(app_data) -> PathBuf` (`session.sqlite`)
  - `open_or_create(path) -> Result<Arc<SqliteSession>, SessionError>` — corrupt/unreadable file → delete + reopen fresh (silent re-auth; spec §4.3)
  - `Engine` holding the connected `Client` plus the updates handle from the `SenderPool` destructure (exact field types = whatever the spike validated)
  - `connect(api_id, api_hash, bot_token, session) -> Result<Engine, SessionError>`
  - `SessionViewAdapter(Arc<SqliteSession>)` implementing `SessionView`
  - `seed_peer_via_webhook_toggle(cfg: &TgConfig, base_url: &str, session: Arc<SqliteSession>, chat_id: i64) -> Result<PeerRef, SessionError>` — the spec §4.2 scripted fallback. Live-verified in Task 15; no unit test (its webhook payload is pinned by the server plan's `buildSetWebhookPayload`).

- [ ] **Step 1: Create `session.rs`**

Write this file in full, following these exact specs:

```rust
use std::path::{Path, PathBuf};
use std::sync::Arc;

use async_trait::async_trait;
use grammers_client::Client;
use grammers_session::{PeerId, PeerRef};

use crate::resolver::SessionView;
use crate::types::TgConfig;

#[derive(Debug, thiserror::Error)]
pub enum SessionError {
    #[error("session auth failed: {0}")]
    Auth(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error("rpc: {0}")]
    Rpc(String),
}

pub fn session_path(app_data: &Path) -> PathBuf {
    app_data.join("session.sqlite")
}
```

`open_or_create(path) -> Result<Arc<SqliteSession>, SessionError>`: if the file exists, try `SqliteSession::open(path_as_str).await`; on success return `Arc::new(s)`; on error `std::fs::remove_file(path)?` and fall through. Then open fresh and return. Map the open error to `SessionError::Auth(format!("open session: {e}"))`. Import the storage exactly as the spike did (`use grammers_client::session::storages::Sqlite as SqliteSession;`).

`pub struct Engine { pub client: Client, pub updates: <updates-handle type from the spike's destructure> }` — copy the exact type from the spike's `let SenderPool { runner, updates, handle } = pool;`.

`connect(api_id: i64, api_hash: &str, bot_token: &str, session: Arc<SqliteSession>) -> Result<Engine, SessionError>`: copy the spike's working sequence — `SenderPool::new(session, api_id).await` (map_err to `Auth(e.to_string())`), destructure `{ runner, updates, handle }` as the spike did, `tokio::spawn(runner.run())`, `Client::new(handle)`, then `if !client.is_authorized().await` (map_err `Rpc(e.to_string())`) → `client.bot_sign_in(bot_token, api_hash).await` (map_err `Auth(e.to_string())`). Return `Ok(Engine { client, updates })`.

```rust
pub struct SessionViewAdapter(pub Arc<SqliteSession>);

#[async_trait]
impl SessionView for SessionViewAdapter {
    async fn peer_ref(&self, id: PeerId) -> Option<PeerRef> {
        // Call the session's peer lookup exactly as the spike did.
        self.0.peer_ref(id).await
    }
}
```

`seed_peer_via_webhook_toggle` — write it in full with this exact structure:

1. `let http = reqwest::Client::new(); let api = format!("https://api.telegram.org/bot{}", cfg.bot_token);`
2. `POST {api}/deleteWebhook` with json body `{"drop_pending_updates": false}`; non-2xx → `Err(SessionError::Rpc(...))`.
3. Loop until deadline `std::time::Instant::now() + 60s`: stream/poll updates using the SAME update-reading call shape the spike/echo.rs validated (`https://codeberg.org/Lonami/grammers/src/branch/master/grammers-client/examples/echo.rs`); after each update, try `resolve(&SessionViewAdapter(session), chat_id).await` — as soon as it returns `Resolution::Cached(r)`, re-register the webhook (step 4) and `return Ok(r)`. On deadline: re-register the webhook (even on failure — never leave it deleted) and `return Err(SessionError::Auth("seeding timed out waiting for a message".into()))`.

   The session Arc needed by the adapter is the `session: Arc<SqliteSession>` parameter (signature as declared in the Produces list above).

4. `re_register_webhook(http, api, base_url, cfg)` — private async fn: `POST {api}/setWebhook` with json body exactly:

```json
{
  "url": "<base_url without trailing slash>/api/webhook",
  "secret_token": "<cfg.webhook_secret>",
  "allowed_updates": ["message", "edited_message", "channel_post", "edited_channel_post"],
  "drop_pending_updates": false,
  "max_connections": 40
}
```

Non-2xx → `Err(SessionError::Rpc(format!("setWebhook: {status}")))`.

**Adaptation rule:** the spike (Task 2) already compiled and ran these exact grammers calls against the real API — prefer its shapes over anything else. If the updates-streaming loop (which the spike didn't cover) doesn't compile within 3 attempts, leave `todo!("seeding pending: <exact compile error>")` inside that one function, complete everything else, and report DONE_WITH_CONCERNS naming the error. Seeding is a fallback path; the primary ambient path does not need it, and Task 15 verifies it live.

- [ ] **Step 2: Register module** — `main.rs`: `mod session;`

- [ ] **Step 3: Compile + tests**

Run: `cargo check && cargo test`
Expected: check clean; all existing tests PASS (no new unit tests in this task).

- [ ] **Step 4: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): grammers session boot, bot auth, seeding fallback"
```

---

### Task 10: `source.rs` — DownloadSource trait + GrammersSource

**Files:**
- Create: `apps/desktop/src-tauri/src/source.rs`; Modify: `main.rs` (`mod source;`)

**Interfaces:**
- Produces (exact — Task 11's tests build on these):

```rust
use serde::Serialize; // not needed actually — omit

#[derive(Debug, Clone)]
pub struct SourceInfo {
    pub size: u64,
    pub file_name: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum SourceError {
    #[error("flood wait {0}s")]
    FloodWait(i64),
    #[error("transport: {0}")]
    Transport(String),
}

#[async_trait::async_trait]
pub trait DownloadSource: Send + Sync {
    /// Ok(None) => message gone/deleted (spec §4.6).
    async fn fetch_size(&self, chat_id: i64, message_id: i64) -> Result<Option<SourceInfo>, SourceError>;
    /// Stream the media's bytes starting AFTER `skip` chunks of CHUNK_SIZE.
    fn chunk_stream<'a>(&'a self, chat_id: i64, message_id: i64, skip: u32)
        -> std::pin::Pin<Box<dyn futures::Stream<Item = Result<Vec<u8>, SourceError>> + Send + 'a>>;
}
```

  and `GrammersSource { client: Client, view: Arc<SessionViewAdapter> }` implementing it. Note: two RPCs per item (probe + stream) — accepted design; keeps the trait object-safe and stateless.

- [ ] **Step 1: Create `source.rs` in full**

Trait + error exactly as above (drop the stray `use serde::Serialize;` comment line — it is not needed). Then:

```rust
use std::sync::Arc;

use async_trait::async_trait;
use grammers_client::Client;

use crate::dl_utils::CHUNK_SIZE;
use crate::resolver::{self, Resolution};
use crate::session::SessionViewAdapter;

pub struct GrammersSource {
    pub client: Client,
    pub view: Arc<SessionViewAdapter>,
}

fn flood_seconds(text: &str) -> Option<i64> {
    // "FLOOD_WAIT_120" style messages: digits right after the marker.
    let after = text.split("FLOOD_WAIT").nth(1)?;
    let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

fn map_invoke_err(e: grammers_client::InvocationError) -> SourceError {
    let text = e.to_string();
    // Prefer native RpcError{code: 420, value: Some(secs)} accessors if exposed;
    // the string fallback only fires on real FLOOD_WAIT errors.
    if let Some(secs) = flood_seconds(&text) {
        return SourceError::FloodWait(secs);
    }
    SourceError::Transport(text)
}

async fn resolve_peer(view: &SessionViewAdapter, chat_id: i64) -> grammers_session::PeerRef {
    match resolver::resolve(view, chat_id).await {
        Resolution::Cached(p) => p,
        Resolution::Ambient(p) => p,
    }
}

#[async_trait]
impl DownloadSource for GrammersSource {
    async fn fetch_size(&self, chat_id: i64, message_id: i64) -> Result<Option<SourceInfo>, SourceError> {
        let peer = resolve_peer(&self.view, chat_id).await;
        let messages = self
            .client
            .get_messages_by_id(peer, &[message_id as i32])
            .await
            .map_err(map_invoke_err)?;
        let Some(message) = messages.into_iter().next().flatten() else {
            return Ok(None); // deleted / not retrievable (spec §4.6)
        };
        // Media extraction per the downloader example:
        // https://codeberg.org/Lonami/grammers/src/branch/master/grammers-client/examples/downloader.rs
        // message.media() -> Option<Media>; the media exposes a size (adapt the
        // exact accessor names per that example if they differ).
        let Some(media) = message.media() else {
            return Ok(None); // exists but has no media: treat as gone
        };
        let size = media
            .size()
            .ok_or_else(|| SourceError::Transport("media has no known size".into()))?;
        Ok(Some(SourceInfo { size, file_name: None }))
    }

    fn chunk_stream<'a>(
        &'a self,
        chat_id: i64,
        message_id: i64,
        skip: u32,
    ) -> std::pin::Pin<Box<dyn futures::Stream<Item = Result<Vec<u8>, SourceError>> + Send + 'a>> {
        // mpsc forwarder: a spawned task fetches the message and forwards chunks.
        let (tx, rx) = tokio::sync::mpsc::channel::<Result<Vec<u8>, SourceError>>(4);
        // If Client is not Clone in 0.12, restructure GrammersSource so connect_engine
        // (Task 12) stores the Client inside an Arc here — adapt minimally and note it.
        let client = self.client.clone();
        let view = self.view.clone();
        tokio::spawn(async move {
            let peer = resolve_peer(&view, chat_id).await;
            let messages = match client.get_messages_by_id(peer, &[message_id as i32]).await {
                Ok(m) => m,
                Err(e) => {
                    let _ = tx.send(Err(map_invoke_err(e))).await;
                    return;
                }
            };
            let Some(message) = messages.into_iter().next().flatten() else {
                let _ = tx.send(Err(SourceError::Transport("message gone".into()))).await;
                return;
            };
            let Some(media) = message.media() else {
                let _ = tx.send(Err(SourceError::Transport("no media".into()))).await;
                return;
            };
            let mut iter = client
                .iter_download(&media)
                .chunk_size(CHUNK_SIZE)
                .skip_chunks(skip);
            loop {
                match iter.next().await {
                    Ok(Some(chunk)) => {
                        if tx.send(Ok(chunk)).await.is_err() {
                            break; // receiver dropped (download cancelled/queue dropped)
                        }
                    }
                    Ok(None) => break,
                    Err(e) => {
                        let _ = tx.send(Err(map_invoke_err(e))).await;
                        break;
                    }
                }
            }
        });
        // Flatten the receiver into a Stream using only the `futures` crate.
        Box::pin(futures::stream::unfold(rx, |mut rx| async move {
            rx.recv().await.map(|item| (item, rx))
        }))
    }
}
```

- [ ] **Step 2: Register module** — `main.rs`: `mod source;`

- [ ] **Step 3: Compile + tests**

Run: `cargo check && cargo test`
Expected: check clean; existing tests PASS. (`GrammersSource` has no unit tests — the queue tests exercise the trait through `MockSource`; `GrammersSource` is verified live in Task 15.)

- [ ] **Step 4: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): download source trait and grammers adapter"
```

---

### Task 11: `downloader.rs` — serial queue (fully unit-tested via mocks)

**Files:**
- Create: `apps/desktop/src-tauri/src/downloader.rs`; Modify: `main.rs` (`mod downloader;`)

**Interfaces:**
- Consumes: `DownloadSource`/`SourceInfo`/`SourceError` (Task 10), `StateDb` (Task 6), `dl_utils` (Task 7), `MediaFileRow` (Task 5).
- Produces (exact — the tests below build on these):

```rust
#[derive(Debug, Clone)]
pub struct DownloadItem {
    pub id: String,          // uuid v4
    pub row: MediaFileRow,
    pub dir: std::path::PathBuf,
}

#[derive(Debug, Clone)]
pub enum DownloadEvent {
    Progress { id: String, file_unique_id: String, bytes: u64, total: u64 },
    Flood { wait_seconds: i64 },
    Done { id: String, path: std::path::PathBuf },
    Failed { id: String, error: String },
    Unavailable { id: String },
}

pub trait EventSink: Send + Sync {
    fn emit(&self, e: &DownloadEvent);
}

pub trait Sleeper: Send + Sync {
    fn sleep<'a>(&'a self, secs: u64) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send + 'a>>;
}

pub trait SpaceProbe: Send + Sync {
    fn free_bytes(&self, dir: &std::path::Path) -> u64;
}

pub struct Queue { /* private fields */ }

impl Queue {
    pub fn new(
        state: std::sync::Arc<std::sync::Mutex<StateDb>>,
        sleeper: std::sync::Arc<dyn Sleeper>,
        space: std::sync::Arc<dyn SpaceProbe>,
        sink: std::sync::Arc<dyn EventSink>,
    ) -> Queue;
    pub fn set_source(&self, source: std::sync::Arc<dyn DownloadSource>);
    pub fn enqueue(&self, item: DownloadItem) -> String;
    pub fn pause_all(&self);
    pub fn resume_all(&self);
    pub fn cancel(&self, id: &str);
    pub async fn run(self: std::sync::Arc<Self>); // single worker, concurrency 1
}
```

- [ ] **Step 1: Write the failing tests FIRST — create `downloader.rs` with the production types above (signatures real, bodies `todo!()`) plus exactly this test module:**

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use crate::dl_utils::CHUNK_SIZE;
    use crate::source::{DownloadSource, SourceError, SourceInfo};
    use crate::state::StateDb;
    use crate::types::MediaFileRow;
    use async_trait::async_trait;
    use std::future::Future;
    use std::path::{Path, PathBuf};
    use std::pin::Pin;
    use std::sync::{Arc, Mutex};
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

    struct MockSpace(u64);
    impl SpaceProbe for MockSpace {
        fn free_bytes(&self, _dir: &Path) -> u64 {
            self.0
        }
    }

    #[derive(Clone)]
    struct MockItem {
        message_id: i64,
        info: Option<SourceInfo>, // None => gone
        good_chunks: Vec<Vec<u8>>,
        flood_once_at: Option<usize>,
    }

    struct MockSource {
        items: Mutex<Vec<MockItem>>,
        flooded: Mutex<std::collections::HashSet<i64>>,
        skips: Mutex<Vec<u32>>,
        fetch_calls: Mutex<Vec<i64>>,
    }

    impl MockSource {
        fn new() -> Self {
            MockSource {
                items: Mutex::new(Vec::new()),
                flooded: Mutex::new(std::collections::HashSet::new()),
                skips: Mutex::new(Vec::new()),
                fetch_calls: Mutex::new(Vec::new()),
            }
        }
        fn add(&self, message_id: i64, size: u64, chunks: Vec<Vec<u8>>, flood_once_at: Option<usize>) {
            self.items.lock().unwrap().push(MockItem {
                message_id,
                info: Some(SourceInfo { size, file_name: None }),
                good_chunks: chunks,
                flood_once_at,
            });
        }
        fn add_gone(&self, message_id: i64) {
            self.items.lock().unwrap().push(MockItem {
                message_id,
                info: None,
                good_chunks: Vec::new(),
                flood_once_at: None,
            });
        }
    }

    #[async_trait]
    impl DownloadSource for MockSource {
        async fn fetch_size(&self, _chat_id: i64, message_id: i64) -> Result<Option<SourceInfo>, SourceError> {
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
        ) -> Pin<Box<dyn futures::Stream<Item = Result<Vec<u8>, SourceError>> + Send + 'a>> {
            self.skips.lock().unwrap().push(skip);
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
                });
            let skip = skip as usize;
            let mut items: Vec<Result<Vec<u8>, SourceError>> =
                item.good_chunks.iter().skip(skip).cloned().map(Ok).collect();
            if let Some(i) = item.flood_once_at {
                if i >= skip && !self.flooded.lock().unwrap().contains(&message_id) {
                    self.flooded.lock().unwrap().insert(message_id);
                    items.truncate((i - skip).min(items.len()));
                    items.push(Err(SourceError::FloodWait(120)));
                }
            }
            Box::pin(futures::stream::iter(items))
        }
    }

    // ---------- helpers ----------

    fn row(message_id: i64, file_name: &str) -> MediaFileRow {
        MediaFileRow {
            id: format!("row-{message_id}"),
            chat_id: -1001234567890,
            message_id,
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

    fn item(message_id: i64, dir: &Path) -> DownloadItem {
        DownloadItem {
            id: uuid::Uuid::new_v4().to_string(),
            row: row(message_id, "clip.mp4"),
            dir: dir.to_path_buf(),
        }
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
        db: Arc<Mutex<StateDb>>,
        sink: Arc<VecSink>,
        sleeper: Arc<InstantSleeper>,
        source: Arc<MockSource>,
        queue: Arc<Queue>,
    }

    async fn fixture() -> Fixture {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("downloads");
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(Mutex::new(StateDb::open(&tmp.path().join("state.sqlite")).unwrap()));
        let sink = Arc::new(VecSink::new());
        let sleeper = Arc::new(InstantSleeper::new());
        let source = Arc::new(MockSource::new());
        let queue = Arc::new(Queue::new(
            db.clone(),
            sleeper.clone(),
            Arc::new(MockSpace(u64::MAX)),
            sink.clone(),
        ));
        queue.set_source(source.clone());
        Fixture { _tmp: tmp, dir, db, sink, sleeper, source, queue }
    }

    // ---------- the 7 tests ----------

    #[tokio::test]
    async fn two_items_download_serially_and_completely() {
        let f = fixture().await;
        f.source.add(1, 2 * CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize), chunk(CHUNK_SIZE as usize)], None);
        f.source.add(2, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let dir = f.dir.clone();
        f.queue.enqueue(item(1, &dir));
        f.queue.enqueue(item(2, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 2).await;
        handle.abort();
        assert_eq!(f.sink.count_matching(|e| matches!(e, DownloadEvent::Done { .. })), 2);
        assert!(f.db.lock().unwrap().is_downloaded("u1").unwrap().is_some());
        assert!(f.db.lock().unwrap().is_downloaded("u2").unwrap().is_some());
        for entry in std::fs::read_dir(&f.dir).unwrap() {
            assert!(!entry.unwrap().path().to_string_lossy().ends_with(".part"));
        }
    }

    #[tokio::test]
    async fn flood_pauses_queue_then_resumes_from_boundary() {
        let f = fixture().await;
        f.source.add(
            1,
            3 * CHUNK_SIZE as u64,
            vec![chunk(CHUNK_SIZE as usize), chunk(CHUNK_SIZE as usize), chunk(CHUNK_SIZE as usize)],
            Some(1), // floods once when fetching chunk index 1
        );
        let dir = f.dir.clone();
        f.queue.enqueue(item(1, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        assert!(f.sink.count_matching(|e| matches!(e, DownloadEvent::Flood { wait_seconds: 120 })) >= 1);
        assert!(f.sleeper.sleeps().contains(&120));
        assert!(f.source.skips.lock().unwrap().contains(&1)); // resumed at the boundary
        assert!(f.db.lock().unwrap().is_downloaded("u1").unwrap().is_some());
    }

    #[tokio::test]
    async fn deleted_message_marks_unavailable_and_continues() {
        let f = fixture().await;
        f.source.add_gone(1);
        f.source.add(2, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let dir = f.dir.clone();
        f.queue.enqueue(item(1, &dir));
        f.queue.enqueue(item(2, &dir));
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Done { .. }), 1).await;
        handle.abort();
        assert_eq!(f.sink.count_matching(|e| matches!(e, DownloadEvent::Unavailable { .. })), 1);
        assert!(f.db.lock().unwrap().is_unavailable(-1001234567890, 1).unwrap());
        assert!(f.db.lock().unwrap().is_downloaded("u2").unwrap().is_some());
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
            vec![chunk(CHUNK_SIZE as usize), chunk(CHUNK_SIZE as usize), chunk(CHUNK_SIZE as usize)],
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
        assert_eq!(std::fs::metadata(&done_path).unwrap().len(), 3 * CHUNK_SIZE as u64);
    }

    #[tokio::test]
    async fn cancel_before_start_fails_item_without_file() {
        let f = fixture().await;
        let dir = f.dir.clone();
        f.source.add(1, CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
        let it = item(1, &dir);
        let id = f.queue.enqueue(it);
        f.queue.cancel(&id);
        let q = f.queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&f.sink, |e| matches!(e, DownloadEvent::Failed { .. }), 1).await;
        handle.abort();
        let failed_ids: Vec<&str> = f
            .sink
            .events()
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
        f.source.add(1, 3 * CHUNK_SIZE as u64, vec![chunk(CHUNK_SIZE as usize)], None);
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
        let db = Arc::new(Mutex::new(StateDb::open(&tmp.path().join("state.sqlite")).unwrap()));
        let sink = Arc::new(VecSink::new());
        let source = Arc::new(MockSource::new());
        source.add(1, 1_000_000, vec![chunk(1024)], None);
        let queue = Arc::new(Queue::new(
            db,
            Arc::new(InstantSleeper::new()),
            Arc::new(MockSpace(500_000)), // < size + 10%
            sink.clone(),
        ));
        queue.set_source(source.clone());
        queue.enqueue(item(1, &dir));
        let q = queue.clone();
        let handle = tokio::spawn(async move { q.run().await });
        wait_for(&sink, |e| matches!(e, DownloadEvent::Failed { .. }), 1).await;
        handle.abort();
        assert!(source.fetch_calls.lock().unwrap().is_empty()); // disk checked FIRST
    }
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test`
Expected: the tests compile against the `todo!()` placeholders and FAIL (panic = "not yet implemented") when run. Fix any *compile* errors first (the test file must compile cleanly before proceeding).

- [ ] **Step 3: Implement `Queue` (replace all `todo!()`, no new deps)**

Private fields: `tx: mpsc::Sender<DownloadItem>`, `rx: Mutex<Option<mpsc::Receiver<DownloadItem>>>`, `source: Mutex<Option<Arc<dyn DownloadSource>>>`, `state: Arc<Mutex<StateDb>>`, `sleeper: Arc<dyn Sleeper>`, `space: Arc<dyn SpaceProbe>`, `sink: Arc<dyn EventSink>`, `paused: AtomicBool`, `cancelled: Mutex<HashSet<String>>`, `current: Mutex<Option<String>>`.

- `run(self: Arc<Self>)`: `let rx = self.rx.lock().unwrap().take().expect("run called twice");` then a loop: `while self.paused.load(Ordering::SeqCst) { tokio::time::sleep(Duration::from_millis(100)).await }` (simple, race-free pause); `rx.recv().await` → `None` ⇒ return; else process the item.
- Per item, in order:
  1. If id ∈ `cancelled` ⇒ remove it, `emit Failed { id, error: "cancelled" }`, next item. Set `current = Some(id)`.
  2. `fetch_size(chat_id, message_id)`: `Ok(None)` ⇒ `state.mark_unavailable(...)`, `emit Unavailable`, next item. `Err(FloodWait(s))` ⇒ flood handling (below), retry the probe. `Err(Transport(e))` ⇒ `emit Failed`, next item.
  3. Disk check: `space.free_bytes(dir) >= size + size/10`, else `emit Failed { error: "not enough free disk space" }`, next item — before opening any file (pinned by the last test).
  4. `sanitize_filename(row.file_name.as_deref().unwrap_or(""), &row.file_unique_id)` → `unique_path(dir, name)` → part path `PathBuf::from(format!("{}.part", final.to_string_lossy()))`.
  5. Open/create: part exists ⇒ `len = metadata(part).len()`, `aligned = (len / CHUNK_SIZE) * CHUNK_SIZE`, `file.set_len(aligned)?`, `received = aligned`, `skip = skip_count(aligned)`, open append; else `File::create` + `set_len(size)`, `received = 0`, `skip = 0`.
  6. Stream loop: `let mut stream = source.chunk_stream(chat_id, message_id, skip);` then `while let Some(chunk) = stream.next().await` (with `use futures::StreamExt` at the top of the file):
     - `Ok(bytes)`: `file.write_all(&bytes)?`, `received += bytes.len() as u64`, `skip = skip_count(received)`, emit `Progress` when `should_emit_progress(last_elapsed_ms, received - last_emit_bytes, size)` (track last-emit `Instant` and byte count; update them on emit). Check `cancelled` contains current id mid-stream ⇒ `emit Failed("cancelled")`, keep `.part`, next item.
     - `Err(FloodWait(s))`: `flood_action(s)` — `Pause(w)` ⇒ `emit Flood { wait_seconds: s }`, `sleeper.sleep(w as u64).await`, break inner loop and re-create the stream (step 6 again with current `skip`); `Park` ⇒ `emit Flood`, set `paused = true`, `while paused { sleep(100ms) }`, then re-create the stream.
     - `Err(Transport(e))` ⇒ `emit Failed { error: e }`, next item.
  7. Completion: `received == size` ⇒ `file.sync_all()?`, drop the file handle, `fs::rename(part, final)?`, `state.mark_downloaded(file_unique_id, chat_id, message_id, final.to_string_lossy().as_ref())?`, `emit Done { path: final }`. Else ⇒ `file.set_len(received)?`, `emit Failed { error: "download incomplete: size mismatch" }` (the `.part` stays for resume).
  8. Clear `current` at the end of every item.
- `enqueue`: `tx.blocking_send` may not be used from async context — implement `enqueue(&self, item) -> String` using `tx.try_send(item)` and on a full channel (capacity: create the channel with `mpsc::channel(64)` in `Queue::new`) return the id anyway after storing? NO — simpler: on `try_send` error, the queue is overloaded; return the id and drop nothing — but a dropped send means the item is silently lost. To keep it honest and simple: `Queue::new` creates `mpsc::channel::<DownloadItem>(1024)`; `enqueue` does `let _ = self.tx.try_send(...)` and returns the id; a 1024-deep queue will not overflow in v1 usage (UI enqueues one row per click). Note this limit in a code comment.
- `pause_all`/`resume_all`: set/clear the `AtomicBool`. `cancel(id)`: insert into `cancelled`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cargo test`
Expected: all 7 downloader tests PASS plus every earlier suite.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop/src-tauri && git commit -m "feat(desktop): serial download queue with flood handling and resume"
```

---

### Task 12: `commands.rs` + `main.rs` — Tauri command surface

**Files:**
- Create: `apps/desktop/src-tauri/src/commands.rs`; Modify: `main.rs` (AppState, wiring, invoke handler)

**Interfaces:**
- Consumes: everything from Tasks 4–11.
- Produces: `AppState { settings: Mutex<Option<Settings>>, db: Arc<Mutex<StateDb>>, queue: Arc<Queue>, engine: tokio::sync::Mutex<Option<Arc<Engine>>> }`; commands `save_settings`, `get_settings_view`, `test_connection`, `connect_engine`, `load_catalog`, `enqueue_download`, `pause_downloads`, `resume_downloads`, `cancel_download`; `CatalogRow { row, downloaded, unavailable }` (serialized to the webview — never includes secrets); `TauriSink` implementing `EventSink` over `app.emit`.

- [ ] **Step 1: Create `commands.rs` with this EXACT code**

```rust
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
            DownloadEvent::Done { id, path } => self.app.emit(
                "download://done",
                json!({ "id": id, "path": path.to_string_lossy() }),
            ),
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
    let s = guard.as_ref().ok_or("not configured: open Settings first")?;
    Ok((s.api_base_url.clone(), s.bearer_key.clone()))
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    api_base_url: String,
    bearer_key: String,
) -> Result<(), String> {
    let s = Settings { api_base_url, bearer_key };
    s.validate().map_err(|e| e.to_string())?;
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    settings::save_settings(&app_data, &s).map_err(|e| e.to_string())?;
    *state.settings.lock().unwrap() = Some(s);
    Ok(())
}

#[tauri::command]
fn get_settings_view(app: AppHandle, state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let configured = settings::load_settings(&app_data).map_err(|e| e.to_string())?.is_some();
    let base = state.settings.lock().unwrap().as_ref().map(|s| s.api_base_url.clone());
    // Never echo the bearer key to the webview.
    Ok(json!({ "configured": configured, "api_base_url": base }))
}

#[tauri::command]
async fn test_connection(api_base_url: String, bearer_key: String) -> Result<(), String> {
    let client = ArchiveClient::new(&api_base_url, &bearer_key).map_err(|e| e.to_string())?;
    client.get_config().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn connect_engine(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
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
        client: engine.client.clone(), // if Client is not Clone, restructure per the note below
        view: Arc::new(SessionViewAdapter(sess)),
    }));
    *state.engine.lock().await = Some(Arc::new(engine));
    Ok(())
}
```

Note on `engine.client.clone()`: if grammers 0.12's `Client` is not `Clone`, restructure instead of guessing — simplest legal arrangement: change `Engine` (Task 9) to `pub struct Engine { pub client: Option<Client>, pub updates: … }`, take the client out with `let client = engine.client.take().expect("engine client taken twice")` before building `GrammersSource`, and store the engine afterward. Record which arrangement you used in the report.

```rust
#[tauri::command]
async fn load_catalog(state: State<'_, AppState>, params: ListParams) -> Result<Vec<CatalogRow>, String> {
    let (base, key) = settings_pair(&state)?;
    let client = ArchiveClient::new(&base, &key).map_err(|e| e.to_string())?;
    let res = client.list_files(&params).await.map_err(|e| e.to_string())?;
    // Enrich with local state; never hold the db lock across the await above.
    let db = state.db.lock().unwrap();
    let mut rows = Vec::with_capacity(res.data.len());
    for row in res.data {
        let downloaded = db.is_downloaded(&row.file_unique_id).unwrap_or(None).is_some();
        let unavailable = db.is_unavailable(row.chat_id, row.message_id).unwrap_or(false);
        rows.push(CatalogRow { row, downloaded, unavailable });
    }
    Ok(rows)
}

#[tauri::command]
fn enqueue_download(state: State<'_, AppState>, row: MediaFileRow, dir: String) -> Result<String, String> {
    let item = DownloadItem {
        id: uuid::Uuid::new_v4().to_string(),
        row,
        dir: std::path::PathBuf::from(dir),
    };
    Ok(state.queue.enqueue(item))
}

#[tauri::command]
fn pause_downloads(state: State<'_, AppState>) {
    state.queue.pause_all();
}

#[tauri::command]
fn resume_downloads(state: State<'_, AppState>) {
    state.queue.resume_all();
}

#[tauri::command]
fn cancel_download(state: State<'_, AppState>, id: String) {
    state.queue.cancel(&id);
}
```

- [ ] **Step 2: Rewrite `main.rs`'s builder (exact shape)**

```rust
// mod declarations from Tasks 4-12, plus:
mod commands;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            use tauri::Manager;
            let app_data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&app_data)?;
            let db = std::sync::Arc::new(std::sync::Mutex::new(
                crate::state::StateDb::open(&crate::state::db_path(&app_data))
                    .map_err(|e| format!("state db: {e}"))?,
            ));
            let sink = std::sync::Arc::new(crate::commands::TauriSink { app: app.handle().clone() });
            let queue = std::sync::Arc::new(crate::downloader::Queue::new(
                db.clone(),
                std::sync::Arc::new(TokioSleeper),
                std::sync::Arc::new(FsSpaceProbe),
                sink,
            ));
            let q = queue.clone();
            tauri::async_runtime::spawn(async move { q.run().await });
            app.manage(crate::commands::AppState {
                settings: std::sync::Mutex::new(None),
                db,
                queue,
                engine: tokio::sync::Mutex::new(None),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            crate::commands::save_settings,
            crate::commands::get_settings_view,
            crate::commands::test_connection,
            crate::commands::connect_engine,
            crate::commands::load_catalog,
            crate::commands::enqueue_download,
            crate::commands::pause_downloads,
            crate::commands::resume_downloads,
            crate::commands::cancel_download,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Real sleeper: tokio::time::sleep.
struct TokioSleeper;
impl crate::downloader::Sleeper for TokioSleeper {
    fn sleep<'a>(&'a self, secs: u64) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send + 'a>> {
        Box::pin(tokio::time::sleep(std::time::Duration::from_secs(secs)))
    }
}

/// Real disk probe: fs4 (rename per its 0.12 API if needed — e.g. available_space).
struct FsSpaceProbe;
impl crate::downloader::SpaceProbe for FsSpaceProbe {
    fn free_bytes(&self, dir: &std::path::Path) -> u64 {
        fs4::fs_space_available(dir).unwrap_or(0)
    }
}
```

- [ ] **Step 3: Compile + full test run**

Run: `cargo check && cargo test`
Expected: clean; all suites PASS.

- [ ] **Step 4: Verify the app launches**

Run: `pnpm --filter desktop tauri dev` (from repo root; kill it once the window appears)
Expected: window opens, no Rust panics in the terminal.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop && git commit -m "feat(desktop): tauri commands, engine wiring, event bridge"
```

---

### Task 13: UI — catalog, search, albums, download actions

**Files:**
- Create: `apps/desktop/src/lib/tauri.ts`, `src/lib/format.ts`, `src/catalog.ts`, `src/catalog.test.ts`, `src/components/{CatalogList,SearchBar,MediaTypeFilter}.tsx`; Modify: `App.tsx`, `apps/desktop/package.json`

**Interfaces:**
- Consumes: commands from Task 12 (`load_catalog`, `enqueue_download`, `@tauri-apps/plugin-dialog`'s `open`), shared types.
- Produces: `groupAlbums(rows: CatalogRow[]): AlbumGroup[]` where `AlbumGroup = { rows: CatalogRow[]; isAlbum: boolean }`; `albumCaption(group): string | null`; `formatBytes(n): string`; `formatDate(iso): string`; typed invoke wrappers in `src/lib/tauri.ts`.

- [ ] **Step 1: Add the shared package**

Run from `apps/desktop`: `pnpm add "@tgarchive/shared@workspace:*"`

- [ ] **Step 2: Create `src/catalog.ts` (exact content)**

```ts
export interface CatalogRow {
  row: {
    id: string;
    chat_id: number;
    message_id: number;
    media_type: string;
    file_unique_id: string;
    file_name: string | null;
    mime_type: string | null;
    file_size: number | null;
    media_group_id: string | null;
    sender_user_id: number | null;
    sender_name: string | null;
    caption: string | null;
    message_date: string;
    created_at: string;
    updated_at: string;
  };
  downloaded: boolean;
  unavailable: boolean;
}

export interface AlbumGroup {
  rows: CatalogRow[];
  isAlbum: boolean;
}

/** Group consecutive rows sharing a non-null media_group_id into albums. */
export function groupAlbums(rows: CatalogRow[]): AlbumGroup[] {
  const groups: AlbumGroup[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (
      last !== undefined &&
      last.isAlbum &&
      last.rows[0].row.media_group_id !== null &&
      last.rows[0].row.media_group_id === r.row.media_group_id
    ) {
      last.rows.push(r);
    } else if (r.row.media_group_id !== null) {
      groups.push({ rows: [r], isAlbum: true });
    } else {
      groups.push({ rows: [r], isAlbum: false });
    }
  }
  return groups;
}

export function albumCaption(group: AlbumGroup): string | null {
  for (const r of group.rows) {
    if (r.row.caption !== null) return r.row.caption;
  }
  return null;
}
```

- [ ] **Step 3: Create `src/catalog.test.ts` (exact content)**

```ts
import { albumCaption, groupAlbums, type CatalogRow } from "./catalog";

function r(id: string, media_group_id: string | null, caption: string | null = null): CatalogRow {
  return {
    row: {
      id,
      chat_id: -100,
      message_id: 1,
      media_type: "photo",
      file_unique_id: `u-${id}`,
      file_name: "a.jpg",
      mime_type: "image/jpeg",
      file_size: 1,
      media_group_id,
      sender_user_id: 1,
      sender_name: "S",
      caption,
      message_date: "2026-12-05T18:03:11.000Z",
      created_at: "2026-12-05T18:03:11.000Z",
      updated_at: "2026-12-05T18:03:11.000Z",
    },
    downloaded: false,
    unavailable: false,
  };
}

test("groups album rows and keeps order", () => {
  const groups = groupAlbums([r("1", null), r("2", "g1"), r("3", "g1"), r("4", null)]);
  expect(groups).toHaveLength(3);
  expect(groups[0].isAlbum).toBe(false);
  expect(groups[1].isAlbum).toBe(true);
  expect(groups[1].rows).toHaveLength(2);
  expect(groups[2].isAlbum).toBe(false);
});

test("album_group_takes_caption_from_first_non_null", () => {
  const group = groupAlbums([r("1", "g1", null), r("2", "g1", "my caption")])[0];
  expect(albumCaption(group)).toBe("my caption");
});

test("solo rows with no group stay single", () => {
  const groups = groupAlbums([r("1", null), r("2", null)]);
  expect(groups).toHaveLength(2);
  expect(groups.every((g) => !g.isAlbum)).toBe(true);
});
```

- [ ] **Step 4: Create `src/lib/format.ts` (exact content)**

```ts
export function formatBytes(n: number | null): string {
  if (n === null || n <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
```

- [ ] **Step 5: Create `src/lib/tauri.ts` (exact content)**

```ts
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { CatalogRow } from "../catalog";

export interface ListParams {
  q?: string;
  media_type?: string;
  chat_id?: number;
  limit?: number;
  offset?: number;
}

export const loadCatalog = (params: ListParams): Promise<CatalogRow[]> =>
  invoke("load_catalog", {
    params: { ...params, limit: params.limit ?? 50, offset: params.offset ?? 0 },
  });

export const enqueueDownload = (row: CatalogRow["row"], dir: string): Promise<string> =>
  invoke("enqueue_download", { row, dir });

export const openFolderDialog = (): Promise<string | null> =>
  open({ directory: true, multiple: false });

export const saveSettings = (api_base_url: string, bearer_key: string): Promise<void> =>
  invoke("save_settings", { api_base_url, bearer_key });

export const getSettingsView = (): Promise<{ configured: boolean; api_base_url: string | null }> =>
  invoke("get_settings_view");

export const testConnection = (api_base_url: string, bearer_key: string): Promise<void> =>
  invoke("test_connection", { api_base_url, bearer_key });

export const connectEngine = (): Promise<void> => invoke("connect_engine");

export const pauseDownloads = (): Promise<void> => invoke("pause_downloads");
export const resumeDownloads = (): Promise<void> => invoke("resume_downloads");
export const cancelDownload = (id: string): Promise<void> => invoke("cancel_download", { id });
```

- [ ] **Step 6: Create the three components + rework `App.tsx` (behavior pinned; minimal styling)**

`SearchBar.tsx`: text input; debounce 300 ms; on change calls `props.onSearch(value)`.
`MediaTypeFilter.tsx`: eight chips from `MEDIA_TYPES` (`import { MEDIA_TYPES } from "@tgarchive/shared"`); clicking one calls `props.onFilter(type)`; clicking the active chip calls `props.onFilter(null)`.
`CatalogList.tsx`: props `{ groups: AlbumGroup[]; onDownload(rows: CatalogRow["row"][]): void; chosenDir: string | null }`. Per row line: `file_name ?? file_unique_id`, `formatBytes(file_size)`, `sender_name ?? "Anonymous"`, `formatDate(message_date)`, ✓ badge when `downloaded`, ⊘ badge when `unavailable` (and its Download button disabled). Album group: one card with `albumCaption(group)` as title, "Download all N" button, then the row lines.
`App.tsx`: state `{ rows: CatalogRow[]; q: string; mediaType: string | null; chosenDir: string | null; loading: boolean }`; on mount, on q/mediaType change (debounced), on window `focus` (spec §Goals), and on a 60 s interval while visible: call `loadCatalog({ q, media_type: mediaType ?? undefined })`, then `setRows` (grouping happens at render via `groupAlbums`). First download click: if `chosenDir === null` → `openFolderDialog()` (user cancels ⇒ abort); then `onDownload` enqueues each chosen row via `enqueueDownload`.

- [ ] **Step 7: Run UI tests + build**

Run: `pnpm --filter desktop test && pnpm --filter desktop exec vite build`
Expected: 3 catalog tests PASS; build exits 0.

- [ ] **Step 8: Commit**

```bash
git add -A apps/desktop && git commit -m "feat(desktop): catalog ui with search, albums, and download actions"
```

---

### Task 14: UI — queue panel, settings, first run

**Files:**
- Create: `src/components/{QueuePanel,SettingsScreen,FirstRunGate}.tsx`, `src/lib/format.test.ts`; Modify: `App.tsx`, `src/lib/format.ts`

**Interfaces:**
- Consumes: Task 13's wrappers + `listen` from `@tauri-apps/api/event`; event channels `download://progress`, `download://flood`, `download://done`, `download://failed`, `download://unavailable` (payload shapes from Task 12's `TauriSink`).
- Produces: `speedEta(elapsedMs: number, bytes: number, total: number): { bps: number; etaSec: number | null }` (pure; `etaSec: null` when `bps === 0`).

- [ ] **Step 1: Add the failing test** — create `src/lib/format.test.ts`:

```ts
import { speedEta } from "./format";

test("speedEta_computes_from_elapsed", () => {
  expect(speedEta(1000, 5000, 50000)).toEqual({ bps: 5000, etaSec: 9 });
  expect(speedEta(0, 0, 100)).toEqual({ bps: 0, etaSec: null });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter desktop test`
Expected: FAIL — `speedEta` is not exported from `./format`.

- [ ] **Step 3: Append `speedEta` to `src/lib/format.ts` (exact content)**

```ts
export function speedEta(
  elapsedMs: number,
  bytes: number,
  total: number,
): { bps: number; etaSec: number | null } {
  if (elapsedMs <= 0 || bytes <= 0) return { bps: 0, etaSec: null };
  const bps = Math.round((bytes / elapsedMs) * 1000);
  const remaining = Math.max(total - bytes, 0);
  return { bps, etaSec: bps > 0 ? Math.ceil(remaining / bps) : null };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter desktop test`
Expected: PASS.

- [ ] **Step 5: Implement the components (behavior pinned)**

`FirstRunGate.tsx`: on mount calls `getSettingsView()`; while pending shows "Loading…"; if `configured === false` renders ONLY `SettingsScreen`; else renders `children`.
`SettingsScreen.tsx`: fields for base URL + bearer key (`type="password"` for the key); "Test connection" → `testConnection(url, key)` → ✓/✗ + the error message; "Save" → `saveSettings(...)` then `connectEngine()` then `getSettingsView()` to flip the gate.
`QueuePanel.tsx`: subscribe once to all five `download://…` channels via `listen`; keep a map `id → { name, bytes, total, state }`; render the active item's name, a progress bar (`bytes/total`), speed + ETA via `speedEta` (record the first `Progress` timestamp per item), a flood banner ("Telegram rate limit — resuming in {wait_seconds}s") while the latest `download://flood` is recent, and Pause/Resume/Cancel buttons wired to the three commands; failed rows show their error; `download://unavailable` rows are not shown here (they surface as catalog badges after refresh).
`App.tsx`: compose `FirstRunGate` → main layout (`SearchBar` + `MediaTypeFilter` + `CatalogList` + `QueuePanel` in a side/bottom panel).

- [ ] **Step 6: Run UI tests + build**

Run: `pnpm --filter desktop test && pnpm --filter desktop exec vite build`
Expected: PASS + exit 0.

- [ ] **Step 7: Commit**

```bash
git add -A apps/desktop/src && git commit -m "feat(desktop): queue panel, settings, and first-run flow"
```

---

### Task 15: End-to-end live verification ⚠️ OWNER-GATED (Task 1 credentials + deployed server-bot)

**Files:**
- Create: nothing (verification; fixes go through their owning task)

- [ ] **Step 1: Launch + first run** — `pnpm --filter desktop tauri dev`. FirstRunGate → SettingsScreen: enter the deployed server base URL + `DESKTOP_API_KEY` → Test connection ✓ → Save (connects the engine). Verify: `session.sqlite` exists in the app-data dir; no auth prompts in the terminal (bot sign-in is silent).
- [ ] **Step 2: Catalog renders the test group's media** — photo, album (one grouped card), >50 MB video; sizes/senders correct.
- [ ] **Step 3: Download the big video** — pick a folder; progress bar moves (≥1 event/second), file lands at the chosen path, byte count equals `file_size`, no `.part` remains. (If the ambient peer path fails with `PEER_ID_INVALID`, run the seeding drill: trigger `seed_peer_via_webhook_toggle` — have a member send any message in the group — and re-test; record the outcome.)
- [ ] **Step 4: Interrupt and resume** — start the video download, quit the app mid-transfer, relaunch, re-enqueue the same row. Verify: completes (resumed from `.part`), final size exact.
- [ ] **Step 5: Deleted message becomes unavailable** — delete the photo message in Telegram, attempt its download, restart the app. Verify: ⊘ badge persists across restart; queue moved on; server row untouched.
- [ ] **Step 6: Record evidence in the PR description; delete `apps/desktop/spike`** (`rm -r` + commit `chore: remove spike crate (findings live in session.rs)`).

---

### Task 16: Release build + runbook

**Files:**
- Create: `docs/runbook.md`; build artifacts (not committed)

- [ ] **Step 1: Build** — Run: `pnpm --filter desktop tauri build` → `apps/desktop/src-tauri/target/release/bundle/` contains `.app`/`.dmg` (macOS). Verify: the built app launches, settings persist across relaunch, one real download works from the built binary.
- [ ] **Step 2: Write `docs/runbook.md`** — sections: (a) distribution: share `.dmg`/`.exe` + `DESKTOP_API_KEY` via password manager only; (b) macOS first launch: Gatekeeper "unidentified developer" → right-click → Open (one-time; unsigned v1 per spec); (c) Windows first launch: SmartScreen → "More info" → "Run anyway" (build on a Windows machine: `pnpm --filter desktop tauri build`); (d) member offboarding: rotate `DESKTOP_API_KEY` + `TELEGRAM_BOT_TOKEN` in Vercel (spec §5.3) — old installs fail closed at `/api/config`; (e) lost laptop: same rotation; a stale session dies with the rotated token.
- [ ] **Step 3: Commit**

```bash
git add docs/runbook.md && git commit -m "docs: desktop distribution and secret-rotation runbook"
```
