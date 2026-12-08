# Telegram Media Archiver — System Design

- **Date:** 2026-12-06
- **Status:** Reviewed (builder check passed; open questions resolved 2026-12-06) — awaiting owner approval
- **Project root:** `telegram-filemanager-bot/`

## Intent & Why

A team shares media (documents, video, archives) in a Telegram group. Telegram's cloud holds
every file forever, but the Bot API caps bot downloads at **20 MB**, so "just use a bot to fetch
files" fails exactly where it hurts — big videos, design archives, datasets.

The hybrid answer:

1. **Catalog in the cloud.** A privacy-mode-off bot watches the chat. A Vercel webhook stores
   each media message's **metadata only** (never bytes) in Supabase, keyed by
   `(chat_id, message_id)` — the coordinates an MTProto client needs to fetch the file itself.
2. **Bytes from Telegram directly.** A desktop app authenticates to MTProto **as the bot**
   (bot token + `api_id`/`api_hash`, no user account, no phone number), fetches the message by
   `(chat_id, message_id)`, and streams the file to a user-chosen folder — no size ceiling,
   up to 2 GB (4 GB for Premium-user uploads), with progress tracking.

The server never touches file bytes. All heavy data flows Telegram → desktop.

## Goals

- Every media message in the team chat appears in a searchable catalog within ~1s of being
  sent — catalog-side (a Supabase row), that is. The desktop has no push channel by design:
  it refreshes on window focus, after its own actions, and on a lazy ~60s idle timer.
- Team members can download any cataloged file at full size, regardless of the 20 MB Bot API cap.
- Desktop app is a single small binary per platform (no Node runtime, no sidecar process).
- Webhook retries and edited captions are safe (idempotent upserts, no duplicates).
- Server is zero-maintenance serverless; no queues, no workers, no always-on infrastructure.

## Non-Goals

- **Backfill** of messages sent before the bot joined the group (bots cannot read history; the
  catalog begins when the bot is added).
- User-account MTProto auth, phone numbers, or acting as any human team member.
- Multi-tenant SaaS auth, per-user accounts, org management.
- Serving, proxying, or storing file bytes anywhere but the downloading machine.
- Mobile clients.

## Anti-Goals (failure even if technically working)

- File bytes routed through Vercel — would exceed function limits, cost money, and put team
  files on a third-party server.
- Any bot credential baked into a distributed desktop binary or a git repo.
- The desktop app requiring a phone number or user login.

## Constraints

- **Vercel serverless:** request body ≤ 4.5 MB (Telegram updates are far smaller — fine);
  fast responses required (Telegram retries non-2xx with backoff, then gives up).
- **Supabase:** Postgres; access via `@supabase/supabase-js` with the service-role key,
  server-side only; RLS enabled with **no policies** (deny-by-default to the anon key).
- **Updates are not guaranteed to reach the MTProto session while a webhook is set** —
  Telegram's maintainers state bots with multiple active sessions get nondeterministic
  delivery. The desktop engine therefore cannot rely on updates and must address chats
  cold. (Resolution strategy: §4.2.)
- **MTProto auth is per-authorization:** the webhook (Bot API cloud) and each desktop install
  (MTProto session file) are independent authorizations of the same bot. Multiple concurrent
  desktop sessions are fine.
- **File size ceiling:** ~2 GB standard, ~4 GB if a Premium user uploaded the file.
- **Flood-wait:** MTProto enforces rate limits (`FloodWaitError` with a wait in seconds); the
  engine must respect them, not fight them.
- **Scope: one team group chat in v1** (per the spec). The backend stays multi-chat-ready —
  `chat_id` is a first-class column and `/api/files` filters by it — but v1 ships no
  chat-discovery endpoint and no UI chat switcher. A server-side allowlist closes the door
  on stray bot-adds (§3.1, §5.1).
- **v1 platforms: macOS and Windows** (owner-confirmed). Linux is out of scope for v1.
- **Distribution: ad hoc / unsigned within the team.** No notarization, no code-signing
  certs, no auto-updater in v1 — the runbook documents the one-time Gatekeeper
  ("right-click → Open") and SmartScreen ("More info → Run anyway") bypasses. Consequence:
  the API contract is **additive-only** (fields may be added, never removed, renamed, or
  repurposed) so older binaries in the wild keep working.

## Approaches Considered — Desktop MTProto Engine

| | Approach | Trades off | Verdict |
|---|---|---|---|
| A | **Tauri + GramJS as a Node sidecar** | Honors the original stack letter; all logic in TypeScript; GramJS is very battle-tested. Cost: ~+60–90 MB per platform, two processes, per-OS sidecar builds, IPC protocol to maintain. | Rejected |
| B | **Tauri + Rust `grammers`** (single process) | MTProto runs natively in the Tauri core: one small binary, one process, no Node runtime. `grammers` is the Rust sibling of the Telethon lineage. Cost: download-engine logic is written in Rust; ecosystem/docs thinner than GramJS. | **Chosen** |
| C | **Electron + GramJS** (main process) | Simplest dev story, one language, no IPC to invent. Cost: ~150–200 MB installs, heavy RAM baseline, abandons Tauri. | Rejected |

**Decision: B**, chosen by the owner in review. One consequence recorded here: the original
spec line "Desktop App: Tauri with GramJS" is **superseded** — the MTProto engine is
`grammers-client` + `grammers-session` in Rust, inside the Tauri process.

## Decisions Made (mine, overridable)

Where the conversation or spec left a real choice open, I made these calls:

1. **Monorepo (pnpm workspaces), not dual-repo.** One clone, shared API types, atomic changes.
   Server deploys to Vercel from `apps/server`; desktop builds from `apps/desktop` — the two
   still ship independently. Dual-repo buys nothing at team scale.
2. **UI framework: React + Vite.** The team writes Next.js on the server; React in the webview
   reuses that knowledge. (Svelte would be smaller, but familiarity wins here.)
3. **All network I/O in Rust, not the webview.** Catalog requests (`reqwest`), MTProto, and
   settings storage live in the Tauri core. The webview never holds API keys and never talks
   to the network directly — which also makes CORS moot. UI is pure presentation over Tauri
   commands/events.
4. **MTProto credentials fetched at runtime, never baked in.** New endpoint
   `GET /api/config` (same Bearer key as `/api/files`) returns `api_id`, `api_hash`,
   `bot_token` per launch. Leak model: every machine running the app can act as the bot —
   that is inherent to the design — but nothing lives in binaries, CI, or git history, and
   rotating `bot_token` on the server revokes every stolen copy at next launch.
5. **Pagination: offset-based** (`limit`/`offset` + `total`). Team-scale archives (thousands to
   tens of thousands of rows) don't need keyset pagination; offset is trivially consumable.
6. **`media_type` coverage beyond the spec:** `photo`, `document`, `video`, `audio`, `voice`
   (as specced) **plus** `video_note`, `animation`, `sticker` — round-video and GIFs are common
   in real group chats; stickers come along for free.
7. **No rate limiting on `/api/files` in v1.** Bearer key is the gate; a shared in-memory limit
   is meaningless on serverless anyway. (Upstash-based per-key limits = noted future hardening.)
8. **No server writeback of "message unavailable" in v1.** When the desktop finds a message
   deleted, it marks the row unavailable *locally* only. A `PATCH` status endpoint is a clean
   future addition once stale-state UX is understood.

---

## 1. Architecture Diagram & Data Flow

```
                        TELEGRAM CLOUD
   ┌───────────────────────────────────────────────────────────┐
   │   Team group chat (privacy mode off)      Bot API servers  │
   │        │ media message                    MTProto DCs     │
   └────────┼──────────────────────────────────┼───────────────┘
            │ (1) Update pushed                 │
            ▼                                   │
   ┌─────────────────────────────────────┐     │
   │  VERCEL (serverless, Next.js)        │     │
   │                                      │     │
   │  POST /api/webhook                   │     │
   │   ├─ verify X-Telegram-Bot-Api-      │     │
   │   │  Secret-Token (timing-safe)     │     │
   │   ├─ media? → extract metadata       │     │
   │   │  (chat_id, message_id, …)        │     │
   │   │   └─ (2) UPSERT ─────────────────┼──┐  │
   │   └─ 200 {ok:true} (fast)            │  │  │
   │                                     │  │  │
   │  GET /api/files  (Bearer key)        │  │  │
   │  GET /api/config (Bearer key)       │  │  │
   └──────────────┬──────────────────────┘  │  │
                  │                         ▼  │
                  │          ┌─────────────────────────┐
                  │          │  SUPABASE (Postgres)     │
                  │          │  media_files             │
                  │          │  unique(chat_id,         │
                  │          │    message_id)           │
                  │          │  trgm search indexes     │
                  │          └─────────────────────────┘
                  │
   (3) GET /api/files?q=&media_type=&limit=&offset=
                  │
   ┌──────────────┼──────────────────────────────────────────┐
   │  DESKTOP (TAURI, single process)  │                      │
   │                                   ▼                      │
   │  Webview UI (React)               catalog list/search    │
   │        ▲ Tauri commands + events                        │
   │        │                                                │
   │  Rust core                                               │
   │   ├─ settings.rs   (API base URL + Bearer key, local)    │
   │   ├─ api.rs        (reqwest: /api/files, /api/config)    │
   │   ├─ session.rs    (grammers session file in app-data)   │
   │   ├─ resolver.rs   (chat resolution, §4.2)               │
   │   ├─ fetch.rs      (get message by chat_id+message_id)   │
   │   └─ downloader.rs (queue, flood-wait, progress)         │
   │        │ (4) MTProto as the bot: get_messages_by_id      │
   │        │ (5) chunked download, direct to disk ────────────┼──► MTProto DCs
   │        ▼                                                │
   │   user-selected folder:  file.part → rename on success   │
   └──────────────────────────────────────────────────────────┘
```

Flow, numbered:

1. A media message lands in the chat. Telegram pushes the Update to the webhook (secret token
   in the header). Handler validates, extracts, upserts, returns 200 in well under a second.
   **No bytes flow to Vercel — ever.**
2. Upsert keyed on `(chat_id, message_id)` makes Telegram's webhook retries and caption edits
   idempotent.
3. Desktop polls `GET /api/files` (Bearer) to render the searchable catalog.
4. User picks a file (or an album). The Rust engine resolves the chat, calls MTProto
   `messages.getMessages` as the bot, and verifies the message still exists.
5. The engine streams the file chunk-by-chunk straight to disk, emitting progress events to
   the UI; flood-waits pause the queue with a countdown, then resume.

Two independent trust domains, worth keeping in mind: the **Vercel domain** (webhook secret +
Bearer key + Supabase service key) and the **Telegram domain** (`api_id`/`api_hash`/`bot_token`,
delivered per-launch via `/api/config`). Compromise of one does not imply the other, except
that the Bearer key unlocks `/api/config` — which is why §5 treats it as a credential.

## 2. Database Schema & Indexes

One table. Supabase migration file: `apps/server/supabase/migrations/0001_media_files.sql`.

```sql
-- 0001_media_files.sql
create extension if not exists pg_trgm;

create table if not exists public.media_files (
  id              uuid        primary key default gen_random_uuid(),
  chat_id         bigint      not null,
  message_id      bigint      not null,
  media_type      text        not null,
  file_unique_id  text        not null,
  file_name       text,
  mime_type       text,
  file_size       bigint,
  media_group_id  text,
  sender_user_id  bigint,
  sender_name     text,
  caption         text,
  message_date    timestamptz not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  unique (chat_id, message_id),   -- dedup + the desktop's lookup key

  constraint media_files_media_type_check
    check (media_type in
      ('photo', 'document', 'video', 'audio', 'voice',
       'video_note', 'animation', 'sticker'))
);

-- Deny-by-default: no policies created for any role.
alter table public.media_files enable row level security;

-- Listing & pagination: newest first per chat
create index media_files_sort_idx
  on public.media_files (chat_id, message_date desc, message_id desc);

-- media_type filter + recency sort
create index media_files_media_type_idx
  on public.media_files (media_type, message_date desc);

-- Substring search on filename and caption (ilike '%q%')
create index media_files_file_name_trgm
  on public.media_files using gin (file_name gin_trgm_ops);
create index media_files_caption_trgm
  on public.media_files using gin (caption gin_trgm_ops);

-- Album grouping
create index media_files_media_group_idx
  on public.media_files (media_group_id)
  where media_group_id is not null;

-- (future) local-availability bookkeeping, phone-home state:
-- alter table public.media_files add column status text not null default 'available';
```

Schema decisions:

- **Dedup:** `unique (chat_id, message_id)` is both the idempotency key (webhook retries,
  re-sends, edited captions) and exactly the coordinate pair the desktop needs. Telegram
  retries the same Update twice? Upsert. Caption edited? Upsert refreshes `caption`,
  `file_name`, `mime_type`, `file_size`, `updated_at`.
- **`file_unique_id`** (stable across sessions) is stored; the rotatable `file_id` is
  deliberately not — the desktop never uses Bot API file handles. `file_unique_id` is what
  the desktop uses to recognize "I already downloaded this exact file" even after a
  re-share (recorded in the desktop's local state store, §4.8).
- **`file_size` / `chat_id` / `message_id` as `bigint`:** all stay below 2^53, so they travel
  safely as JSON numbers end-to-end (Supabase → Next.js → Rust/serde → UI).
- **Photos have no `file_name`/`mime_type` in the Bot API payload.** The webhook derives them:
  `photo_<file_unique_id>.jpg` / `image/jpeg`, and picks the largest photo size. Stickers
  derive `webp`/`tgs` from their sticker set; this derivation lives in one extractor function.
- **Sender:** `message.from` is missing for anonymous-admin messages and channel posts;
  `sender_name` is nullable and falls back to a constant (`"Anonymous"` / the chat title) at
  display time, never blocking ingest.
- **Search** is `file_name ilike '%q%' or caption ilike '%q%'` — `pg_trgm` GIN indexes make
  that fast at team scale (full-text search/tsvector = over-engineering here).

## 3. API Specification

All responses: `application/json`. Error envelope for 4xx/5xx from our own endpoints:

```json
{ "error": { "code": "unauthorized", "message": "Missing or invalid bearer token" } }
```

### 3.1 `POST /api/webhook`

Called by Telegram only.

**Headers**
```
Content-Type:               application/json
X-Telegram-Bot-Api-Secret-Token: <TELEGRAM_WEBHOOK_SECRET>
```

**Request** — a standard Bot API `Update` object. Fields we care about:
`message` / `edited_message` / `channel_post` / `edited_channel_post`, each carrying
`chat.id`, `message_id`, `from`, `date`, `caption`, `media_group_id`, and one media
payload (`photo[] | document | video | audio | voice | video_note | animation | sticker`).

**Handling rules**

1. Compare the secret token header to `TELEGRAM_WEBHOOK_SECRET` using a timing-safe compare.
   Mismatch → **401**, body empty, do nothing else.
2. Update types we don't ingest (service messages, text-only, `my_chat_member`, …) →
   no DB touch.
3. Chat id not in the `TEAM_CHAT_IDS` allowlist (§5.1) → no DB touch. A stray
   "add the bot to another group" cannot silently grow the catalog.
4. Media message → build the row (deriving photo names as in §2) → upsert on
   `(chat_id, message_id)`.
5. Always answer **200** for authenticated requests, fast — Telegram retries non-2xx, then
   gives up on the update; we never want it to retry a successful ingest.

**Response (success)**
```json
{ "ok": true }
```

**Errors:** `401` invalid/missing secret token. Everything else is still `200 {ok:true}`
— an unparseable update is logged (server logs + a `log` level we can alert on) and
swallowed; failing loudly only burns Telegram's retry budget.

**Implementation notes:** App Router route handler (`src/app/api/webhook/route.ts`),
`export const runtime = "nodejs"`, no auth middleware, body read once. Deploy-time:
`maxDuration` default is fine (handler is one upsert).

### 3.2 `GET /api/files`

Protected catalog listing for the desktop app.

**Headers**
```
Authorization: Bearer <DESKTOP_API_KEY>
```

**Query parameters**

| Param | Type | Default | Notes |
|---|---|---|---|
| `q` | string | — | substring match against `file_name` and `caption` |
| `media_type` | string | — | one of the §2 CHECK values |
| `chat_id` | int | — | optional scope to one chat |
| `limit` | int | 50 | 1–100, clamped |
| `offset` | int | 0 | page index |

**Response 200**
```json
{
  "data": [
    {
      "id": "0a1b2c3d-…",
      "chat_id": -1001234567890,
      "message_id": 4821,
      "media_type": "video",
      "file_unique_id": "AQADUp8AAavI0Us",
      "file_name": "design-review-12.mp4",
      "mime_type": "video/mp4",
      "file_size": 486400000,
      "media_group_id": "1327481290123",
      "sender_user_id": 987654321,
      "sender_name": "Yauheni",
      "caption": "Final cut — v2",
      "message_date": "2026-12-05T18:03:11+00:00",
      "created_at": "2026-12-05T18:03:12.4Z",
      "updated_at": "2026-12-05T18:03:12.4Z"
    }
  ],
  "pagination": { "total": 1337, "limit": 50, "offset": 0 }
}
```

**Errors**

- `400` — `media_type` not in the allowed set, `limit`/`offset` non-numeric or negative.
- `401` — missing/bad Bearer key.
- `429` (future) — per-key rate limiting if ever needed.
- `500` — Supabase unreachable; generic message, details only in server logs.

`total` comes from a PostgREST `count: "exact", head: true` request alongside the page query.

### 3.3 `GET /api/config`

Same Bearer gate as `/api/files`. Returns the Telegram credentials the desktop MTProto engine
needs. Called once per app launch (and on manual "refresh credentials").

**Response 200**
```json
{
  "api_id": 123456,
  "api_hash": "0123456789abcdef…",
  "bot_token": "123456:AAH…",
  "webhook_secret": "<TELEGRAM_WEBHOOK_SECRET>"
}
```

`webhook_secret` (added during planning) lets the desktop restore the webhook itself after
the §4.2 seeding toggle; the app composes the webhook URL from its own configured base URL.
Additive to the contract; grants no new capability over `bot_token`, which can already
set/delete webhooks.

**Errors:** `401` as above. This endpoint is the reason the Bearer key is treated as a
full credential (§5): it must not be committed, logged, or shared beyond the team.

**Implementation notes:** Values are read from Vercel env vars at request time (no caching
beyond the request) so rotation takes effect immediately.

## 4. MTProto Download Flow & Edge Cases

> **Library facts (researched & confirmed against docs.rs / grammers source, 2026-12):**
> the grammers GitHub repo is **archived; development lives on Codeberg**
> (`codeberg.org/Lonami/grammers`); current crate is **grammers-client 0.12** with a
> significantly reworked API. Key facts used below: bot auth is `bot_sign_in(token, api_hash)`;
> `Session` is now a trait with a `storages::Sqlite` backend (SQLite file, recommended);
> by-id fetch is `get_messages_by_id(peer, &[id]) → Vec<Option<Message>>` — bots **are**
> allowed to call the underlying `messages.getMessages`/`channels.getMessages` (Pyrogram's
> entire file-store-bot ecosystem runs on exactly this); chunked download is
> `iter_download(…) → DownloadIter` (chunk size 4 KiB–512 KiB, default 512 KiB; **no
> progress callback exists** — progress = counting chunk bytes); flood-waits surface as
> `InvocationError::Rpc { code: 420, value: Some(seconds) }`; DC migration
> (`FILE_MIGRATE_X`) and auth-key copying are handled automatically inside the download
> path; raw TL is available via the `grammers_client::tl` re-export.

### 4.1 Engine shape (Rust, inside the Tauri process)

```
UI (React)
  │  invoke: list/search catalog  →  api.rs ──── GET /api/files (reqwest)
  │  invoke: download(rowIds, dir) →  downloader.rs
  │  event:  download://progress { id, bytes, total, state }
  │  event:  download://flood { id, wait_seconds }
  ▼
downloader.rs
  ├─ DownloadQueue  (tokio mpsc; concurrency = 1; user can pause/cancel)
  ├─ per item:
  │    1. session.rs  — load/create session (bot auth once, reused forever)
  │    2. resolver.rs  — resolve chat_id → PeerRef (see 4.2)
  │    3. fetch       — get_messages_by_id(peer, &[message_id]);
  │    4. download    — stream to <dir>/<safe_name>.part, rename when done
  └─ progress events throttled to ~4 Hz (not per chunk)
```

Design rules:

- **Concurrency 1.** Big-file download is network-bound; parallel downloads just multiply
  flood-wait risk and compete for bandwidth. The queue serializes; the UI shows the line.
- **Direct-to-disk streaming.** Chunks go to `*.part` file handles; RAM stays flat even at
  4 GB. On success: `fsync` + atomic rename to the final name. A crashed/interrupted download
  leaves a `.part` file that a later run can resume (or overwrite after user prompt).
- **Filename hygiene.** `file_name` comes from Telegram and is untrusted: strip path
  separators, control chars, and `.`/`..` components; enforce a length cap; fall back to
  `file_<file_unique_id>` when empty; on collision with an existing file, append
  ` (n)` before the extension — never overwrite silently.
- **Progress, not spam.** Emit progress events at ~4 Hz or on ≥1% jumps; the UI smooths
  between them.

### 4.2 Chat resolution — the fresh-session problem

A brand-new MTProto bot session has never "seen" the chat. And with a Bot API webhook
registered, Telegram does **not guarantee** the MTProto session receives updates at all
(maintainer-confirmed: bots with multiple sessions get nondeterministic delivery), so the
session cannot count on updates to teach it peers. Resolution strategy, in order:

1. **Session cache (steady state):** `resolver.rs` first asks the session for a cached
   `PeerRef`. `ClientConfiguration { auto_cache_peers: true }` (the default) persists every
   peer the session ever meets into the SQLite session file — after the first successful
   resolution of a chat, this is the only path taken.
2. **Zero access hash (primary, officially sanctioned):** on a cache miss, build the
   *ambient* peer ref — raw id, `access_hash = 0`. Telegram's official peer documentation
   says the zero hash **"must be used by bots"**; the Telethon author confirms
   `channels.getChannels`/`getMessages` work for bots this way; and grammers ships exactly
   this primitive (`PeerId::to_ambient_ref()`, `PeerAuth(0)` → `InputPeerChannel { access_hash: 0 }`).
   Basic groups never need a hash at all (`InputPeerChat { chat_id }`).
3. **Scripted seeding (fallback):** if the server rejects the ambient ref
   (`PEER_ID_INVALID`) for a given private chat, first-run UX runs a scripted seed: the app
   calls Bot API `deleteWebhook`, connects the MTProto session, streams updates until any
   one message arrives from the target chat (a team member sends one — any message
   auto-caches the peer), then re-registers the webhook itself using the `webhook_secret`
   from `/api/config` (§3.3) and the app's own base URL. With the webhook deleted, the MTProto session is the bot's only update
   consumer, so the message is guaranteed to arrive. Deterministic, ~10 seconds,
   admin-guided in the UI.

Contract: **resolver.rs turns `chat_id → PeerRef`, and every fallback is scripted in
first-run UX** — no undocumented manual steps. Resolution runs at most once per chat per
install (again only if the session file is deleted or the chat re-created).

One honestly-labeled risk: no public end-to-end example of zero-hash by-id fetch on a
fresh *grammers* bot session exists (the zero-hash facts come from official docs + Telethon
source comments + grammers source, not a grammers bot demo). The build plan's first
milestone is therefore a **10-minute spike**: fresh session → `bot_sign_in` →
`get_messages_by_id` with the ambient ref against the real bot and chat. If it works
(expected), seeding is belt-and-suspenders; if not, seeding is the answer.

### 4.3 Session persistence

- Session is a SQLite file (`grammers_session::storages::Sqlite`) in the OS app-data dir
  (e.g. `~/Library/Application Support/<app>/session.sqlite` / `%APPDATA%\<app>\`),
  directory `0700`, created on first run, kept forever. It doubles as the peer cache (§4.2).
- Boot sequence: open/create the session → build the connection (0.12 style:
  `SenderPool` → `Client::new(handle)`, runner spawned on Tauri's async runtime) → if
  `!client.is_authorized()`, call `bot_sign_in(bot_token, api_hash)` with creds fetched
  from `/api/config`. No user interaction — bots have no 2FA/code dance.
- The session file **is a bot credential** (whoever holds it can act as the bot). §5 treats
  it accordingly. If the file is corrupt: delete + re-auth automatically (token is fetched
  per-launch, so re-auth is invisible to the user).
- Never ship a session file in the binary, never log its contents.

### 4.4 Flood-wait (`FloodWaitError`)

- In grammers it surfaces as `InvocationError::Rpc` with `code: 420` and
  `value: Some(seconds_to_wait)`; catch it at **both** the fetch step and the download loop.
  The built-in `AutoSleep` retry policy already absorbs short waits (default: 1 retry,
  ≤ 60 s) — keep that, and handle longer waits ourselves.
- Longer waits: pause the whole queue (not just the failing item), surface a countdown
  event to the UI (`download://flood`), sleep `min(seconds, 3600)`, resume automatically.
- Long flood-waits (> 1 h) park the queue and tell the user instead of silently waiting.
- Prevention over cure: concurrency 1, chunk pacing (default grammers part size), and
  avoiding retry storms (exponential backoff on transport errors, max 3 attempts per item
  before marking it failed).

### 4.5 Albums / `media_group_id`

- Telegram sends an album as N messages sharing one `media_group_id`; each message has its own
  `message_id` and one row each. Captions usually sit on the first message only — which is
  fine, search matches it, and the UI groups rows by `media_group_id` into one card with a
  "download all 5" action.
- "Download album" = enqueue each `(chat_id, message_id)` in the group; each resolves and
  streams independently; one flood-wait pauses the whole album's remaining items.

### 4.6 Missing / deleted messages

- `get_messages_by_id` returns `None` for that id when the message was deleted after
  ingest (guaranteed to happen — bots never receive deletion events, so the catalog
  accumulates stale rows by design).
- Handling: mark the row `unavailable` in the **local state DB** (§4.8; it survives
  restarts), show a badge in the UI, and never auto-retry it. Server state is untouched in
  v1 (§ Decisions #8).
- Same path covers "message predates the bot" (shouldn't occur — catalog starts at bot-join)
  and Telegram outages (distinguish `TIMEOUT`/transport errors → retryable, from
  `MESSAGE_ID_INVALID` → permanent).

### 4.7 Large-file download mechanics

- Streaming uses `iter_download(…) → DownloadIter`: sequential chunks, default/max chunk
  size 512 KiB, written straight to the `.part` file. **There is no progress callback in
  grammers** — progress = accumulated chunk bytes vs. the size from message metadata,
  which is exactly the throttle point our downloader loop already owns. grammers enforces
  Telegram's 4 KiB-alignment part-size rules internally.
- Multi-DC is grammers' job, not ours: on `FILE_MIGRATE_X` it re-invokes in the file's DC
  and copies the auth key automatically (`invoke_in_dc` + `copy_auth_to_dc`).
- Resume is supported: `DownloadIter::skip_chunks(n)` + seeking the `.part` handle picks
  up at the last chunk boundary (`skip_chunks(received / chunk_size)`); pre-allocating
  with `set_len(size)` keeps fragmented large files from thrashing. Interrupted 4 GB
  downloads are cheap to continue.
- 4 GB worst case → UI progress in bytes + speed + ETA.
- Free-disk check before starting (`file_size` + 10% headroom); fail fast with a clear
  message instead of dying at 90%.

### 4.8 Local state (what survives a restart)

A second small SQLite file in app-data — separate from the grammers session (§4.3), owned
by `state.rs`:

- `downloads (file_unique_id, chat_id, message_id, path, completed_at)` — backs the
  "downloaded" badge and a duplicate warning when re-downloading the same
  `file_unique_id` (even after a re-share).
- `unavailable (chat_id, message_id, detected_at)` — the §4.6 stale-row marks.

**Persistent across restarts:** download history and unavailable marks.
**Ephemeral:** the download queue itself — a restarted app starts with an empty queue;
`.part` files (§4.7) make re-enqueueing cheap, so queue persistence would buy little.

## 5. Security & Deployment Checklist

### 5.1 Environment variables (Vercel, production)

| Variable | Used by | Notes |
|---|---|---|
| `TELEGRAM_WEBHOOK_SECRET` | `/api/webhook` | Random ≥32 bytes; also pasted into the `setWebhook` call. Timing-safe compare. |
| `TEAM_CHAT_IDS` | `/api/webhook` | Comma-separated allowlist of chat ids to ingest; v1 holds exactly one (the team group). |
| `DESKTOP_API_KEY` | `/api/files`, `/api/config` | Random ≥32 bytes; shared with team via password manager. Gates MTProto creds too. |
| `SUPABASE_URL` | all routes | Project URL. |
| `SUPABASE_SECRET_KEY` | all routes | New-style secret API key (`sb_secret_…`, Project Settings → API Keys); server-only; never in any client; bypasses RLS (that's the point). Replaces the legacy `service_role` JWT, which retires 2027-02-18. |
| `TELEGRAM_API_ID` | `/api/config` | From my.telegram.org (one human, once — the team's app id). |
| `TELEGRAM_API_HASH` | `/api/config` | Same as above. |
| `TELEGRAM_BOT_TOKEN` | `/api/config` | From BotFather; rotatable; served to desktop per-launch. |

**Never on Vercel / never in the repo:** session files, users' phone numbers, file bytes,
anything from a desktop machine.

### 5.2 Webhook registration (run once, after first deploy)

```bash
curl -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://<your-app>.vercel.app/api/webhook",
    "secret_token": "'"$TELEGRAM_WEBHOOK_SECRET"'",
    "allowed_updates": ["message", "edited_message", "channel_post", "edited_channel_post"],
    "drop_pending_updates": false,
    "max_connections": 40
  }'
```

Then: `getWebhookInfo` to verify; send a photo to the chat; confirm a row appears.

### 5.3 Secret management between Vercel and the desktop

- The desktop stores exactly two long-lived local secrets: **API base URL + Bearer key**
  (settings screen on first run, saved in app-data with `0600`). Everything Telegram-shaped
  is fetched per-launch from `/api/config` — so rotating the bot token on the server side
  automatically re-keys every desktop install on next start.
- Distribution model: Bearer key via team password manager, never in the repo, chat, or
  build artifacts. On member exit: rotate `DESKTOP_API_KEY` + `TELEGRAM_BOT_TOKEN`, revoke
  Supabase keys if paranoid (cheap, scripted in the runbook).
- **Session file + Bearer key on a machine = that machine can act as the bot** (read group
  media, that's all the bot can do). Acceptable for a team tool; documented, and the runbook
  includes "laptop lost" steps: rotate `DESKTOP_API_KEY` + `TELEGRAM_BOT_TOKEN` + remove the
  bot's session via… revoking the bot token kills all MTProto authorizations.
- Desktop binary contains **no** secrets: no embedded tokens, no API keys, no default
  server URLs — all runtime-supplied.

### 5.4 Deployment checklist (ordered)

1. Supabase: create project → run `0001_media_files.sql` → confirm RLS is on, no policies.
2. BotFather: create bot, disable privacy mode (`/setprivacy` → Disable), add to the chat.
3. my.telegram.org: create app → note `api_id`/`api_hash`.
4. Vercel: import `apps/server`, set all seven env vars, deploy.
5. Run the `setWebhook` command above (from `scripts/`, not from history).
6. Smoke test: send a photo + a 50 MB video to the chat → two rows in Supabase.
7. Smoke test API: `curl -H "Authorization: Bearer $KEY" …/api/files` → 200 with both rows.
8. Build desktop (`pnpm tauri build`) → enter Bearer key → verify MTProto login + download
   of the 50 MB video end-to-end.
9. Ship: distribute the Bearer key via password manager; desktop settings screen takes
   API base URL + key on first run.

### 5.5 Owner-provided prerequisites (guided setup)

**None of these exist yet** (owner-confirmed 2026-12-06). The plan's first milestone is
therefore a guided setup session pairing the owner with the builder — no live code runs
before it:

1. BotFather: `/newbot` → bot token; `/setprivacy` → **Disable** (Group Privacy Mode off).
2. my.telegram.org: create app → `api_id` + `api_hash` (tied to the owner's human account).
3. A private test group: create it, add the bot, add one member, send a photo + a large video.
4. Supabase project + Vercel account (free tiers suffice).

Values go straight into Vercel env settings or `.env.local` (never the repo) at the §5.4
step where they belong. The milestone-0 spike (§4.2) is gated on items 1–3; deployment
(§5.4) on all four.

## 6. Project Folder Structure

Monorepo, pnpm workspaces. One clone; the two apps never share runtime code, only the API
contract types.

```
telegram-filemanager-bot/
├─ apps/
│  ├─ server/                        # Next.js (App Router) → Vercel
│  │  ├─ src/
│  │  │  ├─ app/
│  │  │  │  └─ api/
│  │  │  │     ├─ webhook/route.ts   # POST  — Telegram ingest
│  │  │  │     ├─ files/route.ts     # GET   — catalog (Bearer)
│  │  │  │     └─ config/route.ts    # GET   — MTProto creds (Bearer)
│  │  │  └─ lib/
│  │  │     ├─ supabase.ts           # service-role client, server-only
│  │  │     ├─ telegram.ts           # Update parsing + media extraction (one
│  │  │     │                        #   place for photo-name derivation etc.)
│  │  │     └─ auth.ts               # secret-token + bearer checks (timing-safe)
│  │  ├─ supabase/
│  │  │  └─ migrations/0001_media_files.sql
│  │  └─ next.config.ts
│  │
│  └─ desktop/                       # Tauri app
│     ├─ src/                        # React UI (Vite)
│     │  ├─ components/              # catalog list, search bar, album cards,
│     │  │                           #   download queue, progress, settings
│     │  └─ lib/tauri.ts             # typed invoke/on wrappers
│     ├─ src-tauri/
│     │  ├─ src/
│     │  │  ├─ main.rs               # tauri builder, tokio runtime, event wiring
│     │  │  ├─ commands.rs           # #[tauri::command] surface (UI ↔ Rust)
│     │  │  ├─ api.rs                # reqwest client for /api/files, /api/config
│     │  │  ├─ settings.rs           # API base URL + bearer key (app-data, 0600)
│     │  │  ├─ session.rs            # SQLite session: load/create + bot sign-in
│     │  │  ├─ resolver.rs           # (chat_id) → PeerRef, seeding fallback (§4.2)
│     │  │  ├─ fetch.rs               # get_messages_by_id (chat_id, message_id)
│     │  │  ├─ downloader.rs         # queue, flood-wait, .part streaming, progress
│     │  │  └─ state.rs              # local SQLite: downloads + unavailable (§4.8)
│     │  ├─ Cargo.toml               # tauri, grammers-client = "0.12" (repo now on
│     │  │                           #   Codeberg; GitHub is archived), tokio, reqwest,
│     │  │                           #   serde, thiserror
│     │  └─ tauri.conf.json
│     └─ package.json
│
├─ packages/
│  └─ shared/                        # API contract: zod schemas + TS types
│                                    #   for MediaFileRow, pagination, errors
├─ scripts/
│  ├─ set-webhook.ts                 # §5.2 command, reads .env, no secrets in history
│  └─ new-api-key.ts                 # rotation helper
├─ pnpm-workspace.yaml
└─ docs/superpowers/specs/           # this document
```

Why monorepo over dual-repo: shared contract types without publishing private packages;
atomic "add a column + update API + update UI" changes; one `pnpm install`. Deployment is
unaffected — Vercel builds from `apps/server` via its own detection; desktop builds from
`apps/desktop` in CI or locally.

## What's Left to the Builder

- **Milestone-0 spike (do first; gated on §5.5 items 1–3):** fresh grammers session → `bot_sign_in` →
  `get_messages_by_id` with an ambient (zero-hash) peer ref against the real bot and chat
  (§4.2 risk). Everything in §4 is sourced, but this exact path has no public end-to-end
  example; ~10 minutes settles it.
- Wire the tokio/tauri runtime (spawn the connection runner on Tauri's async runtime; no
  grammers-specific Tauri caveat is known, but none is ruled out either).
- UI polish decisions (album card layout, dark mode, sort persistence) — builder's taste.
- Testing strategy: extractor unit tests with recorded Telegram Update fixtures;
  API route tests with a Supabase test project; downloader integration test gated behind
  `TG_TEST_*` env vars (never in CI without credentials).
