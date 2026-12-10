# File previews — thumbnail panel in the desktop app

- **Date:** 2026-12-10
- **Status:** owner-approved (builder check folded in)
- **Branch:** `feature/file-previews`

## Intent & Why

Today the desktop shows only icons and metadata; seeing what a file *is*
means downloading it. The owner wants previews for images, video and
documents, with five explicit requirements:

1. A **dedicated cache folder**, reused every launch (not a random one).
2. Download thumbnails **for types where Telegram has one**.
3. **Real caching** — a file-list refresh must never re-download a thumb.
4. The right panel splits into two parts: **Preview** (top) and
   **Downloads** (bottom).
5. The selected file's **thumbnail shows in the Preview** part.

Owner's scope ruling: the preview shows the **selected file only** (one
bigger preview), not a grid of all visible files. Row selection in the file
table is new plumbing this task adds.

## Telegram facts that shape the design

- Photos keep several server-side sizes; video, animation, video_note,
  sticker and *documents* keep an auto-generated thumbnail — but only when
  the sender's client produced one (most media from official apps does).
  **Audio and voice never have thumbnails.**
- grammers 0.12 exposes both lists uniformly: `Photo::thumbs()` and
  `Document::thumbs()` → `Vec<PhotoSize>` (video/animation/video_note/
  sticker/documents are all Documents in MTProto).
- `PhotoSize` implements `Downloadable`: real sizes (`Size`, `Progressive`)
  download just that small variant over the network; inline variants
  (`Stripped`, `Cached`, `Path`) come straight out of `iter_download` with
  **zero network calls**. One code path serves both.
- Bot API `file_unique_id` is stable across chats and accounts → a valid
  cross-server cache key.
- Thumbnail bytes are JPEG (stripped/document/photo), except sticker
  `Cached` variants, which are webp → sniff the magic bytes, don't guess.

## Goals

- One fixed cache dir: `app-data/thumbnails/`, created on demand, reused
  every launch, keyed by `file_unique_id`.
- Thumb fetched **only when a row is selected** (no bulk fetching).
- Cache is real: disk hit → no network; in-flight fetches deduped; media
  known to have no thumb is remembered (negative cache); the 60 s catalog
  refresh and re-selecting a file never re-download.
- Right panel becomes Preview (top) + Downloads (bottom); Downloads behavior
  is unchanged (queue, flood banner, pause/resume/cancel).
- Row click selects (single selection, highlight); the per-row download
  button keeps working; selection survives a catalog refresh while the file
  is still listed.
- Rows that can never have a thumb — audio, voice, and unavailable
  (deleted-message) rows — are **never fetched**: Preview shows the type
  icon + name without touching MTProto.

## Non-Goals

- Thumbnails in the file-table rows or any bulk/grid fetching (owner chose
  selected-file-only; revisit later).
- Video/animation playback — static thumbnail only.
- Document rendering (PDF pages, text) — thumbnail or type icon.
- A drag-resizable Preview/Downloads split; cache eviction or size cap
  (thumbs are a few KB each — tens of MB for a huge archive).
- A second toggle or persisted panel state (owner ruling: **option C** —
  the existing toggle hides the whole right panel, Preview included,
  exactly as today).
- Any server or `packages/shared` change (wire contract untouched; server
  stays metadata-only).

## Anti-Goals (failure even if technically working)

- Media bytes through the server.
- Thumb fetches routed through the serial download queue — they must not
  enqueue, pause, or delay real downloads.
- Re-downloading a thumb that is already in the cache.

## Constraints

- Ponytail `full` (smallest change that fully solves it); SDLC flow in
  force; TDD (failing test before each production change).
- UI: dark-only tokens, `bg-muted`/`border`/ring-style highlights only, Base
  UI only, never touch the `-webkit-user-select` block in `index.css`.
- Thumbs come from the selected server's MTProto engine only (same
  `ensure_engine` path as downloads).
- Flood-wait (code 420) during a thumb fetch: surface a message in the
  Preview part; **no auto-retry** (user re-selects to retry).
- `?mock=1` dev mode must keep working: the mock runtime gets a
  `get_thumbnail` stub.

## Approaches Considered

| | Approach | Trades off | Verdict |
|---|---|---|---|
| A | **Desktop MTProto thumbnail variants + local cache + base64 data URL to the UI** | no server changes; thumbs are small; needs the MTProto session (already required for downloads) | **Chosen** |
| B | Server proxies Telegram Bot API thumbnails | breaks "server stores metadata only"; no `file_id` stored (only `file_unique_id`); Vercel egress + bot session cost; wire-contract change | Rejected |
| C | Thumbnail grid over all visible rows in the table | owner explicitly chose selected-file-only; bulk fetching (rate-limit exposure) for little gain | Rejected for this task |
| D | Serve cache files via Tauri asset protocol (`convertFileSrc`) | needs `assetProtocol` scope config in `tauri.conf.json`; base64 data URLs are fewer moving parts for ≤50 KB images | Rejected |

## The Design

### 1. Rust: new `thumbs.rs` + one command

`AppState` gains the cache dir path and a fetch-memo (in-flight + done map,
`Mutex<HashMap<(server_id, file_unique_id), …>>`) for dedupe.

New Tauri command:

```
get_thumbnail(server_id, chat_id, message_id, file_unique_id)
  -> Result<ThumbData, ThumbError>
```

Flow:

1. Cache file `thumbnails/<file_unique_id>.<ext>` exists → return its data
   URL (no network).
2. Negative marker `thumbnails/<file_unique_id>.none` exists (0 bytes) →
   return `NoThumb` immediately (persists across restarts).
3. Memo hit (in-flight or fetched this session) → return the memoized
   result.
4. Fetch: ensure engine → `get_messages_by_id(peer, [message_id])` → media
   → `thumbs()`. Pick the variant: smallest real size with max dimension in
   ~[200, 640] px, else smallest real size, else the inline variant.
   `iter_download(&size)` → collect bytes (a few KB).
5. Sniff magic bytes (JPEG `ff d8` / webp `RIFF…WEBP` / PNG) → write the
   cache file, memoize, return `{ data_url, }`.
6. Empty `thumbs()` → write the `.none` marker, memoize, return `NoThumb`.
7. Transport/flood errors → error result, **no marker** (transient; retry
   on re-select).

Flood-wait maps from RPC code 420 like `source.rs` does.

### 1b. Rust: per-server connecting guard in `ensure_source`

`ensure_source` (commands.rs) currently assumes it is "never called
concurrently" — true while only the serial queue called it, false once
thumbs bypass the queue. Two concurrent misses (a thumb connect racing a
download connect on fresh launch) would open the same session file twice
and leak an engine. Fix inside this task: a per-server "connecting" guard
(~15 lines + test) so concurrent callers await the same connect. This
touches a shared path downloads depend on — its serial-call behavior is
unchanged.

### 2. UI: selection + PreviewPanel + aside split

- **FileTable**: row click → `onSelect(row)`; App holds
  `selectedUniqueId: string | null` + the selected row; selected row gets a
  token-based highlight. Rows re-render on refresh; if the selected
  `file_unique_id` is gone from the list, selection resets.
- **PreviewPanel** (new): props = selected row (or null) + server id. On
  selection change → `getThumbnail(...)` via a new `lib/tauri.ts` wrapper.
  The frontend skips the fetch for `audio`/`voice` and `unavailable` rows by
  `media_type`/flag (icon shown directly, no command call). States: nothing
  selected → "Select a file to preview" hint; loading → spinner; thumb →
  centered image + file name below; no thumb → big media-type icon + name;
  error → short error line.
- **DownloadsAside**: two stacked sections, each with its own small header:
  Preview (flex-1, scrolls) on top; Downloads below (natural height, capped
  ~50% of the pane, scrolls; flood banner + queue unchanged). The existing
  toggle hides the whole aside (Preview + Downloads) as today (owner
  ruling C).
- **mockRuntime**: `get_thumbnail` stub returning a tiny data URL for mock
  rows with thumbable media types.

## Decisions

**Owner's:** dedicated persistent cache folder; thumbs only for types that
have them; refresh never re-downloads; the panel splits Preview + Downloads;
thumbnail of the selected file in the Preview part.

**Agent's calls (flagged for review):**

- Fetch on selection only — no prefetching of list thumbs.
- Thumbs bypass the download queue entirely (separate command, direct
  engine call).
- Transport to the UI as base64 data URLs (no asset-protocol config).
- Negative cache as a persisted 0-byte `.none` marker (cheap, survives
  restarts); in-flight dedupe in memory.
- No cache eviction/cap; no resizable split; single selection on row click;
  no auto-retry on flood errors.
- Cache key is `file_unique_id` alone (dedupes the same file across servers
  and chats).
- From the builder check (settled, flagged): (1) panel toggle = **C, hide
  the whole right panel as today** (owner's pick after seeing the state
  sketches; an earlier no-answer default to A was revoked — no answer =
  hard stop, now an AGENTS.md rule); (2) a per-server connecting guard in
  `ensure_source` closes the thumb-vs-download connect race this feature
  would open; (3) audio/voice and unavailable rows skip the fetch
  client-side (no `.none` round trip for known-thumbless media).

## Left to the builder

- Exact variant-pick heuristic and its unit tests (dimension data is on the
  concrete `Size`/`Cached`/`Progressive` structs; `PhotoSize::size()` gives
  bytes, `photo_type()` the letter).
- Mime sniffing helper + data-url encoding; `ThumbError` shape (plain string
  error vs small enum serialized to the frontend).
- Factoring the fetch for testability (a tiny trait like `DownloadSource`,
  or testing the pure parts: cache lookup, marker, variant pick, sniffing).
- Test placement: vitest for PreviewPanel/FileTable selection/aside split;
  cargo for cache behavior (hit/no-network, marker, dedupe, sniffing).
- Mock stub details; docs touch-ups (`architecture.md` data-flow note).
