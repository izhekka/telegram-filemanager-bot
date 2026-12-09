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

Single window. `App.tsx` wraps `Main` in `FirstRunGate` (unconfigured → only
the Settings screen renders). Main = `AppSidebar` / `FilterBar` (media
filter, pane toggles) / `SearchBar` + `SortMenu` / `FileTable` /
`DownloadsAside` → `DownloadsPanel`. The catalog refreshes on mount, on
search/filter change (debounced), on window focus, and every 60 s.

`src/lib/tauri.ts` is the **entire IPC surface** — typed `invoke()` wrappers
for the 13 commands below plus the native folder dialog. `catalog.ts` holds
the `CatalogRow` type (server row + local `downloaded`/`unavailable` flags),
client-side album grouping (`media_group_id`) and sort modes.
`src/mocks/mockRuntime.ts` fakes the whole Tauri runtime for the dev-only
`?mock=1` browser harness.

UI kit: shadcn/ui — rules in [ui.md](ui.md).

### Rust backend (`src-tauri/src/`)

- **Settings** (`settings.rs`, `commands.rs`): `{api_base_url, bearer_key}`
  persisted to `settings.json` (0o600); the key is the server's
  `DESKTOP_API_KEY`; never echoed back to the UI.
- **Server client** (`api.rs`): `reqwest` with `Authorization: Bearer` —
  `GET /api/files?q&media_type&chat_id&limit&offset` for the catalog,
  `GET /api/config` for MTProto credentials (`api_id/api_hash/bot_token`).
- **Engine** (`commands.rs` `connect_engine`, auto-run at launch): fetch
  config → open the libsql session → bot sign-in via **grammers** → wire the
  download queue's MTProto source. Peer resolution from Bot-API chat ids via
  `PeerId::from_bot_api_dialog_id` (`resolver.rs`).
- **Download queue** (`downloader.rs`): serial queue (mpsc, 1024-deep);
  per item: size probe → disk-space check (+10%) → sanitized, collision-free
  path → pre-allocated `.part` file → 512 KiB MTProto chunks → atomic rename.
  Resume = chunk-aligned `.part` truncation. `FLOOD_WAIT` (420) pauses and
  auto-sleeps ≤1 h, else parks the queue; transport errors retry 1/2/4 s,
  max 3; deleted source → `unavailable` recorded in the state DB. Progress
  reaches the UI as Tauri events `download://progress|flood|done|failed`
  (throttled ≥250 ms or ≥1%).
- **State DB** (`state.rs`, rusqlite `state.sqlite`): `downloads`
  (file_unique_id → path, completed_at) and `unavailable` tables — merged
  into catalog rows as flags. Startup order matters: warm up the libsql
  session before any rusqlite open (threading config) — see `lib.rs`.
- **Native shell**: folder picker via `tauri-plugin-dialog`,
  reveal/open via `tauri-plugin-opener` (`reveal.rs`).

## Server (`apps/server`) — what the desktop depends on

Next.js App Router, API-only. The desktop consumes two Bearer-protected
(`DESKTOP_API_KEY`) endpoints — the full contract is in the Rust section
above (`api.rs`):

- `GET /api/files` — the catalog (search / filter / pagination).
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
