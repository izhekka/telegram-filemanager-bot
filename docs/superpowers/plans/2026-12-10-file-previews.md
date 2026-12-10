# File Previews Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Selected-file thumbnail previews in the desktop app — MTProto-fetched Telegram thumbs, cached in `app-data/thumbnails/`, shown in a Preview section above the Downloads queue.

**Architecture:** New Rust `thumbs.rs` (cache + variant pick + mime sniff + one `get_thumbnail` command bypassing the download queue) plus a per-server connect guard in `ensure_source`; UI adds FileTable row selection, a `PreviewPanel`, and splits `DownloadsAside` into Preview (top) + Downloads (bottom). No server or `packages/shared` changes.

**Tech Stack:** Tauri 2, grammers-client 0.12 (`thumbs()`, `PhotoSize: Downloadable`, `iter_download`), React 19 + vitest/RTL, Tailwind v4 tokens.

**Spec:** `docs/superpowers/specs/2026-12-10-file-previews-design.md`

## Global Constraints

- Ponytail `full`; TDD: failing test before each production change; suite green after every task (`pnpm test` + `cd apps/desktop/src-tauri && cargo test`).
- Never touch the `-webkit-user-select` block in `apps/desktop/src/index.css`.
- UI colors via tokens only (`bg-accent`, `bg-muted`, `border-border`, …); Base UI only — no Radix imports.
- Thumbs must never enqueue into the serial download queue (separate command, direct engine call).
- No changes to `apps/server` or `packages/shared`.
- Conventional commits, one commit per task; never edit on `main` (work happens on `feature/file-previews`).
- Owner decisions pinned by the spec: toggle = C (whole panel hides as today); audio/voice/unavailable rows never fetched; `.none` negative markers persisted; base64 data URLs to the UI; no cache eviction.

## Review Focus

- Same thumb re-downloaded on the 60s catalog refresh → pinned by Task 1/3 cache-hit tests (disk hit returns before any source call).
- Thumb connect racing a download connect double-opens a session → Task 2 pins guard serialization (same-Arc tests); the post-guard engines re-check is the actual double-connect fix — a live-client race can't be unit-tested, so it is explicitly flagged for the end-of-branch fresh reviewer.
- Selecting an audio/voice or unavailable row touching MTProto → pinned by Task 6 skip test.
- Unsniffable thumb bytes (sticker vector `Path` sizes) rendering a broken image → pinned by Task 1 sniff test + Task 3 marker test.
- Selected row vanishing on refresh leaving a stale preview/fetch → pinned by Task 7 refresh-clears-selection test.

---

### Task 1: Rust `thumbs.rs` — pure parts (cache, sniff, pick)

**Files:**
- Create: `apps/desktop/src-tauri/src/thumbs.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs` (add `mod thumbs;`)
- Test: same file, `#[cfg(test)] mod tests`

**Interfaces (produces; later tasks rely on these exact names):**
- `pub fn thumb_dir(app_data: &Path) -> PathBuf` — `app_data.join("thumbnails")`
- `pub fn find_cached(dir: &Path, uid: &str) -> std::io::Result<Option<(&'static str, Vec<u8>)>>` — scans `.jpg`/`.webp`/`.png`; `Ok(None)` = miss
- `pub fn store(dir: &Path, uid: &str, mime: &'static str, bytes: &[u8]) -> std::io::Result<()>` — creates dir, writes `<uid>.<ext>`
- `pub fn has_none_marker(dir: &Path, uid: &str) -> bool` / `pub fn write_none_marker(dir: &Path, uid: &str) -> std::io::Result<()>` — 0-byte `<uid>.none`
- `pub fn sniff_mime(bytes: &[u8]) -> Option<&'static str>` — `image/jpeg` (`ff d8`), `image/webp` (`RIFF` + `WEBP` at 8), `image/png`; anything else `None`
- `pub fn pick_thumb(thumbs: Vec<grammers_client::media::PhotoSize>) -> Option<grammers_client::media::PhotoSize>` — rule below
- `pub fn data_url(mime: &str, bytes: &[u8]) -> String`

`pick_thumb` rule (pinned by tests): among located variants (`to_raw_input_location()` = `Some`, i.e. `Size`/`Progressive`) prefer the smallest `PhotoSize::size()` bytes whose max(width, height) is in `200..=640`; else the smallest located; else the first inline variant (`Cached` before `Stripped` before `Path`); empty list → `None`. Dims only exist on `Size`/`Cached`/`Progressive` concrete structs (`width`/`height` pub); treat missing dims as 0.

- [ ] **Step 1: Write failing tests** — sniff: jpeg magic, webp magic, png magic, unknown → `None`; store→find_cached roundtrip; missing dir → `Ok(None)`; marker write→detect; pick_thumb: located 800px + located 320px → 320px wins; only 800px located → 800px; only `Stripped` → it; empty vec → `None`; data_url contains mime prefix and base64 body. Construct grammers values via `tl::enums::PhotoSize` variant structs (`grammers_tl_types::types::PhotoSizeSize { .. }` etc.) and `PhotoSize::from(...)` — exact constructor names verified against `~/.cargo/registry/src/*/grammers-tl-types-0.12.0/`.
- [ ] **Step 2: Run** `cargo test -p` … in `apps/desktop/src-tauri`: `cargo test thumbs` — expect FAIL (module empty/missing).
- [ ] **Step 3: Implement** the seven functions; no I/O beyond the listed cache ops.
- [ ] **Step 4: Run** `cargo test thumbs` — PASS; full `cargo test` still green.
- [ ] **Step 5: Commit** `feat(desktop): thumbnail cache, sniffing, variant pick`

### Task 2: Per-server connecting guard in `ensure_source`

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands.rs` (AppState field, `ensure_source` body, stale comment)
- Modify: `apps/desktop/src-tauri/src/downloader.rs` (comment at ~line 78 only if it repeats the never-concurrent claim)
- Test: `commands.rs` `#[cfg(test)]`

**Interfaces:**
- Consumes: existing `ensure_source(app, server_id) -> Result<Arc<GrammersSource>, String>` (commands.rs ~216).
- Produces: `AppState.connect_guards: std::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>` and `fn connect_guard(&self, server_id: &str) -> Arc<tokio::sync::Mutex<()>>` on `AppState` (insert-or-get). `ensure_source`'s public signature unchanged.

Behavior: fast-path engines hit returns immediately (lock released, no guard taken). On miss, acquire the guard mutex; **after acquiring, re-check the engines map** (a racing connect may have finished while we waited) and return its source if present; otherwise run the existing connect body while holding the guard. Serial-call behavior identical.

- [ ] **Step 1: Write failing test** — `connect_guard_same_arc_for_same_server` (two calls, same `Arc` pointer); `connect_guard_different_arc_per_server`. Plus a doc-level assertion is not possible for the double-check — keep the double-check covered by code review note in commit message.
- [ ] **Step 2: Run** `cargo test connect_guard` — FAIL (method missing).
- [ ] **Step 3: Implement** the field + method + `ensure_source` rework (guard, double-check, hold through connect); fix the "never called concurrently" comments in both files.
- [ ] **Step 4: Run** full `cargo test` — PASS.
- [ ] **Step 5: Commit** `fix(desktop): serialize per-server engine connects (thumb vs download race)`

### Task 3: `get_thumbnail` command + fetch source

**Files:**
- Create: fetch source inside `thumbs.rs` (`ThumbSource` trait + `GrammersThumbSource`)
- Modify: `apps/desktop/src-tauri/src/commands.rs` (command + `AppState.thumbs_memo`), `apps/desktop/src-tauri/src/lib.rs` (register in `generate_handler`)
- Test: `thumbs.rs` `#[cfg(test)]`

**Interfaces:**
- Consumes: Task 1 fns; `ensure_source` (Task 2).
- Produces: `#[tauri::command] pub async fn get_thumbnail<R: tauri::Runtime>(app: AppHandle<R>, server_id: String, chat_id: i64, message_id: i64, file_unique_id: String) -> Result<Option<String>, String>` — `Ok(None)` = no thumb; `Err` = transient failure. `AppState.thumbs_memo: std::sync::Mutex<HashMap<String, String>>` (uid → data URL). Testable core: `pub async fn resolve_thumbnail<S: ThumbSource>(dir: &Path, memo: &Mutex<HashMap<String, String>>, src: &S, chat_id: i64, message_id: i64, uid: &str) -> Result<Option<String>, String>` where
  `#[async_trait] pub trait ThumbSource: Send + Sync { async fn fetch_thumb(&self, chat_id: i64, message_id: i64) -> Result<Vec<u8>, ThumbFetchError>; }` and
  `pub enum ThumbFetchError { Gone, NoMedia, FloodWait(i64), Transport(String) }`.

`resolve_thumbnail` flow (each branch pinned by a test): disk hit → data URL, source never called; `.none` marker → `Ok(None)`, source never called; memo hit → data URL, source never called; fetch → `sniff_mime`: `None` → write marker + `Ok(None)`; else store + memoize + `Ok(Some(url))`; any `ThumbFetchError` (flood mapped from RPC 420 in `GrammersThumbSource`, same pattern as `source.rs`) → `Err`, **no marker, no memo**.

`GrammersThumbSource { client: Client, view: Arc<SessionViewAdapter> }`: resolve peer → `get_messages_by_id` → `media()` → `Photo::thumbs()` / `Document::thumbs()` / empty for other media → `pick_thumb` → `iter_download(&size)` collect bytes. Deleted message → `Gone`; no media → `NoMedia`.

- [ ] **Step 1: Write failing tests** with a `FakeSource` (call counter, canned bytes/error): the six `resolve_thumbnail` branches above.
- [ ] **Step 2: Run** `cargo test resolve_thumbnail` — FAIL.
- [ ] **Step 3: Implement** trait, core, grammers source, command wiring (dir = `thumbs_dir(app_data)` from `app.path()`), flood mapping, registration.
- [ ] **Step 4: Run** full `cargo test` — PASS.
- [ ] **Step 5: Commit** `feat(desktop): get_thumbnail command with cached MTProto thumb fetch`

### Task 4: TS `getThumbnail` wrapper + mock runtime stub

**Files:**
- Modify: `apps/desktop/src/lib/tauri.ts`
- Modify: `apps/desktop/src/mocks/mockRuntime.ts` (add `get_thumbnail` case)
- Test: `apps/desktop/src/lib/tauri.test.ts` (new) or extend an existing lib test file if the project groups them

**Interfaces:**
- Produces: `export type ThumbTarget = { chat_id: number; message_id: number; file_unique_id: string }`; `export function getThumbnail(serverId: string, t: ThumbTarget): Promise<string | null>`. Module-level in-flight map keyed by `file_unique_id`: concurrent calls with the same key share one promise (StrictMode double-invoke + double-click dedupe); entry removed on settle.

Mock runtime: `case "get_thumbnail"` → thumbable `media_type` (`photo`/`video`/`animation`/`video_note`/`sticker`/`document`) → `Promise.resolve(TINY_JPEG_DATA_URL)` (1×1 jpeg constant); others → `Promise.resolve(null)`.

- [ ] **Step 1: Write failing tests** — same key twice before settle → exactly one `invoke` call; different keys → two; after settle, a new call invokes again (map cleared).
- [ ] **Step 2: Run** `pnpm --filter desktop test -- tauri` — FAIL.
- [ ] **Step 3: Implement** wrapper + mock case.
- [ ] **Step 4: Run** `pnpm --filter desktop test` — PASS.
- [ ] **Step 5: Commit** `feat(desktop): getThumbnail wrapper with in-flight dedupe + mock stub`

### Task 5: FileTable row selection

**Files:**
- Modify: `apps/desktop/src/components/FileTable.tsx`
- Modify: `apps/desktop/src/App.tsx` (call site passes new props) — compile-only here; selection state lands in Task 7
- Test: `apps/desktop/src/components/FileTable.test.tsx`

**Interfaces:**
- Produces: FileTable `Props` gains `selectedUniqueId: string | null` and `onSelect: (row: CatalogRow) => void`.

Behavior: `TableRow` `onClick={() => onSelect(r)}`; selected row className gains `bg-accent` (token only); the download `Button` `onClick` calls `e.stopPropagation()` before `onDownload` so a download click never changes selection. Existing tests updated for the two new required props.

- [ ] **Step 1: Write failing tests** — click row calls `onSelect` with that row; selected row renders `bg-accent`; download-button click does NOT call `onSelect` (stopPropagation).
- [ ] **Step 2: Run** `pnpm --filter desktop test -- FileTable` — FAIL.
- [ ] **Step 3: Implement** props + handlers + highlight.
- [ ] **Step 4: Run** `pnpm --filter desktop test -- FileTable` — PASS.
- [ ] **Step 5: Commit** `feat(desktop): file table row selection`

### Task 6: PreviewPanel

**Files:**
- Create: `apps/desktop/src/components/PreviewPanel.tsx`
- Test: `apps/desktop/src/components/PreviewPanel.test.tsx`

**Interfaces:**
- Consumes: `getThumbnail` (Task 4), `CatalogRow` (`row` + `unavailable`).
- Produces: `export default function PreviewPanel({ serverId, selected }: { serverId: string | null; selected: CatalogRow | null })`.

States: no `selected`/`serverId` → hint "Select a file to preview"; `selected.row.media_type` in `{audio, voice}` or `selected.unavailable` → type icon + name, `getThumbnail` never called; else loading spinner → `getThumbnail`: resolves URL → centered `<img alt={name}>` + name below; resolves `null` → icon + name; rejects → short error line. Stale-response guard: monotonic request id, latest selection wins. Type icon map (lucide): photo `Image`, video `Film`, video_note `Video`, animation `Clapperboard`, sticker `Sticker`, document `FileText`, audio `Music`, voice `Mic`.

- [ ] **Step 1: Write failing tests** (`vi.mock("../lib/tauri")` per existing component-test pattern) — hint; audio skip (mock not called); photo → img rendered with resolved data URL; `null` → icon; rejection → error text; rapid reselect renders the latest row's result only.
- [ ] **Step 2: Run** `pnpm --filter desktop test -- PreviewPanel` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter desktop test -- PreviewPanel` — PASS.
- [ ] **Step 5: Commit** `feat(desktop): preview panel for the selected file`

### Task 7: Aside split + App wiring (toggle C)

**Files:**
- Modify: `apps/desktop/src/components/DownloadsAside.tsx`
- Modify: `apps/desktop/src/App.tsx` (selection state, selection reset on refresh, panel content split)
- Modify: `apps/desktop/src/components/DownloadsAside.test.tsx`, `apps/desktop/src/App.test.tsx`

**Interfaces:**
- Consumes: `PreviewPanel` (Task 6), `getThumbnail` (Task 4).
- Produces: `DownloadsAside({ open, width, sliding, preview: ReactNode, downloads: ReactNode })` — two sections with mini headers "Preview" (top, `flex-1 min-h-0 overflow-auto`) and "Downloads" (bottom, natural height capped `max-h-[50%]`, `overflow-auto`, flood banner + queue inside). `open=false` hides the whole aside (owner pick C) — unchanged from today. App state: `selectedRow: CatalogRow | null`; `refresh()` clears it when the selected `file_unique_id` is absent from the loaded rows; unchanged `downloadsOpen` toggle semantics.

- [ ] **Step 1: Write failing tests** — aside: both headers render when open, content sections present; `open=false` renders neither (whole aside hidden). App test (existing mock harness extended with `getThumbnail`): click a row → `getThumbnail` called and `<img>` appears in the aside; catalog refresh without the row clears the preview back to the hint.
- [ ] **Step 2: Run** `pnpm --filter desktop test -- DownloadsAside App` — FAIL.
- [ ] **Step 3: Implement** aside split + App wiring (selectedRow, onSelect passthrough, refresh reset, replace `children` with the two sections).
- [ ] **Step 4: Run** full `pnpm --filter desktop test` — PASS (all 100+).
- [ ] **Step 5: Commit** `feat(desktop): split right panel into Preview + Downloads`

### Task 8: Docs + full suite

**Files:**
- Modify: `apps/desktop/docs/architecture.md` (data-flow note: `get_thumbnail` command, `app-data/thumbnails/` cache, connect guard)
- Test: none (doc-only) — verify by suite.

- [ ] **Step 1:** Write the architecture.md note (short: new command, cache dir + `.none` markers, bypasses the queue, `ensure_source` now serialized per server).
- [ ] **Step 2:** Run full `pnpm test` (workspaces) and `cd apps/desktop/src-tauri && cargo test` — all green.
- [ ] **Step 3: Commit** `docs(desktop): file previews data-flow notes`
