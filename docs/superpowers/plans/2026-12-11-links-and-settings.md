# Links + Filter Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store every URL posted in tracked chats as a `link` catalog row (Open always, Download for YouTube, YouTube-thumbnail preview), and add a Settings screen in the gutter that hides deselected types' chips and rows.

**Architecture:** Additive wire-contract change (`"link"` joins `MEDIA_TYPES`); ingestion grows a parallel `extractLinks` pass and one widened unique key; the desktop learns per-type actions/preview plus a managed yt-dlp binary; settings persist in the existing localStorage uiState and reach the server via one new `types` query param.

**Tech Stack:** zod 3 (shared), Next.js 16 API + Supabase PostgREST (server), Tauri 2 Rust (grammers, reqwest/rustls) + React 19 + shadcn/base-nova (desktop).

**Spec:** [docs/superpowers/specs/2026-12-11-links-and-settings-design.md](../../specs/2026-12-11-links-and-settings-design.md)

## Global Constraints

- Wire contract additive-only; shared package uses **zod 3**.
- Multi-arg Tauri commands: `#[tauri::command(rename_all = "snake_case")]`; dispatch-test error assertions must be **exact** (an arg-mapping error also contains "invalid").
- Webhook **never fails** (always 200; log upsert errors); allowlist gate `TEAM_CHAT_IDS` applies to every row.
- Desktop UI: Base UI only (never Radix — drift-guard test), tokens-only theming, raw colors only in `src/index.css`, never touch the `-webkit-user-select` block; UI changes verify visually via `http://localhost:1420/?mock=1` screenshot.
- Trust boundaries validate: URL scheme allow-list (`http`/`https`), `uid_is_safe` cache filenames, SHA256-verify the downloaded yt-dlp binary.
- TDD: failing test before every code change; full suite green after each task; conventional commit per task; never edit on `main`.
- Test commands: shared `pnpm --filter @tgarchive/shared test`; server `pnpm --filter server test` (single file: `pnpm --filter server exec vitest run <file>`); desktop `pnpm --filter desktop test` + `pnpm --filter desktop exec tsc --noEmit`; Rust `cd apps/desktop/src-tauri && cargo test` (cargo on PATH).

## Review Focus

1. **UTF-16 entity offsets** — Telegram entity offsets are UTF-16 code units; an emoji before the URL must not garble the slice. → Task 3 test `extract_links_survives_emoji_before_url`.
2. **Sibling link rows must not collide** — 2+ links in one message all survive the widened `(chat_id, message_id, file_unique_id)` conflict key. → Task 4 test `webhook_stores_every_link_of_one_message`.
3. **Thumbnail cache poisoning** — a transient fetch failure (timeout/5xx) must write neither `.none` marker nor memo; only permanent negatives (non-YouTube URL, 404/403/410) do. → Task 8 test `classify_http_transient_does_not_marker`.
4. **`open_url` scheme allow-list** — a `file://` or arbitrary-scheme URL is rejected before the OS opener sees it. → Task 7 dispatch test `open_url_rejects_non_http_schemes` (exact message assert).
5. **Unverified binary must not execute** — a hash-mismatched or truncated yt-dlp is refetched, never spawned. → Task 9 test `verify_sha256_mismatch_fails`.
6. **Hidden-active filter resets** — hiding the currently active chip's type must reset the filter to All, never leave rows invisibly filtered. → Task 10 test in `App.test.tsx`.

---

### Task 1: Shared — add `"link"` to `MEDIA_TYPES`

**Files:**
- Modify: `packages/shared/src/schemas.ts:3-12`
- Test: `packages/shared/src/schemas.test.ts:38-49`

**Interfaces:**
- Produces: `MEDIA_TYPES` = 9 values (`..."sticker"` then `"link"`); `MediaType` includes `"link"`.

- [ ] **Step 1: Update the pin test (RED)**

In `schemas.test.ts`, change the test to expect 9 values:

```ts
test("MEDIA_TYPES pins the spec's nine values", () => {
  expect([...MEDIA_TYPES]).toEqual([
    "photo", "document", "video", "audio", "voice",
    "video_note", "animation", "sticker", "link",
  ]);
});
```

- [ ] **Step 2: Run** `pnpm --filter @tgarchive/shared test` — expect FAIL (tuple has 8).
- [ ] **Step 3: Add `"link"` as the last element of the `MEDIA_TYPES` tuple in `schemas.ts`.** No row-schema change (link rows reuse existing columns).
- [ ] **Step 4: Run** `pnpm --filter @tgarchive/shared test` — PASS (all 10 tests).
- [ ] **Step 5: Commit** `git commit -m "feat(shared): add link media type"`

### Task 2: Server — migration 0003 + data.md

**Files:**
- Create: `apps/server/supabase/migrations/0003_links.sql`
- Modify: `apps/server/docs/data.md` (dedupe-key + check-constraint lines)

**Interfaces:**
- Produces: DB accepts `media_type = 'link'`; upserts key on `(chat_id, message_id, file_unique_id)`.

- [ ] **Step 1: Write `0003_links.sql`** (idempotent-paste style like 0001/0002; PG's default name for 0001's inline `unique (chat_id, message_id)` is `media_files_chat_id_message_id_key`):

```sql
alter table public.media_files
  drop constraint media_files_chat_id_message_id_key;
alter table public.media_files
  add constraint media_files_chat_id_message_id_file_unique_id_key
  unique (chat_id, message_id, file_unique_id);

alter table public.media_files drop constraint media_files_media_type_check;
alter table public.media_files
  add constraint media_files_media_type_check
  check (media_type in
    ('photo', 'document', 'video', 'audio', 'voice',
     'video_note', 'animation', 'sticker', 'link'));
```

- [ ] **Step 2: Update `data.md`** — dedupe key paragraph now says `(chat_id, message_id, file_unique_id)` (media rows unique on the narrower pair; link rows carry `lnk-<sha256(url)>`), check constraint lists 9 values.
- [ ] **Step 3: Verify** — re-read 0001 to confirm the constraint name; statement-level check only (migration applies via the Supabase dashboard per runbook; no local psql in tests).
- [ ] **Step 4: Commit** `git commit -m "feat(server): migration 0003 - link type + widened unique key"`

### Task 3: Server — `extractLinks`

**Files:**
- Modify: `apps/server/src/lib/telegram.ts` (type + new export), `apps/server/src/lib/fixtures.ts` (link fixtures)
- Test: `apps/server/src/lib/telegram.test.ts`

**Interfaces:**
- Consumes: `MediaFileInsert` (now accepts `media_type: "link"`).
- Produces: `extractLinks(update: unknown): MediaFileInsert[]` — one row per unique URL, order of appearance; empty array when no message/entities.

- [ ] **Step 1: Fixtures (RED setup)** — add to `fixtures.ts`:

```ts
export const linkOnlyUpdate = { update_id: 1010, message: { message_id: 300, from: SENDER, chat: CHAT, date: DATE,
  text: "watch this https://youtu.be/dQw4w9WgXcQ and read https://example.com/docs", entities: [
    { type: "url", offset: 11, length: 30 },
    { type: "text_link", offset: 49, length: 4, url: "https://example.com/docs" } ] } };
export const captionLinkUpdate = { update_id: 1011, message: { message_id: 301, from: SENDER, chat: CHAT, date: DATE,
  caption: "mirror: https://youtu.be/abc123", caption_entities: [{ type: "url", offset: 8, length: 25 }],
  video: { file_id: "v1", file_unique_id: "AQADlinkVid", file_name: "clip.mp4", mime_type: "video/mp4", file_size: 1000 } } };
```

- [ ] **Step 2: Failing tests** in `telegram.test.ts`:
  - `extract_links_from_url_and_text_link_entities` — two rows; first `file_name` = the youtu.be URL; second = the text_link's `entity.url` (not the display text); `media_type === "link"`.
  - `extract_links_survives_emoji_before_url` — text `"🎬 https://example.com/a"` with `{ type: "url", offset: 2, length: 22 }` → `file_name === "https://example.com/a"` (offsets are UTF-16 units; JS `slice` is already correct — the test pins it).
  - `extract_links_dedupe_within_a_message` — same URL twice (url entity + text_link with identical target) → one row.
  - `extract_links_carries_message_metadata` — row's `chat_id`/`message_id`/`sender_user_id`/`message_date` match the fixture; `mime_type`/`file_size`/`media_group_id` null; `caption` null for text-only.
  - `caption_link_on_media_message_yields_link_and_media_rows` — `extractMediaFile(captionLinkUpdate)` is the video AND `extractLinks(captionLinkUpdate)` is one link row.
  - `no_entities_no_rows` — `extractLinks(textUpdate)` → `[]`.
- [ ] **Step 3: Run** `pnpm --filter server exec vitest run src/lib/telegram.test.ts` — FAIL (`extractLinks` not exported).
- [ ] **Step 4: Implement.** In `telegram.ts`: extend `TgMessage` with `text?: string; entities?: TgEntity[]; caption_entities?: TgEntity[]`; `type TgEntity = { type?: string; offset?: number; length?: number; url?: string }`. New export:

```ts
export function extractLinks(update: unknown): MediaFileInsert[] // spec §Design B
```

Body: collect `[text, entities]` then `[caption, caption_entities]` pairs; for each entity: `type === "url"` → slice the source string with `offset`/`length`; `type === "text_link"` → `entity.url`; skip anything else; skip empty strings; dedupe exact-match keeping first order. Row shape: `media_type: "link"`, `file_name: url`, `file_unique_id: "lnk-" + crypto.createHash("sha256").update(url).digest("hex")`, `mime_type: null`, `file_size: null`, `media_group_id: null`, other fields copied as in `extractMediaFile`. One-line comment: entity offsets are UTF-16 code units (JS slice is natively correct).
- [ ] **Step 5: Run** the file — PASS; then full `pnpm --filter server test` — PASS.
- [ ] **Step 6: Commit** `git commit -m "feat(server): extract links from message text and captions"`

### Task 4: Server — webhook stores link rows

**Files:**
- Modify: `apps/server/src/app/api/webhook/route.ts:27-36`
- Test: `apps/server/src/app/api/webhook/route.test.ts`

**Interfaces:**
- Consumes: `extractLinks` (Task 3).
- Produces: single combined upsert to `media_files` with `onConflict: "chat_id,message_id,file_unique_id"`.

- [ ] **Step 1: Failing tests** in `route.test.ts` (reuse the mock-supabase pattern already in the file):
  - `webhook_stores_every_link_of_one_message` — POST `linkOnlyUpdate` (allowlisted) → one upsert call whose payload has BOTH rows and `onConflict: "chat_id,message_id,file_unique_id"`.
  - `webhook_stores_media_and_link_rows_together` — POST `captionLinkUpdate` → payload contains the video row and the link row in one call.
  - `webhook_allowlist_gates_links` — link-only update from a non-allowed chat → no upsert.
  - `webhook_link_upsert_failure_never_fails` — upsert error → still 200 `{ok:true}`.
- [ ] **Step 2: Run** `pnpm --filter server exec vitest run src/app/api/webhook/route.test.ts` — FAIL (old conflict key / links never stored).
- [ ] **Step 3: Implement.** In `route.ts` replace the media-row block: build `const rows = [mediaRow, ...extractLinks(update)].filter((r) => r !== null && allowed.has(r.chat_id))` (keep TS narrowing honest) and issue ONE upsert of the array with the widened conflict target; same error logging, same 200.
- [ ] **Step 4: Run** full `pnpm --filter server test` — PASS (45 existing + new).
- [ ] **Step 5: Commit** `git commit -m "feat(server): webhook stores link rows under widened key"`

### Task 5: Server — `types` param on GET /api/files

**Files:**
- Modify: `apps/server/src/app/api/files/route.ts` (after the `media_type` block, ~line 39)
- Test: `apps/server/src/app/api/files/route.test.ts`

**Interfaces:**
- Produces: `?types=video,link` → `.in("media_type", [...])`; absent → unchanged; any unknown value → 400 `types must be a comma-separated list of: <MEDIA_TYPES joined>`.

- [ ] **Step 1: Failing tests**: `types_filter_reaches_in` (assert `.in` received `("media_type", ["video","link"])` in the query mock), `types_rejects_unknown_value` (400), `types_absent_unchanged` (no `.in` call).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Parse `types` param: split on `,`, trim each, drop empties; if the param was present and the list is empty or contains a value not in `MEDIA_TYPES` → `badRequest(...)`. Apply `query = query.in("media_type", list)` when non-empty. Composes with existing filters.
- [ ] **Step 4: Run** full server suite — PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(server): files endpoint accepts types filter"`

### Task 6: Desktop — link type display plumbing

**Files:**
- Modify: `apps/desktop/src/index.css` (dot tokens only), `src/lib/mediaTypeColors.ts`, `src/components/MediaTypeFilter.tsx` (`LABELS`), `src/components/PreviewPanel.tsx` (`TYPE_ICONS`), `src/mocks/mockRuntime.ts`
- Test: `src/lib/mediaTypeColors.test.ts`

**Interfaces:**
- Produces: `link` renders everywhere types are known: dot class `bg-dot-link`, label `Link`, icon lucide `Link2`; mock catalog has one `link` row (`https://example.com/archives`) and one YouTube `link` row (`https://youtu.be/dQw4w9WgXcQ`, caption "demo video").

- [ ] **Step 1: Failing test** in `mediaTypeColors.test.ts`: `MEDIA_TYPE_DOTS` has a `link` key and `mediaTypeDotClass("link") === "bg-dot-link"`.
- [ ] **Step 2: Run** `pnpm --filter desktop test` — FAIL.
- [ ] **Step 3: Implement.**
  - `index.css`: add `--color-dot-link: var(--dot-link);` in the `@theme` mapping block and `--dot-link: oklch(0.779 0.128 181.9); /* == teal-400 */` next to the other `--dot-*` customs (raw color only here).
  - `mediaTypeColors.ts`: `link: "bg-dot-link"` entry.
  - `MediaTypeFilter.tsx` `LABELS`: `link: "Link"`; `PreviewPanel.tsx` `TYPE_ICONS`: `link: Link2` (import from lucide).
  - `mockRuntime.ts`: add the two link rows to `SPECS` (file_name = the URL, `mime_type: "text/uri-list"`, `file_size: 0`); in `filterCatalog` honor `params.types` (comma string → set membership) like `media_type`; in `get_thumbnail` return the tiny JPEG data URL when the row is a link whose file_name contains `youtu` (drives Task 8's UI tests), else null.
- [ ] **Step 4: Run** desktop suite — PASS; `tsc --noEmit` clean.
- [ ] **Step 5: Commit** `git commit -m "feat(desktop): link type display - dot, label, icon, mock rows"`

### Task 7: YouTube id parsing + `open_url`

**Files:**
- Create: `apps/desktop/src-tauri/src/links.rs`; Create: `apps/desktop/src/lib/youtube.ts`
- Modify: `src-tauri/src/reveal.rs` (add `open_url`), `src-tauri/src/lib.rs` (mod + register `open_url`), `src-tauri/src/commands.rs` (`open_url` command)
- Test: `links.rs` `#[cfg(test)]`, `reveal.rs` tests, `commands.rs` dispatch test, `src/lib/youtube.test.ts`

**Interfaces:**
- Produces: Rust `links::youtube_id(url: &str) -> Option<String>`; `reveal::open_url(url: &str) -> Result<(), String>` (scheme allow-list, then `tauri_plugin_opener::open_url`); command `open_url(url)`; TS mirror `youtubeId(url: string): string | null` in `src/lib/youtube.ts`; wrapper `openUrl(url): Promise<void>` in `src/lib/tauri.ts`.

- [ ] **Step 1: Failing Rust tests.** `links.rs` table tests: `watch?v=ID`, `youtu.be/ID`, `/shorts/ID`, `m.youtube.com` + `music.youtube.com` hosts → `Some(id)`; `https://example.com/watch?v=x` and `garbage` → `None`. `reveal.rs`: `open_url("file:///etc/passwd")` and `open_url("javascript:alert(1)")` → `Err` containing `"unsupported url scheme"`; `open_url("https://example.com")` is `#[ignore]`-marked (opens a real browser, run by hand) like the existing opener tests.
- [ ] **Step 2: Run** `cargo test` — FAIL (module missing).
- [ ] **Step 3: Implement `links.rs` + `reveal::open_url`.** `youtube_id`: parse host + path (no url crate — manual `split`/`strip_prefix` on `//`-less forms is error-prone, so add `url = "2"` to `Cargo.toml` and use `Url::parse`), match host (with `www.`/`m.`/`music.` stripped) `youtube.com`/`youtu.be`; `watch?v=`, `youtu.be/<seg>`, `shorts/<seg>`; id must be non-empty alnum/`-`/`_`. `open_url`: reject unless `url.starts_with("http://") || url.starts_with("https://")` → `Err("unsupported url scheme: only http and https are allowed")`, else `tauri_plugin_opener::open_url(url, None::<&str>)`.
- [ ] **Step 4: `open_url` command + dispatch test.** `commands.rs`: `#[tauri::command] pub fn open_url(url: String) -> Result<(), String> { crate::reveal::open_url(&url) }` (single-arg → no rename_all needed, matches `open_file`); register in `lib.rs` `generate_handler!`. Dispatch test `open_url_rejects_non_http_schemes` following the `get_thumbnail_rejects_traversal_uid` pattern — invoke with `{"url": "file:///etc/passwd"}` and assert the error contains exactly `"unsupported url scheme"` (the exact-assert comment matters: arg-mapping failures also contain "invalid").
- [ ] **Step 5: Run** `cargo test` — PASS (80 existing + new; update the three `AppState` literals if you touch them — not needed here).
- [ ] **Step 6: Failing TS test** `src/lib/youtube.test.ts`: same table as Rust (the UI decides which rows show Download without invoking Rust).
- [ ] **Step 7: Implement** `src/lib/youtube.ts` `youtubeId` (mirror the Rust match; test both stay in sync via the shared table) + `openUrl` wrapper in `tauri.ts`.
- [ ] **Step 8: Run** desktop suite + tsc — PASS.
- [ ] **Step 9: Commit** `git commit -m "feat(desktop): youtube id parse + open_url command"`

### Task 8: Link-row previews (YouTube thumbnails, cached)

**Files:**
- Modify: `src-tauri/src/commands.rs` (`get_thumbnail` + new `url` arg), `src-tauri/src/thumbs.rs` (http classify + fetch helpers), `src/lib/tauri.ts` (`getThumbnail` signature), `src/components/PreviewPanel.tsx` (pass url for link rows)
- Test: `thumbs.rs` tests, `PreviewPanel.test.tsx`, `src/mocks/mockRuntime.ts` (already link-aware from Task 6)

**Interfaces:**
- Produces: `get_thumbnail(server_id, chat_id, message_id, file_unique_id, url?)` — when `url` is present: YouTube id found → cached-disk/marker/memo → fetch `https://i.ytimg.com/vi/<id>/hqdefault.jpg` → sniff (jpg) → store/memo; non-YouTube or 404/403/410 → `.none` marker + `Ok(None)`; timeout/connect/5xx/429 → `Err` (NO marker, NO memo). TS: `getThumbnail(serverId, t: ThumbTarget, url?: string | null)`.
- Consumes: `thumbs::cached_answer`, `thumbs::store`, `thumbs::write_none_marker`, `links::youtube_id`, `thumbs::thumb_dir`, `uid_is_safe` (the `lnk-<hex>` uid passes its charset).

- [ ] **Step 1: Failing Rust test** in `thumbs.rs`: `classify_http_permanent_vs_transient` — `classify_http_status(404 | 403 | 410) → Permanent`, `(500 | 429) → Transient`; and `yt_thumb_url_built_from_id` (`links.rs`: `https://i.ytimg.com/vi/<id>/hqdefault.jpg`).
- [ ] **Step 2: Run** `cargo test` — FAIL.
- [ ] **Step 3: Implement.** `thumbs.rs`: `pub enum ThumbHttpDisposition { Permanent, Transient }` + `pub fn classify_http_status(u16)` + `pub async fn fetch_bytes(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, ThumbHttpDisposition-or-String>` (10s-timeout client built once per call site is fine). `commands.rs get_thumbnail`: add `url: Option<String>` param; after the existing `uid_is_safe` + `cached_answer` checks, branch: `if let Some(u) = url.as_deref() { return link_thumb_flow(...).await; }` — flow: `youtube_id(u)` None → marker+`Ok(None)`; Some(id) → fetch → Permanent → marker+`Ok(None)`; bytes → `sniff_mime` (unsniffable → marker+`Ok(None)`, mirroring the media path) → `store` + memo insert + `Ok(Some(data_url))`; fetch Err → `Err` string, nothing written. Media path (no url) untouched — no `ensure_source` on the link path.
- [ ] **Step 4: Run** `cargo test` — PASS (existing traversal dispatch test unchanged and green).
- [ ] **Step 5: Failing frontend test** `PreviewPanel.test.tsx`: selecting a link row calls `getThumbnail` with the row's `file_name` as third arg (spy); non-link rows never pass a url.
- [ ] **Step 6: Implement.** `tauri.ts`: `getThumbnail(serverId, t, url?)` passes `url: url ?? null` in the invoke args (key stays snake_case; command arg is `url` — same in both cases). `PreviewPanel.tsx`: pass `selected.row.media_type === "link" ? selected.row.file_name : undefined`. `link` must NOT join `NO_THUMB_TYPES`.
- [ ] **Step 7: Run** desktop suite + tsc — PASS.
- [ ] **Step 8: Commit** `git commit -m "feat(desktop): youtube thumbnails for link rows"`

### Task 9: Managed yt-dlp + `enqueue_youtube_download`

**Files:**
- Create: `apps/desktop/src-tauri/src/ytdlp.rs`
- Modify: `Cargo.toml` (`sha2 = "0.10"`), `src-tauri/src/lib.rs` (mod + register command + `AppState` init), `src-tauri/src/commands.rs` (`enqueue_youtube_download`, `AppState.yt_runs`, `cancel_download` branch, all four test `AppState` literals)
- Test: `ytdlp.rs` `#[cfg(test)]`, `commands.rs` dispatch test

**Interfaces:**
- Produces: `ytdlp::bin_path(app_data) -> PathBuf` (`<app_data>/bin/yt-dlp[.exe]`); `ytdlp::ensure_binary(app_data) -> Result<PathBuf, String>` (exists + sha256 matches pinned → reuse; else download pinned release asset, verify, chmod 0o755 on unix, temp+rename); `ytdlp::download_args(bin, url, dir) -> Vec<String>`; `ytdlp::parse_progress(line) -> Option<(f64, Option<u64>)>` (percent, total bytes); `commands::enqueue_youtube_download(app, url, dir) -> Result<String, String>` spawning a tracked tokio task that emits `download://progress|done|failed` (same payload shapes as `TauriSink`); `cancel_download` kills tracked yt-dlp children.
- Pins: `YTDLP_VERSION: &str` + per-OS asset/SHA256 consts (`#[cfg(windows)] "yt-dlp.exe"` / `#[cfg(not(windows))] "yt-dlp_macos"`), download URL `https://github.com/yt-dlp/yt-dlp/releases/download/{VERSION}/{asset}`. **At implementation time**, download both assets once, `shasum -a 256` them, and hardcode the values with a comment naming the release page.
- Flags: `["--newline", "--no-playlist", "--no-simulate", "-P", dir, "--print", "after_move:filepath", url]` (no ffmpeg → best pre-merged format).

- [ ] **Step 1: Failing Rust tests** (`ytdlp.rs` module + stub fns first, real bodies after):
  - `verify_sha256_mismatch_fails` / `verify_sha256_match_passes` (tempfile bytes).
  - `bin_path_uses_platform_suffix` (`yt-dlp.exe` on windows cfg, plain on unix — assert against `cfg!` at runtime).
  - `download_args_build_the_pinned_command` (exact vector equality incl. `--print after_move:filepath`).
  - `parse_progress_reads_percent_and_total` — `"[download]  42.3% of ~10.50MiB at 1.2MiB/s"` → `(42.3, Some(11_010_000 /* ± unit math */))`; `"[download] 100% of 1.00MiB"` → `(100.0, Some(1_048_576))`; unrelated lines → `None`.
- [ ] **Step 2: Run** `cargo test` — FAIL.
- [ ] **Step 3: Implement `ytdlp.rs`** per the Interfaces pins (reqwest with rustls — already a dependency; `sha2` new). Progress source: stdout lines via `tokio::process::Command` piped `--newline` output; bytes = `percent/100 * total` when total known else `0` (DownloadsPanel hides the bar when `total == 0` — verified behavior). Done path: parse the `after_move:filepath` output line (plain path on its own line, no `[` prefix); fall back to the `[download] Destination: <path>` line; else emit done with the dir.
- [ ] **Step 4: `enqueue_youtube_download` + cancel.** Command: validate `youtube_id(&url).is_some()` else `Err("not a youtube url")` (exact message); `ensure_binary`; id = uuid; `AppState` gains `pub yt_runs: Mutex<HashMap<String, tokio::process::Child>>` (killable registry); spawn a `tauri::async_runtime::spawn` task that runs the child, parses stdout, emits events, and removes itself from the registry on exit (nonzero → `Failed { error }`; killed → `Failed { error: "cancelled" }`). `cancel_download`: check `yt_runs` first (kill + let the task emit), else queue as today. Register the command in `lib.rs`; add `yt_runs: Mutex::new(HashMap::new())` to **all four** `AppState` literals in `commands.rs` tests (fetch_chats ~558, guard_test_state ~649, traversal ~701, shape ~774) — the suite fails to compile otherwise, which is the check.
- [ ] **Step 5: Dispatch test** `enqueue_youtube_download_rejects_non_youtube_urls` — invoke with `{"url": "https://example.com/x", "dir": "/tmp"}` → assert error contains exactly `"not a youtube url"` (fires before any download/network; pins rename_all arg mapping).
- [ ] **Step 6: Run** `cargo test` — PASS.
- [ ] **Step 7: Commit** `git commit -m "feat(desktop): managed yt-dlp binary + youtube download lane"`

### Task 10: Frontend — YouTube download actions in the table

**Files:**
- Modify: `src/lib/tauri.ts` (`enqueueYouTubeDownload`), `src/components/FileTable.tsx`, `src/App.tsx` (`onDownload` branch + `ytIds` state), `src/components/DownloadsPanel.tsx` (props), `src/mocks/mockRuntime.ts`
- Test: `FileTable.test.tsx`, `App.test.tsx`, `DownloadsPanel.test.tsx`

**Interfaces:**
- Consumes: Task 7 `youtubeId`, Task 9 command.
- Produces: `enqueueYouTubeDownload(url: string, dir: string): Promise<string>`; `FileTable` props gain `onOpenLink(row: CatalogRow["row"])`; `DownloadsPanel` props gain `ytIds?: Set<string>` (pause/resume hidden for those ids).

- [ ] **Step 1: Failing tests.** `FileTable.test.tsx`: link row renders an `Open` button (title "Open", ExternalLink icon ok) firing `onOpenLink(row)` with `stopPropagation`; non-YouTube link row has NO Download button; YouTube link row has both; media rows unchanged (Download only). `App.test.tsx`: clicking Download on a YouTube link row invokes `enqueue_youtube_download` with `(url, chosenDir)` and does NOT call `enqueue_download`; the returned id lands in the `ytIds` set passed to DownloadsPanel. `DownloadsPanel.test.tsx`: a progress item whose id is in `ytIds` shows no pause/resume buttons, cancel still shown.
- [ ] **Step 2: Run** `pnpm --filter desktop test` — FAIL.
- [ ] **Step 3: Implement.** `tauri.ts`: `enqueueYouTubeDownload` → `invoke("enqueue_youtube_download", { url, dir })`. `FileTable`: actions cell — media rows: Download as today; link rows: Open always (`onOpenLink`), Download only when `youtubeId(file_name) !== null`. `App.tsx`: `onDownload` loop branches per row — `row.media_type === "link" && youtubeId(row.file_name ?? "")` → `enqueue_youtube_download` lane; track ids in `useState<Set<string>>`; pass to DownloadsPanel. `App` also handles `onOpenLink` → `openUrl(row.file_name)`. `mockRuntime.ts`: `case "enqueue_youtube_download"` → fake timed run like `startFakeDownload` (10 × progress events from a canned 10 MB total, done event with a fake path).
- [ ] **Step 4: Run** desktop suite + tsc — PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(desktop): open + youtube download actions for link rows"`

### Task 11: Settings state — visibility, `types` param, hidden-chip reset

**Files:**
- Modify: `src/lib/uiState.ts`, `src/components/MediaTypeFilter.tsx`, `src/components/FilterBar.tsx`, `src/App.tsx`
- Test: `src/lib/uiState.test.ts`, `src/components/MediaTypeFilter.test.tsx`, `src/App.test.tsx`

**Interfaces:**
- Produces: `UiState.visibleTypes?: string[]` (`undefined` = all; loader filters to valid `MEDIA_TYPES` values); `MediaTypeFilter` + `FilterBar` prop `visibleTypes?: string[]` (default all); App sends `types` (comma-joined) to `loadCatalog` iff `mediaType === null && visibleTypes.length < MEDIA_TYPES.length`; active filter resets to null when its type is hidden.
- Consumes: Task 5 server param; `MEDIA_TYPES` from shared.

- [ ] **Step 1: Failing tests.** `uiState.test.ts`: round-trips `visibleTypes`; drops invalid entries (`"blob"`); absent → undefined. `MediaTypeFilter.test.tsx`: `visibleTypes={["photo","link"]}` renders exactly All + those two chips. `App.test.tsx`: with `visibleTypes` missing `sticker`, `load_catalog` receives `params.types` containing every type except sticker (and no `types` when all visible); setting `mediaType` to a now-hidden type then toggling visibility resets the chip to All.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** `uiState.ts`: field + validation (array of `MEDIA_TYPES` members, dedupe, empty array allowed = hide everything). `MediaTypeFilter`/`FilterBar`: filter the `MEDIA_TYPES.map` by the prop. `App.tsx`: `visibleTypes` state (from restored uiState), persisted in the existing `saveUiState` effect; `refresh` gains a `types` param computed as above and passes `types: typesParam ?? undefined` into `loadCatalog`; add `visibleTypes` to the refresh effect deps and the focus/interval closures (same `refreshRef` pattern); effect: `if (mediaType && !visibleTypes.includes(mediaType)) setMediaType(null)`.
- [ ] **Step 4: Run** full desktop suite + tsc — PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(desktop): type visibility state + types param wiring"`

### Task 12: Settings screen UI (tabs, groups, checkboxes) + gutter button

**Files:**
- Create: `src/components/ui/tabs.tsx`, `src/components/ui/checkbox.tsx` (shadcn CLI, base-nova), `src/components/SettingsScreen.tsx`
- Modify: `src/components/AppSidebar.tsx`, `src/App.tsx`
- Test: `src/components/SettingsScreen.test.tsx`, `src/components/AppSidebar.test.tsx`, `src/App.test.tsx`

**Interfaces:**
- Consumes: Task 11 state.
- Produces: `SettingsScreen({ visibleTypes, onToggleType, onClose })` — back header, horizontal Tabs (only `General` ships), group container `rounded-xl border border-border bg-card p-4` with title `text-xs font-medium text-muted-foreground`, `Content types` group = 2-col grid (`grid-cols-2 gap-2`) of checkbox+label per `MEDIA_TYPES` value. `AppSidebar` props gain `onOpenSettings`; Settings icon button sits **below** Add server in the footer, same ghost style, icon-only when collapsed, `aria-label="Settings"`.

- [ ] **Step 1: Add ui components.** Follow `.agents/skills/shadcn/SKILL.md`: `pnpm dlx shadcn@latest add tabs checkbox` in `apps/desktop`. Check: both files exist under `src/components/ui/`, import from `@base-ui/react` (never Radix), no raw colors.
- [ ] **Step 2: Failing tests.** `SettingsScreen.test.tsx`: renders the `General` tab; `Content types` title present; exactly 9 checkboxes labeled with the type labels; toggling `sticker` fires `onToggleType("sticker")` (and the checkbox reflects unchecked when `visibleTypes` omits it). `AppSidebar.test.tsx`: settings button calls `onOpenSettings`; collapsed → icon-only (`aria-label` still present). `App.test.tsx`: clicking the gutter button swaps to the settings screen; Back returns to catalog with rows intact.
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement.** `SettingsScreen.tsx` per the Interfaces block (reuse the `ServerFormScreen` header/back pattern; `Group` stays a local subcomponent — no new ui primitive). `AppSidebar` footer: second Button under Add server (lucide `Settings` icon, `title`/`aria-label` "Settings", collapsed class identical to Add server's). `App.tsx`: `settingsOpen` state (separate from `formMode`), render `SettingsScreen` when open with handlers wired to Task 11 state; save on toggle via the existing effect.
- [ ] **Step 5: Run** full desktop suite + tsc — PASS.
- [ ] **Step 6: Visual check** (config-like, per `docs/ui.md`): `pnpm --filter desktop dev` → `http://localhost:1420/?mock=1` → open Settings, screenshot the General tab + Content types group; compare against the spec sketch; kill the dev server (beware the orphaned vite port — use the process group kill).
- [ ] **Step 7: Commit** `git commit -m "feat(desktop): settings screen - general tab, content types group"`

### Task 13: Full-suite verification

**Files:** none (verification only)

- [ ] **Step 1:** `pnpm test` (root, all workspaces) — PASS; note the new totals (expect shared 10, server 50+, desktop 120+, cargo 85+).
- [ ] **Step 2:** `pnpm --filter desktop exec tsc --noEmit` — clean.
- [ ] **Step 3:** `cd apps/desktop/src-tauri && cargo test` — PASS, no new warnings.
- [ ] **Step 4:** Report results to the owner with the finishing options (sdlc step 7 hard stop).
