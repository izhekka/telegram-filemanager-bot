# Architecture — TG Archive desktop app

How the desktop app is designed, what it connects to, and how the rest of
the system feeds it. Read before changing data flow, IPC, or server
interaction.

## System overview

A Telegram media archive for a team. Three moving parts in a pnpm monorepo:

```
Telegram Bot API ──webhook──▶ apps/server (Next.js API) ──▶ Supabase Postgres
                                   │  GET /api/files            (media_files)
                                   │  GET /api/config
                                   ▼
             apps/desktop (Tauri 2) ── MTProto ──▶ Telegram (media download)
                 React UI ◀──Tauri IPC──▶ Rust backend (queue, state DB)
```

- **apps/server** ingests Telegram updates via webhook and stores *catalog
  metadata* (no media bytes) in Supabase Postgres. Also hands MTProto
  credentials to the desktop.
- **apps/desktop** is the team's viewer/downloader: browses the catalog and
  downloads the actual media bytes **directly from Telegram over MTProto**
  (bot login) — not from the server.
- **packages/shared** — zod schemas (`MEDIA_TYPES`, row/response/config
  shapes) shared by server and desktop TS; the Rust side mirrors the shapes
  by hand in `types.rs`.

## Desktop app: two halves behind a Tauri IPC boundary

### React frontend (`src/`)

Single window. `App.tsx` wraps `Main` in `FirstRunGate` (no server
connected → only the Connect chat screen renders). Main = `AppSidebar` (one row
per connected chat: status dot, chat title, hover delete, groups as children) /
`FilterBar` (media filter, pane toggles) / `SearchBar` + `SortMenu` /
`FileTable` / `DownloadsAside` → `DownloadsPanel`. The catalog refreshes on
selection/search/filter change (debounced), on window focus, and every 60 s;
the sidebar status dots probe on mount and every 60 s.

Server-tree interaction (ZCode-projects style): a server row click only
expands/collapses it — server rows never show a selection pill. The
**selected chat implies its server**; the selection is sticky (re-clicking
the active chat does nothing) and only another chat or deleting its server
changes it. With no chat selected the file panel shows a hint. `lib/uiState.ts`
persists `{selectedServerId, selectedChatId, expandedServerIds, sidebarWidth}`
to `localStorage` (`tgarchive-ui-state-v1`) — written only after the initial
restore, so a mount can never wipe stored state; dangling ids are dropped on
restore.

`src/lib/tauri.ts` is the **entire IPC surface** — typed `invoke()` wrappers
for the commands below plus the native folder dialog. `catalog.ts` holds
the `CatalogRow` type (server row + local `downloaded`/`unavailable` flags),
client-side album grouping (`media_group_id`) and sort modes.
`src/mocks/mockRuntime.ts` fakes the whole Tauri runtime for the dev-only
`?mock=1` browser harness.

UI kit: shadcn/ui — rules in [ui.md](ui.md).

### Rust backend (`src-tauri/src/`)

- **Settings** (`settings.rs`, `commands.rs`): `{servers: [{id,
  api_base_url, bearer_key, chat_id?, chat_title?}]}` persisted to
  `settings.json` (0o600); one entry per connected chat, and `bearer_key`
  holds that chat's access token; never echoed back to the UI. The legacy
  single-server file shape is migrated on load (wrapped into one entry,
  rewritten in the new shape); such old API-key entries get 401 and must be
  reconnected. Commands: `list_servers` (id, URL, chat title) /
  `connect_chat(api_base_url, code)` (`POST /api/login`, saves the token;
  reconnecting the same chat replaces its entry) / `delete_server` /
  `get_settings_view` → `{configured}`.
- **Server client** (`api.rs`): `reqwest` (10 s timeout) with
  `Authorization: Bearer <chat token>` — `GET /api/files?q&media_type&limit&offset` (the server scopes it to the token's chat)
  for the catalog, `GET /api/chats` for the group/topic structure,
  `GET /api/config` for MTProto credentials (`api_id/api_hash/bot_token`).
  Every call is per-server: the commands take a `server_id` and resolve it
  against the settings list (`unknown server` on a miss).
- **Engines, one per server** (`commands.rs` `ensure_source`): connected
  lazily on the first download **or thumbnail fetch** from that server and
  cached in
  `AppState.engines` (`server_id → {source, engine}`; the engine stays alive
  because it holds the grammers updates receiver). Fast path = map hit; on a
  miss: a per-server connect guard serializes concurrent misses (a thumb
  fetch racing a download — after acquiring the guard the engines map is
  re-checked, so a session is never opened twice), then `/api/config` →
  per-server session file `session-<id>.sqlite` → bot
  sign-in → cache. `connect_chat` (replacing an entry) and `delete_server` drop the cached engine
  and the session file so the next download
  re-keys fresh. There is **no** launch auto-connect and no manual
  `connect_engine`. Peer resolution from Bot-API chat ids via
  `PeerId::from_bot_api_dialog_id` (`resolver.rs`). The legacy unnamed
  `session.sqlite` remains only the libsql warmup db opened at setup.
- **Download queue** (`downloader.rs`): serial queue (mpsc, 1024-deep).
  **Routing is per item**: `DownloadItem.server_id` and an injected
  `SourceResolver` resolve the item's own server's source at item-start
  (`process()`), so interleaved downloads from several servers never cross
  bots (Telegram file ids are bot-scoped). The queue is serial, so this
  resolver path is never called concurrently; `ensure_source` itself can be
  (thumbnail fetches bypass the queue) and serializes its own connects per
  server. Per item: size probe → disk-space
  check (+10%) → sanitized, collision-free path → pre-allocated `.part` file
  → 512 KiB MTProto chunks → atomic rename. Resume = chunk-aligned `.part`
  truncation. `FLOOD_WAIT` (420) pauses and auto-sleeps ≤1 h, else parks the
  queue; transport errors retry 1/2/4 s, max 3; deleted source →
  `unavailable` recorded in the state DB. Progress reaches the UI as Tauri
  events `download://progress|flood|done|failed` (throttled ≥250 ms or ≥1%).
- **Thumbnails** (`thumbs.rs`, `get_thumbnail` command): the selected file's
  Telegram thumbnail as a base64 data URL — **bypasses the download queue**
  (tiny fetches must not delay/park real downloads). Flow: disk cache →
  `.none` marker → session memo → MTProto fetch (smallest located
  PhotoSize ~200–640 px, else inline variant). Cache lives in
  `app-data/thumbnails/`, keyed by `file_unique_id`, reused across
  launches; media with no thumbnail (audio/voice, some documents — and
  un-sniffable non-raster payloads like sticker vector paths) get a
  persisted 0-byte `.none` marker so they never re-fetch. Errors (gone,
  flood, transport) are transient: never memoized, retried on re-select.
  The UI fetches only on row selection; audio/voice and `unavailable` rows
  are skipped client-side. `PhotoSize` variant rules and cache behavior are
  unit-tested in `thumbs.rs`.
- **State DB** (`state.rs`, rusqlite `state.sqlite`): `downloads`
  (file_unique_id → path, completed_at) and `unavailable` tables — merged
  into catalog rows as flags. Caveat: `file_unique_id` is bot-scoped, so
  rows from two different servers could in theory collide (accepted). Startup
  order matters: warm up the libsql session before any rusqlite open
  (threading config) — see `lib.rs`.
- **Native shell**: folder picker + delete confirmation via
  `tauri-plugin-dialog`, reveal/open via `tauri-plugin-opener` (`reveal.rs`).

## Server (`apps/server`) — what the desktop depends on

Next.js App Router, API-only. The desktop consumes three Bearer-protected
(per-chat access token) endpoints plus `POST /api/login` — the full contract is in the Rust section
above (`api.rs`):

- `GET /api/files` — the catalog (search / filter / pagination).
- `GET /api/chats` — the group/topic structure (sidebar groups).
- `GET /api/config` — MTProto credentials that boot the download engine.

Everything else — the webhook, auth details, route behavior, deployment —
is the server's own concern:
[`../server/docs/architecture.md`](../../server/docs/architecture.md).

## External integrations

| Integration | Used for | Where |
|-------------|----------|-------|
| Telegram Bot API | webhook ingestion; setWebhook management | server webhook; `scripts/`; desktop's webhook-swap peer-seeding fallback (`session.rs`) |
| Telegram MTProto (grammers 0.12) | bot sign-in, message fetch, chunked media download | desktop Rust only |
| Supabase Postgres | stores the catalog the API serves | server only (the desktop never touches Supabase) — [`../server/docs/data.md`](../../server/docs/data.md) |

No Supabase Storage/Auth; libsql appears only as grammers' session-file
format (not a remote Turso DB); reqwest uses rustls.

## Catalog schema (`public.media_files`)

Owned by the server: columns, RLS stance, indexes, and migration notes live
in [`../server/docs/data.md`](../../server/docs/data.md). Desktop-relevant
facts: `unique (chat_id, message_id)` is the row identity behind the
catalog; `media_group_id` groups album messages for client-side grouping.

Runbook for deployments/secrets: `docs/runbook.md` (repo root).
