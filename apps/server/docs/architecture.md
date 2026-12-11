# Architecture — TG Archive server

How `apps/server` is designed: the routes it serves, who calls them, what it
connects to, and how it deploys. Read before changing data flow, auth, or the
Supabase interaction. Database structure: [data.md](data.md). Deploy/secrets
steps: [`../../../docs/runbook.md`](../../../docs/runbook.md).

## System overview

One process in a pnpm monorepo (`apps/server`, package name `server`): a
Next.js App Router app deployed to Vercel that ingests Telegram media
**metadata** and serves a Bearer-protected catalog. Media bytes never touch
the server — the desktop downloads them straight from Telegram over MTProto.

```
Telegram Bot API ──webhook──▶ POST /api/webhook ──upsert──▶ Supabase Postgres
                                                                  ▲
apps/desktop (Tauri) ──Bearer──▶ GET /api/files ────select────────┘
                                  GET /api/chats  (group/topic structure)
                                  GET /api/config (MTProto credentials)
apps/desktop ──MTProto (grammers)──▶ Telegram      (bytes, not via server)
```

- **packages/shared** (`@tgarchive/shared`) owns the wire contract as zod
  schemas (`MEDIA_TYPES`, row/response/config shapes). The server imports it
  directly (`transpilePackages`); the desktop's Rust side mirrors the shapes
  by hand.
- **API contract is additive-only**: fields may be added, never removed,
  renamed, or repurposed — old desktop binaries must keep working.

## Routes (`src/app/api/`)

| Route | Auth | Purpose |
|-------|------|---------|
| `POST /api/webhook` | `x-telegram-bot-api-secret-token` ≡ `TELEGRAM_WEBHOOK_SECRET` (timing-safe) | Telegram update → `/login` / `/logout` handling → `extractMediaFile` + `extractLinks` + `extractChatStructure` → upsert into `media_files` and `chats` for **every group** (negative chat id; private chats are never stored). `/login` (group admins only, checked via `getChatMember`) posts a 2-minute single-use code `XXX-XXX`; `/logout` (admins) deletes the chat's tokens. `my_chat_member` with status `left`/`kicked` deletes that chat's `media_files`, `chats`, `access_tokens`, `login_codes`. Wrong/missing secret → 401, empty body, zero DB calls. Unparseable body or nothing to store → `200 {"ok":true}`. Supabase/Bot API errors are logged, still `200` — the webhook never fails after the secret check. |
| `POST /api/login` | none (the code is the credential) | Body `{code}`; a valid unexpired code is consumed (single use) and a token is minted: `200 {token, chat:{id,title}}`. Wrong/expired/used → `401 invalid_code`; bad body → `400 invalid_query`. No guess rate limiting in the app — add a Vercel Firewall rate-limit rule (see runbook). |
| `GET /api/files` | `Authorization: Bearer <access token>` → sha256 → `access_tokens` → chat | Catalog query: `q` ilike on `file_name`/`caption` (`,()` stripped from `q`), `media_type` filter, always scoped to the token's chat (a `chat_id` param is ignored), `message_date desc, message_id desc`, range pagination, exact count. `limit` defaults 50, clamps to 100; `limit=0`, non-numeric `limit`/`offset`, out-of-domain `media_type` → 400. Response validated by `FilesResponseSchema` (`safeParse`; failure → 500 `internal`). |
| `GET /api/chats` | Bearer access token | The token's chat only: its group row and topics (`chats` table) as a flat list ordered `parent_id, id` — the desktop builds the tree from `parent_id` (group rows have `parent_id = 0`). No pagination (team-scale). Response validated by `ChatsResponseSchema` (`safeParse`; failure → 500 `internal`). |
| `GET /api/config` | Bearer access token (any chat) | Returns `TELEGRAM_API_ID` / `TELEGRAM_API_HASH` / `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` so the desktop can run MTProto itself. Any of them unset → 500 `config_missing`. |

### Route conventions

- Handlers use plain `Response.json(...)` / `new Response(...)` — **never
  import from `next/server`**. Routes stay unit-testable with zero Next
  runtime (the vitest suites exercise the handlers directly).
- Error envelope for 4xx/5xx: `{ "error": { "code": string, "message":
  string } }` — codes `unauthorized`, `invalid_code`, `invalid_query`, `config_missing`,
  `internal`.
- `runtime = "nodejs"` (webhook); `dynamic = "force-dynamic"` (files, config —
  env read per request).
- Never log tokens or keys.

## lib modules (`src/lib/`)

| Module | Role |
|--------|------|
| `auth.ts` | `verifyTelegramSecret` — sha256 both sides, then `crypto.timingSafeEqual`; empty expected value → always false. |
| `tokens.ts` | `authenticate(req)` — Bearer token → sha256 → `access_tokens` lookup → `{chatId}` or null. |
| `login-code.ts` | Pure: 6-char code (alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, 2-min TTL), `normalizeCode`, `formatCode`, token generate/hash. |
| `chat-login.ts` | `issueCode`, `redeemCode` (atomic delete = single use), `handleCommand` (`/login`, `/logout`, admins only), `purgeChat`. |
| `bot-api.ts` | `sendMessage`, `isChatAdmin` (`getChatMember`; any failure → not admin). |
| `bot-commands.ts` | Pure: `extractCommand`, `extractBotRemoval`. |
| `supabase.ts` | `getSupabaseAdmin()` — server-only secret-key client (`SUPABASE_URL` + `SUPABASE_SECRET_KEY`); env read per call, throws immediately when unset. |
| `telegram.ts` | Pure extractors — no I/O. `extractMediaFile(update)`: reads `message`/`edited_message`/`channel_post`/`edited_channel_post`; media priority `photo → document → video → audio → voice → video_note → animation → sticker`; photos take the largest `width*height` entry; derived `file_name`/`mime_type` fallbacks (e.g. `photo_<uid>.jpg`, `sticker_<uid>.tgs/.webp`); anonymous senders → null sender fields; keeps `message_thread_id` (null for non-forum). `extractChatStructure(update)`: `chats`-table writes — group row from `chat.title` (latest wins), then one topic write per message: full upsert on create/rename learn events, placeholder insert otherwise (`ignoreDuplicates` — never clobbers a learned name; icon-only `forum_topic_edited` has no name and stays a placeholder). |
| `fixtures.ts` | Shared Bot-API update fixtures for tests (imported by `telegram.test.ts` and route tests). |
| `set-webhook-payload.ts` | `buildSetWebhookPayload(baseUrl, secret)` — the setWebhook contract: `allowed_updates` = the 4 message kinds, `max_connections: 40`, trailing slashes normalized. |

## Ops scripts (repo root `scripts/`)

- `pnpm set-webhook [--dry-run]` — registers the webhook (`scripts/set-webhook.ts`, dotenv); `--dry-run` prints the payload with `secret_token` redacted to `***` and sends nothing.

`src/app/page.tsx` is the API-only notice page; there is no server UI. No
queues or jobs — everything is request-driven.

## External integrations

| Integration | Used for | Notes |
|-------------|----------|-------|
| Telegram Bot API | webhook delivery; `setWebhook` management | Every group the bot is in is ingested; a chat only becomes readable once an admin runs `/login`. Removing the bot deletes the chat's data. Bot setup: **Group Privacy OFF** (else most group media never reaches the webhook); toggling privacy on a group the bot is already in requires remove + re-add. |
| Supabase Postgres | `media_files` catalog | Via the Data API (PostgREST) through supabase-js only — no direct Postgres connection, no Storage/Auth, desktop never touches Supabase. RLS enabled, zero policies; `SUPABASE_SECRET_KEY` (`sb_secret_…`) is server-only and bypasses RLS but not table exposure (Data API + auto-expose stay on). |

## Deployment

Vercel, **Root Directory = `apps/server`**, 6 env vars (names in
`.env.example`; value sources and apply steps in the runbook). Node ≥ 22
(supabase-js 2.120 engines require it). Secrets live only in Vercel env
settings / the local `.env` — never in the repo, chat, or logs.
