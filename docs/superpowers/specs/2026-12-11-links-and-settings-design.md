# Links + filter settings — design

Date: 2026-12-11 · Status: awaiting owner approval · Scope: shared + server + desktop

## Intent

Two features, decided together in brainstorming:

1. **Link support.** The team archive currently stores only Telegram media;
   messages containing URLs (a YouTube video, a doc link) are dropped. Store
   every URL as its own catalog row so links are browsable, searchable,
   openable, previewable (YouTube), and downloadable (YouTube).
2. **Filter settings.** A settings screen (button in the left gutter, below
   add-server) where the owner picks which file types exist in the filter
   panel; deselected types are hidden from the panel *and* their rows are
   excluded from the catalog view.

Why: nothing the team posts should be invisible in the archive, and noisy
types (e.g. stickers) should be suppressible per user without touching the
DB.

## Goals / non-goals / anti-goals

**Goals**

- Every URL posted in a tracked chat becomes a `link` row; nothing dropped.
- Link rows: **Open** in system browser; YouTube link rows also get
  **Download** (real video file via a managed yt-dlp).
- Preview: YouTube link rows show the video thumbnail, cached like existing
  thumbnails; other links show an icon.
- Settings screen toggles per-type visibility; hidden types' rows don't load.
- Fully seamless for non-technical users: the app fetches yt-dlp itself.

**Non-goals** (named, skipped)

- Storing message text beyond the URLs themselves.
- Favicons / og:image previews for non-YouTube links.
- ffmpeg bundling (yt-dlp then grabs best pre-merged format, typically ≤720p
  — accepted limitation).
- Playlist downloads (`--no-playlist` guard instead).
- Updating link rows when a message is *edited* to remove a link (the stale
  row lingers — accepted).
- Settings content beyond the General tab's Content-types group — the
  tabs/groups shell is built so future tabs slot in, but none ship now.
- Any server-side YouTube processing (all download work is desktop-side).
- Backfilling links from chat history — ingestion is forward-only, same as
  media today (bots can't read history; same precedent as the archiver
  design and the topic-names task).

**Anti-goals**

- Breaking any existing client or row (wire contract is additive-only).
- Silent link loss (multiple links per message must all survive).
- A dead-end "install yt-dlp yourself" experience.

## Constraints

- Wire contract (packages/shared, zod 3): additive-only; `MEDIA_TYPES` is
  pinned by a test — adding `"link"` is a deliberate, tested change.
- Postgres: RLS stays deny-all; secret-key client only (server-side).
- Desktop UI: shadcn/base-nova on Base UI (never Radix), tokens-only theming,
  raw colors only in `src/index.css`, never touch the `-webkit-user-select`
  block.
- Tauri 2: multi-arg commands need `#[tauri::command(rename_all = "snake_case")]`;
  dispatch tests assert exact messages.
- Secrets never in repo/chat/logs. Never edit on `main`; TDD; squash landing.
- Ponytail `full`: smallest complete change; every named non-goal stays out.

## Approaches considered (per decision)

1. **YouTube download mechanism** — *owner picked: app auto-downloads yt-dlp.*
   Rejected: bundling in the installer (bloats NSIS release, macOS devs still
   manual); yt-dlp-on-PATH-only (dead end for normal users). The app fetches a
   pinned release into app-data on first use; zero user setup.
2. **Which messages contribute links** — *owner picked: every link of every
   message as its own row.* Rejected: single `url` column per row (first link
   only, link loss); separate links table (join + pagination changes, most
   code). One correction the owner accepted: the table's unique key must widen
   from `(chat_id, message_id)` to `(chat_id, message_id, file_unique_id)` so
   sibling link rows of one message don't collide — otherwise the upsert keeps
   only one.
3. **Preview depth** — *owner picked: YouTube thumbnail, icon otherwise.*
   Rejected: favicons (extra network hits per site); og:image scrape (downloads
   full pages per link — slow, heavy).
4. **Deselect semantics** — *owner picked: rows hidden too.* Rejected: chips
   hidden only (rows still appear — doesn't declutter). Requires one additive
   query param on `GET /api/files` so pagination stays server-correct.
5. **Settings surface** — *owner picked: in-app screen* (same full-window swap
   pattern as add-server). Rejected: separate OS window (webview lifecycle +
   state sync for no benefit); modal dialog (cramped at 800×600).

## Design

### A. Shared contract (`packages/shared`)

- `MEDIA_TYPES` tuple gains `"link"` (8 → 9 values); `MediaType` follows.
  `schemas.test.ts` pin updated to the exact 9 values. No row-schema field
  changes: a link row reuses existing columns (below) — row schema untouched.

### B. Server

**Migration `0003_links.sql`** (idempotent style as 0001/0002):

- Widen uniqueness: drop the `(chat_id, message_id)` unique constraint, add
  `unique (chat_id, message_id, file_unique_id)`. Media rows are unaffected
  (they were already unique on the narrower key). Webhook upserts switch to
  `onConflict: "chat_id, message_id, file_unique_id"`.
- Widen the `media_type` check constraint to include `'link'`.
- No new indexes (existing trgm GIN on `file_name` already serves URL
  substring search).

**Link extraction (`src/lib/telegram.ts`)**

- New `extractLinks(update)` runs parallel to `extractMediaFile` (which stays
  untouched). For the message's `text` and `caption` entities: entity type
  `url` (slice `offset..offset+length`) and `text_link` (use `entity.url`)
  yield URLs in order of appearance, deduped within the message.
  Gotcha: Bot API entity offsets are UTF-16 code units — JS `slice` is natively
  correct; add a test with an emoji before the URL.
- Link row shape: `media_type = "link"`, `file_name` = the URL itself (makes
  links searchable via the existing `q` ilike for free), `file_unique_id` =
  `"lnk-" + sha256(url)` hex (stable across re-deliveries → idempotent upserts;
  passes the desktop's `uid_is_safe` charset), `mime_type`/`file_size`/
  `media_group_id` = null, `sender_*`, `chat_id`, `message_id`,
  `message_thread_id`, `message_date` copied from the message. No cap on links
  per message.
- **Webhook route**: upsert the media row (if any) *and* all link rows; same
  allowlist gating, same never-fail 200 rule, same edited-message handling.

**`GET /api/files`** — new optional `types` param (comma-separated, each value
validated against `MEDIA_TYPES`, invalid → 400 like `media_type`). Present →
`.in("media_type", …)`; absent → behavior unchanged. Composes with existing
`media_type`, `chat_id`, `q`, `limit`, `offset`. Response envelope unchanged;
`total` reflects the narrowed filter.

### C. Desktop

**Catalog display**

- `link` becomes a known type: label "Link", lucide `Link2` icon, dot color
  from the existing token palette, entries in `LABELS` / `TYPE_ICONS` /
  `mediaTypeColors`. Mock catalog (`?mock=1`) gains one plain link row and one
  YouTube link row for manual testing.

**Actions per row** (`FileTable` actions column)

- Media rows: unchanged Download.
- Link rows: **Open** (system browser) always; **Download** additionally when
  the URL is a YouTube link. New `isYouTubeUrl` helper covers `youtube.com/watch?v=`,
  `youtu.be/<id>`, `youtube.com/shorts/<id>`, `m.`/`music.youtube.com`.
- New Rust command `open_url(url)`: scheme allow-list `http`/`https` only
  (trust-boundary validation), opens via the same mechanism the app already
  uses for `open_file`/reveal (builder reuses that crate/plugin).

**Preview (`PreviewPanel` + `thumbs.rs` + new `youtube.rs`)**

- `youtube.rs`: id extraction + thumbnail URL (`https://i.ytimg.com/vi/<id>/hqdefault.jpg`).
- `get_thumbnail` gains an optional `url` arg (frontend passes `row.file_name`
  for link rows; command keeps `rename_all = "snake_case"`). For link rows:
  parse id → fetch thumb → store in the existing `app-data/thumbnails/` cache
  keyed by `file_unique_id` (the `lnk-…` hash). Marker rule follows the
  existing tested invariant: permanent negatives (non-YouTube URL, HTTP
  404-ish) write the `.none` marker; transient fetch failures write neither
  marker nor memo and retry later — never poison the cache. Media thumbnails
  unchanged.

**YouTube download (new `ytdlp.rs`)**

- `ensure_ytdlp()`: target `app-data/bin/yt-dlp` (+`.exe` on Windows). If the
  file is missing or its SHA256 mismatches the pinned constant → download the
  pinned yt-dlp release asset (`yt-dlp.exe` for Windows, `yt-dlp_macos` for
  macOS), verify SHA256, chmod 0o755 on unix. Version + per-platform SHA256
  constants are recorded from the official release at implementation time
  (builder's job); upgrading = bump constants.
- New command `enqueue_youtube_download(url, dir)` (no server/MTProto involved):
  ensure binary → spawn once per click with `--no-playlist`, `-P <dir>`, default
  output template. Emits the existing `download://progress|done|failed` events
  so items appear in the current DownloadsPanel (progress parsed from stdout
  `[download]  x.x%`). Pause/resume disabled for these items; cancel kills the
  child process. The MTProto queue stays untouched (separate lane).
- Frontend: the YouTube Download button goes through the same folder-picker +
  memoized-dir flow as media downloads.

**Settings**

- Gutter footer (`AppSidebar.tsx:176-187`): Settings icon button *below* the
  add-server button; same ghost style, icon-only when collapsed, aria-label.
- App screen state generalizes the existing `formMode` swap:
  `catalog | add-server | settings`. Back returns to catalog.
- Layout (owner-specified): horizontal **tab bar** at the top of the screen;
  this pass ships one tab, **General** (more tabs slot in later). Inside a
  tab, content is organized in **groups**: a bordered, rounded-corner
  container with a title. General holds one group, **Content types**, which
  lays the 9 file types out as checkboxes in a **2-column grid**:

  ```
  ┌──────────────────────────────────────┐
  │ ← Back   Settings                    │
  │ [ General ]                          │
  │ ╭─ Content types ──────────────────╮ │
  │ │ ☑ photo       ☑ video            │ │
  │ │ ☑ document    ☐ sticker          │ │
  │ │ ☑ audio       ☑ voice            │ │
  │ │ ☑ video_note  ☑ animation        │ │
  │ │ ☑ link                           │ │
  │ ╰──────────────────────────────────╯ │
  └──────────────────────────────────────┘
  ```

  All controls from owned `ui/` components + tokens only (tab and checkbox
  component availability = builder's check per `docs/ui.md`; shadcn CLI may
  add `tabs` if the house style allows).
- Persistence + filter wiring unchanged: `uiState.ts` localStorage gains
  `visibleTypes?: MediaType[]` — undefined = all visible
  (backward-compatible default). Changing visibility refreshes the catalog;
  if the active filter chip's type just got hidden, reset to All.
- `MediaTypeFilter` renders only visible types; row-level type dots elsewhere
  stay (they describe rows, not filters).
- Fetch integration: when a type is deselected and filter = All → send
  `types=<visible list>`; all-visible → no param (unchanged requests); a
  specific chip → `media_type=` as today.

### Tests (minimum set; plan expands)

- shared: `MEDIA_TYPES` pin (9 values) — update, watch fail, fix.
- server: extractor — plain URL, `text_link`, emoji-before-URL offsets, dedupe,
  media+caption links, no-entity message → no rows; webhook — link rows upsert
  alongside media row under the widened conflict key, allowlist gating;
  `/api/files` — `types` validation + `.in` filter + total reflects it.
- desktop (vitest): `isYouTubeUrl` table; FileTable action rendering per row
  type; MediaTypeFilter visibility + hidden-active reset; settings screen —
  General tab, Content-types group with one checkbox per type, toggle +
  persistence round-trip; uiState round-trip.
- desktop (cargo): `youtube.rs` id extraction table; `open_url` scheme
  rejection (dispatch test, exact message); ytdlp ensure/verify logic around
  hash mismatch; `get_thumbnail` link-row path (traversal guard still holds).

## Decisions ledger

Owner decisions: auto-download yt-dlp; per-link rows (+widened unique key);
YouTube-thumb-only previews; deselect hides rows too; in-app settings screen;
settings layout = horizontal tabs (General first), titled rounded-border
groups, 9 checkboxes in a 2-column grid.
Agent calls (owner, correct while reading): URL lives in `file_name` (search
for free); `lnk-`-prefixed sha256 as link `file_unique_id`; no ffmpeg (≤720p
note); stale rows on edited-away links accepted; separate download lane for
yt-dlp (pause/resume disabled there); `types` param composes additively;
transient thumbnail-fetch failures write no `.none` marker (existing
thumbs.rs invariant — builder check finding); no history backfill
(forward-only like media).

## Left to the builder

- Exact yt-dlp release version + per-platform SHA256 pins (fetch from the
  official release during implementation, hardcode + comment the source).
- Toggle control choice within owned `ui/` components; whether a `tabs`
  component already exists there or gets added via the shadcn CLI.
- Which opener crate/plugin `open_file` uses today — reuse it for `open_url`.
- Migration constraint names (read from 0001; drop with IF EXISTS guards).
- Expansion of the test list into RED-GREEN plan steps (writing-plans stage).
