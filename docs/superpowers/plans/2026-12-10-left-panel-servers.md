# Left Panel Multi-Server Rework — Implementation Plan (v2, reviewed)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework the desktop left panel into a server list: several servers, red/green status dots, collapsible server entries listing group names, chat selection filtering the file panel, and persisted UI state.

**Architecture:** `settings.json` grows from one `{api_base_url, bearer_key}` pair to `{ servers: [{id, api_base_url, bearer_key}] }` (legacy file migrated on load — landed in Task 1). Rust gains per-server commands: `fetch_chats` (new `GET /api/chats` client), `probe_servers` (status dot), `load_catalog(server_id, …)`, `enqueue_download(server_id, …)`. **Download routing is per item, not per enqueue:** `DownloadItem` carries `server_id`; at item start the serial queue resolves the source through an injected async resolver backed by a per-server engine map (`server_id → Arc<GrammersSource>`), connecting a server lazily on first download and keeping engines warm. There is no global `set_source`, no `connect_engine` command, no auto-connect on page load (the resolver replaces all three). Sessions are per server (`session-<id>.sqlite`); the legacy `session.sqlite` is not adopted — bot re-auth is silent — it remains the libsql warmup db opened at setup. The frontend reworks `AppSidebar` into a ZCode-projects-style server tree (no chevron — row click selects + toggles expansion; hover reveals edit/delete icons on the right; status dot sits after the server icon), moves chat selection into `App.tsx`, filters the catalog by `chat_id` (already supported end-to-end on the server and in `ListParams` — all topics of a group arrive in one flat list), and persists `{selectedServerId, selectedChatId, expandedServerIds}` to `localStorage`.

**Tech Stack:** Tauri 2 Rust (commands, reqwest), React 19 + TypeScript, Tailwind v4 tokens + Base UI shadcn components, lucide icons, vitest + RTL, `cargo test`.

**Spec:** this plan is self-contained (no separate spec doc).

## v2 review findings (why the rewrite)

1. **Enqueue-time engine swap routed downloads through the wrong bot** (v1 design). The queue is serial and takes its source at *item start*; enqueue A1,B1,A2 left the global source at A, so B1 would download with server A's bot — file ids are bot-scoped, that fails or worse downloads nothing. Fixed: per-item routing + engine map (Task 2).
2. **Single-slot engine caused reconnect churn** — every cross-server enqueue re-keyed MTProto. Engines are now cached per server and connected once.
3. **Legacy `session.sqlite` adoption was dead weight** — bot re-auth is silent and non-interactive, so adoption saved nothing user-visible and cost rename logic + a first-server flag. Dropped.
4. **`connect_engine` command + auto-connect became dead code** under lazy connect — removed; the async-dispatch regression test repoints at `fetch_chats`.
5. **Chat selection is server-scoped** — v1 never cleared the chat when switching servers, so refresh sent server B + a chat id from server A's namespace: a silently empty panel. Switching servers now clears chat selection.
6. **Groups-fetch failure showed "No groups yet."** — dishonest. It now shows "Failed to load groups."
7. **Delete/edit left orphans** — delete_server now drops the engine + session file; an edit that changes the URL wipes the engine + session too (a different deployment has different bot credentials; a stale auth key can brick connect).

## Requirements → tasks

| # | Requirement | Where |
|---|---|---|
| 1 | Rename Settings → "Add server" | Task 4 |
| 2 | List several servers in the left panel | Tasks 1–4 |
| 3 | Red/green status dot per server | Tasks 2, 4 |
| 4 | Collapsible server entry listing group names | Tasks 2, 4 |
| 5 | Server icon on the left of each server element | Task 4 |
| 6 | Selected chat filters the file panel; all topics in one list | Task 4 (`chat_id` filter, server-side already done) |
| 7 | Persist expanded/collapsed + selected chat (and selected server) | Task 4 (`localStorage`) |
| 8 | Unavailable selected server/chat → empty file panel | Task 4 (load failure → `rows: []`, existing path) |
| + | **Owner addition:** server edit + delete, icons on the row's right | Tasks 1, 2, 4 |

## Global Constraints

- **Ponytail `full`**: implement the 8 points plus the owner-approved additions (server edit/delete icons on the row). No topic sub-tree in the sidebar (groups only — requirement 4), no server rename field. Listed in Decisions for owner veto.
- UI rules per `apps/desktop/docs/ui.md`: tokens only (`bg-success`, `bg-destructive` exist; no raw colors), Base UI only (no Radix — drift guard), native `title=` tooltips, compact density, `size-3.5` icons, pane header `h-11` untouched.
- Bearer keys never leave Rust: `list_servers` / `get_settings_view` expose `id` + `api_base_url` (view) or `configured` only.
- Desktop hand-rolls its wire types (house pattern, `catalog.ts`); `ChatRow` mirrors `packages/shared` `ChatRowSchema` (`{id, parent_id, name}` — timestamps ignored by serde).
- New commands take snake_case invoke args (`#[tauri::command(rename_all = "snake_case")]`) — the repo's existing pattern.
- **The queue stays serial**; the resolver is only ever called from `process()`, so it needs no concurrent-connect guard (noted in code).
- Sessions are per server: `session-<server_id>.sqlite`. No legacy adoption. `session.sqlite` stays as the libsql warmup db (the open order vs. rusqlite's state.sqlite is load-bearing — see the comment in `lib.rs`).
- Known limitation, accepted: the downloads table keys by `file_unique_id` globally; bot-scoped ids from two different servers could in theory collide. Negligible; no schema change.
- Probes use `GET /api/config` (same endpoint `test_connection` uses) and the reqwest client gains a 10s timeout so a dead server turns red instead of hanging the UI.
- Run `export PATH="$HOME/.cargo/bin:$PATH"` before `cargo test` (rustup is not on the default PATH).
- Frontend gate per task: `pnpm --filter desktop test && cd apps/desktop && pnpm exec tsc --noEmit`; Rust gate: `cargo test` in `apps/desktop/src-tauri`; root `pnpm test` before each commit.
- Never edit on `main`; conventional commit per task, messages given below.

## Decisions (owner can veto at review)

1. **Server label** = URL host (`new URL(base).host`, e.g. `your-app.vercel.app`). No stored name field.
2. **Status dot** = last HTTP probe result: green `bg-success`, red `bg-destructive`, muted while probing/unknown. Probe on launch, every 60s, and after add/edit/delete. (Owner-approved.)
3. **Row layout** (ZCode-projects style): `[Server icon] [dot] host ……… [Pencil] [Trash2]` — status sits with the identity, not next to the actions; edit/delete are hover-revealed (`opacity-0 group-hover:opacity-100`) and `stopPropagation` on click. (Owner-approved interaction model.)
4. **No chat selected** → panel shows all files of the selected server (current behavior, scoped to the server). No server selected → empty panel with a "Select a server" hint.
5. **Switching servers clears the selected chat** — chat ids are server-scoped namespaces; keeping the old chat would silently filter the new server to nothing. (Finding 5.)
6. **Clicking the active chat clears the selection** — the MediaTypeFilter "click the active segment to clear" pattern.
7. **Load failure** (server down, key bad) → panel shows no files + the existing "Connection failed: …" note; a chat with zero files → "No files in the catalog yet." Panel is never populated with another server's rows. (Owner-approved.)
8. **Chats fetch lazily on expand** (and refetch on every expand). Groups only (`parent_id === 0`), `name ?? "Unnamed group"`. States: loading → "Loading groups…", failure → "Failed to load groups.", empty → "No groups yet."
9. **Delete asks for confirmation** via the installed dialog plugin (`ask()`); deleting the selected server clears the selection and the panel shows the hint. **Edit** reuses the server form: URL prefilled, blank key keeps the existing key; a URL change or a delete wipes that server's engine + session file (next download re-keys fresh).
10. **Persistence** = `localStorage` key `tgarchive-ui-state-v1` (`{selectedServerId, selectedChatId, expandedServerIds}`), read on mount with try/catch, written on change; dangling ids (server/chat no longer exists) are dropped on restore.

## Review Focus

1. **Per-item routing is the heart of the branch**: two sources keyed by server id; items A1,B1,A2 all download via their own server's source (no cross-bot leakage), a resolver error fails only that item with the reason. Pinned in Task 2 downloader tests.
2. **Keys stay in Rust** — no command returns `bearer_key`. Pinned by asserting `list_servers`/`get_settings_view` response shapes in tests.
3. **Unknown `server_id`** in `load_catalog`/`fetch_chats`/resolver → clean error (panel/panel-row goes empty), never a panic. Pinned in Task 2 tests.
4. **The engines-map lock is never held across an await** (connect happens after a fast-path miss, re-lock only to insert). Pinned by review + the serial-queue note in code.
5. **Deleting the selected server clears dangling UI state** (selection, expansion, chats cache) — the panel falls back to the "Select a server" hint, never another server's files. Pinned in Task 4 test.
6. **`localStorage` restore tolerates corrupt JSON and dangling ids**. Pinned in Task 4 test.
7. **No Radix imports, tokens only** — drift guard test must stay green.

---

### Task 1: Multi-server settings storage (Rust) — **LANDED (`78f8074`, owner-approved to keep)**

`settings.rs` now stores `Settings { servers: Vec<ServerEntry{id, api_base_url, bearer_key}> }` with legacy-file migration on load; commands `list_servers`, `add_server`, `update_server` (blank key keeps old; resets `AppState.engine`), `delete_server` (resets engine), `get_settings_view` → `{configured}`; `AppState.settings: Mutex<Vec<ServerEntry>>`. Tests: cargo 41/41, root pnpm 65/65. Do not redo. Task 2 replaces the Task-1 `*state.engine = None` reset lines with engines-map removal.

---

### Task 2: Per-server engines, per-item routing, chats + probe commands (Rust)

**Files:**
- Modify: `apps/desktop/src-tauri/src/api.rs`
- Modify: `apps/desktop/src-tauri/src/session.rs`
- Modify: `apps/desktop/src-tauri/src/downloader.rs`
- Modify: `apps/desktop/src-tauri/src/commands.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs`

**Interfaces:**
- `api.rs`: `ArchiveClient::new` builds the reqwest client with `.timeout(Duration::from_secs(10))`; new `pub struct ApiChatRow { pub id: i64, pub parent_id: i64, pub name: Option<String> }` (serde ignores timestamps); `pub async fn list_chats(&self) -> Result<Vec<ApiChatRow>, ApiError>` → `GET /api/chats`, parses `{data: [...]}`.
- `session.rs`: `pub fn session_path_for(app_data: &Path, server_id: &str) -> PathBuf` → `session-<server_id>.sqlite`. `session_path` (legacy name) stays for the warmup. **No adoption logic.**
- `downloader.rs`:
  - `DownloadItem` gains `pub server_id: String`.
  - `Queue::new` replaces `set_source` with an injected resolver: `pub trait SourceResolver: Send + Sync { fn resolve<'a>(&'a self, server_id: &'a str) -> Pin<Box<dyn Future<Output = Result<Arc<dyn DownloadSource>, String>> + Send + 'a>>; }` — `Queue { resolver: Arc<dyn SourceResolver>, … }`, and the `source` field is **removed**.
  - `process()` starts with `let source = match self.resolver.resolve(&item.server_id).await { Ok(s) => s, Err(e) => { fail(&id, format!("engine unavailable: {e}")); …; return; } };` — replacing the `self.source.lock()` clone. The queue is serial; the resolver is never called concurrently (code comment).
  - Existing tests: the fixture injects a `FixedResolver(Arc<MockSource>)`; all current downloader tests keep asserting the same events.
- `commands.rs`:
  - `AppState.engine: tokio::sync::Mutex<Option<Arc<Engine>>>` → `pub engines: tokio::sync::Mutex<HashMap<String, Arc<GrammersSource>>>`.
  - `connect_engine` command and `connect_engine_flow` are **removed**; replaced by `pub(crate) async fn ensure_source<R: tauri::Runtime>(app: &AppHandle<R>, server_id: &str) -> Result<Arc<GrammersSource>, String>`: fast-path map hit (lock released before any await); miss → settings lookup by id (`Err("unknown server")`) → `/api/config` → `session_path_for` + `open_or_create` → `session::connect` → build `Arc<GrammersSource>` → insert → return. Keep the staged `eprintln!("[connect] …")` logging.
  - `update_server`: resets engine → removes `engines` entry for `id`; if the URL changed, also best-effort remove `session-<id>.sqlite`. `delete_server`: removes entry + engines-map entry + best-effort removes the session file.
  - `load_catalog(server_id, params)` (rename_all snake_case): resolve entry by id → per-server `ArchiveClient`; unknown id → `Err("unknown server")`.
  - `fetch_chats(server_id) -> Vec<ApiChatRow>`: per-server client → `list_chats`; unknown id → `Err("unknown server")`.
  - `probe_servers() -> Vec<ServerView{id, ok: bool}>`: one `get_config()` per server via `futures::future::join_all`; `ok = is_ok()`.
  - `enqueue_download(server_id, row, dir)`: sets `item.server_id`; still sync (the routing happens at item start).
  - The mock-runtime dispatch regression test repoints at `fetch_chats` (`InvokeBody::Json(json!({"server_id": "srv-test"}))` against the dead-port settings) — it must still settle (not hang) and fail fast with a network error.
- `lib.rs`: `Queue::new` gains `Arc<EngineResolver{app}>` (implements `SourceResolver` by calling `ensure_source`); the `on_page_load` auto-connect block is **deleted**; `generate_handler` drops `connect_engine`, adds `fetch_chats`, `probe_servers` (list/add/update/delete landed in Task 1); the session warmup at setup is untouched.

- [ ] **Step 1: Failing tests** — `api.rs`: axum mock serves `/api/chats` (rows incl. `name: null`, timestamp fields ignored), 401 → `Unauthorized`. `session.rs`: `session_path_for` naming. `downloader.rs`: (a) two `MockSource`s behind a `MapResolver{"a"→srcA, "b"→srcB}` — enqueue a,b,a and assert every item's bytes came from its own source (MockSource records per instance) and all three `Done`; (b) resolver `Err` → item `Failed` with the reason, next item still runs. `commands.rs`: dispatch test repointed and RED first (invoke `fetch_chats` on a build where it doesn't exist).
- [ ] **Step 2: Implement** per Interfaces (resolver, engine map, `ensure_source`, commands, `lib.rs` wiring).
- [ ] **Step 3: Verify** `cargo test`, root `pnpm test`, then `cargo build` to catch handler-signature drift.
- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/api.rs apps/desktop/src-tauri/src/session.rs apps/desktop/src-tauri/src/downloader.rs apps/desktop/src-tauri/src/commands.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(desktop): per-server engines with per-item download routing, chats+probe commands"
```

---

### Task 3: Mock harness covers the new commands

**Files:**
- Modify: `apps/desktop/src/mocks/mockRuntime.ts`
- Modify: `apps/desktop/src/mocks/mockRuntime.test.ts`
- Modify: `apps/desktop/src/lib/tauri.ts` (types + wrappers only: `listServers`, `addServer`, `updateServer`, `deleteServer`, `fetchChats`, `probeServers`; `loadCatalog` gains `server_id`; `enqueueDownload` gains `server_id`; `getSettingsView` → `{configured}`; `saveSettings` + `connectEngine` **removed**)

**Interfaces:**
- Mock state: two servers (`srv-1` green → host `alpha.local`, `srv-2` red → host `beta.local`), chats for `srv-1` = two groups (`-100111` "Design Team", `-100222` "Releases") + one topic row (parent `-100111`, name `null`) to prove groups-only filtering; `srv-2` chats = one group. `load_catalog` filters by `server_id` + `chat_id` (mock rows get two chat_ids) and fails for `srv-2` (simulating req 8: red server → empty panel). `probe_servers` returns the fixed statuses; `add_server` appends a green entry; `update_server` mutates the entry (blank key keeps the old one); `delete_server` removes it. The `save_settings` and `connect_engine` mock entries are dropped.

- [ ] **Step 1: Update mock + its test** (invoke routing table gains the new commands; test asserts chat filtering and the red-server failure path).
- [ ] **Step 2: Verify** `pnpm --filter desktop test && cd apps/desktop && pnpm exec tsc --noEmit`.
- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src/mocks/mockRuntime.ts apps/desktop/src/mocks/mockRuntime.test.ts apps/desktop/src/lib/tauri.ts
git commit -m "chore(desktop): mock harness multi-server support"
```

---

### Task 4: Left panel UI — server tree, selection, persistence

**Files:**
- Modify: `apps/desktop/src/components/AppSidebar.tsx` (+ its test — rewritten)
- Rename: `apps/desktop/src/components/SettingsScreen.tsx` → `ServerFormScreen.tsx` (+ test updated)
- Modify: `apps/desktop/src/components/FirstRunGate.tsx` (+ test)
- Modify: `apps/desktop/src/App.tsx`
- Create: `apps/desktop/src/lib/uiState.ts` (+ `uiState.test.ts`)

**Interfaces:**
- `AppSidebar` props: `servers: {id, api_base_url}[]`, `statusById: Record<string, boolean | undefined>`, `chatsByServer: Record<string, ChatRow[] | "loading" | "failed">`, `selectedServerId: string | null`, `selectedChatId: number | null`, `expandedIds: string[]`, callbacks `onServerRowClick` (select + toggle), `onSelectChat`, `onEditServer`, `onDeleteServer`, `onOpenAddServer`.
  - Server row (ZCode projects style, **no chevron**): `[Server icon size-3.5] [dot size-2 rounded-full — bg-success | bg-destructive | bg-muted-foreground, title = host + status] [host label] … right: hover-revealed Pencil/Trash2 icon buttons (ghost size="xs", group-hover, stopPropagation)`. Row click = select + toggle expansion. Ghost `size="xs"` rows, selected row `bg-muted` (MediaTypeFilter's active pattern).
  - Expanded children: groups only (`parent_id === 0`), `name ?? "Unnamed group"`, indented ghost rows; click = select chat (highlighted when selected; clicking the active chat clears). `"loading"` → muted "Loading groups…"; `"failed"` → muted "Failed to load groups."; empty → muted "No groups yet."
  - Collapsed 40px rail: server icons with a small dot badge, Plus button; all labels hidden.
  - Bottom button: `Plus` icon, label **"Add server"**, `title="Add server"`.
- `ServerFormScreen` (rename of `SettingsScreen.tsx`, mode prop): `mode: "add"` → title "Add server", Save → `addServer` → `onAdded(id)`; `mode: "edit"` + `server: {id, api_base_url}` → title "Edit server", URL prefilled, key input empty with placeholder "Leave blank to keep the current key", Save → `updateServer(id, url, key || undefined)` → `onSaved(id)`. Test connection kept; Close kept only when re-entered from the main UI (`onClose`); first-run render has no Close.
- `FirstRunGate`: gate = `getSettingsView().configured` (shape from Task 1); zero servers → form in add mode.
- `App.tsx`: owns `servers`, `statusById`, `chatsByServer`, `selectedServerId`, `selectedChatId`, `expandedIds`, `formMode: null | "add" | "edit"` + `editingId`; loads servers + probes on mount, probes every 60s and after form save (which also selects the saved server) and after delete; `onServerRowClick(id)` selects and toggles expansion; **switching the selected server clears `selectedChatId`** and refetches chats on expand; `onDeleteServer(id)` → `ask()` confirm → `deleteServer` → clear selection/expansion/chats if they pointed at it; restore/persist UI state via `lib/uiState.ts`; `refresh` sends `{server_id, chat_id}` (also in the focus/interval handlers' deps); no server selected → hint text, no fetch; fetch failure → `rows: []` + existing error note (req 8).
- `lib/uiState.ts`: `UiState {selectedServerId: string | null; selectedChatId: number | null; expandedServerIds: string[]}`, key `tgarchive-ui-state-v1`, corrupt JSON → defaults, `servers` list passed in for dangling-id cleanup.

- [ ] **Step 1: Failing tests** — `uiState.test.ts` (round-trip, corrupt JSON → defaults, dangling ids dropped). `AppSidebar.test.tsx` rewrite: renders hosts + dot classes, row click fires `onServerRowClick`, group rows only when expanded + click selects chat + active chat click clears, edit/delete buttons fire with stopPropagation, "Add server" label, "Failed to load groups." state. `ServerFormScreen.test.tsx`: add mode calls `addServer`; edit mode prefills URL and calls `updateServer` with the id. `FirstRunGate.test.tsx`: zero servers → gate shows the form.
- [ ] **Step 2: Implement** per Interfaces.
- [ ] **Step 3: Verify + visual check** — `pnpm --filter desktop test && cd apps/desktop && pnpm exec tsc --noEmit`; `pnpm dev` → screenshot `http://localhost:1420/?mock=1` (server rows, dots, expanded groups, chat selection, hover edit/delete, empty panel on the red server; collapsed rail). **Hard stop: post screenshots for owner approval of the look before finishing the task.**
- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src/components/AppSidebar.tsx apps/desktop/src/components/AppSidebar.test.tsx apps/desktop/src/components/ServerFormScreen.tsx apps/desktop/src/components/ServerFormScreen.test.tsx apps/desktop/src/components/SettingsScreen.tsx apps/desktop/src/components/SettingsScreen.test.tsx apps/desktop/src/components/FirstRunGate.tsx apps/desktop/src/components/FirstRunGate.test.tsx apps/desktop/src/App.tsx apps/desktop/src/lib/uiState.ts apps/desktop/src/lib/uiState.test.ts
git commit -m "feat(desktop): left panel server list with status dots, collapse, chat selection"
```

---

### Task 5: Docs

**Files:**
- Modify: `apps/desktop/docs/architecture.md`
- Modify: `apps/desktop/docs/ui.md`

**Updates:**
- `architecture.md`: settings shape (servers list + legacy migration), the Tauri IPC command set (`list_servers`, `add_server`, `update_server`, `delete_server`, `fetch_chats`, `probe_servers`, `load_catalog(server_id, …)`, `enqueue_download(server_id, …)`), **per-item download routing** (`DownloadItem.server_id` → `SourceResolver` → per-server engine map, serial-queue note, lazy connect, no auto-connect), per-server session files (legacy `session.sqlite` = warmup db only), edit/delete engine + session cleanup, UI-state persistence location, and the `file_unique_id` cross-server caveat.
- `ui.md`: component-map row for the sidebar server tree (dot tokens, row-click toggle, groups-only children, hover edit/delete).

- [ ] **Step 1: Update docs** per above.
- [ ] **Step 2: Verify** root `pnpm test && pnpm build` (docs-only, same gate).
- [ ] **Step 3: Commit**

```bash
git add apps/desktop/docs/architecture.md apps/desktop/docs/ui.md
git commit -m "docs(desktop): multi-server left panel architecture and UI notes"
```

---

## Deferred (out of scope, ponytail)

- Topic sub-tree in the sidebar (groups only per requirement 4).
- Server display-name field (host is shown today); server reordering.
- Reconnect-on-interval for engines (probes only track HTTP reachability).
- Per-server download-history partitioning (`file_unique_id` collision caveat stands).
