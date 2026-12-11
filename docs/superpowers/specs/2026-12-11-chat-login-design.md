# Chat login (per-chat access tokens) — design

Replaces the shared `DESKTOP_API_KEY` with per-chat access tokens issued
through a bot `/login` code. The app only sees the chats it connected to.

## Decisions

- `DESKTOP_API_KEY` is removed. Old desktop builds stop working until the user
  reconnects a chat.
- `TEAM_CHAT_IDS` is removed. The webhook ingests every group the bot is in.
- Only group admins (`creator` / `administrator` via `getChatMember`) can run
  `/login` and `/logout`.
- Login code: 6 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no `0/O/1/I`),
  shown `XXX-XXX`, valid 2 minutes, single use. A new `/login` replaces that
  chat's older code. Input is case-insensitive; the dash is ignored.
- Tokens never expire. `/logout` (admin) deletes all of a chat's tokens.
  Several tokens per chat are allowed (one per `/login`).
- When the bot is removed from a group, all that chat's data is deleted.
- Out of scope: guess rate limiting (runbook gets a note to add a Vercel
  Firewall rate-limit rule on `/api/login`); `/api/config` still returns the
  bot credentials to any connected app.

## Server

### Data — migration `0004_chat_login.sql` (RLS on, no policies)

- `login_codes(code text primary key, chat_id bigint not null, expires_at timestamptz not null)`; unique on `chat_id`.
- `access_tokens(token_hash text primary key, chat_id bigint not null, created_at timestamptz default now())`; index on `chat_id`. Only the sha256 hash is stored.

### Webhook (`POST /api/webhook`, secret check unchanged)

- `/login` (also `/login@<bot>`) in a group/supergroup: admin → upsert code for
  the chat, bot replies in the same chat/topic: `Login code: XXX-XXX (valid 2 min)`.
  Non-admin → `Admins only`. Private chat → `Use this in a group`.
- `/logout`: admin → delete the chat's tokens, reply `Logged out all apps`.
- `my_chat_member` with new status `left` / `kicked`: delete the chat's
  `media_files`, `chats`, `access_tokens`, `login_codes`.
- Media/structure ingest: every group (the allowlist gate is gone).
- Replies via Bot API `sendMessage` with `TELEGRAM_BOT_TOKEN`. Failures are
  logged; the webhook still returns `200`.
- `buildSetWebhookPayload` adds `my_chat_member` to `allowed_updates`.

### `POST /api/login`

Body `{ "code": string }`. Normalize (uppercase, strip `-`/spaces). Valid and
unexpired → delete the code, create a random 32-byte base64url token, store its
hash, return `200 { token, chat: { id, title } }`. Otherwise
`401 { error: { code: "invalid_code" } }`. Bad body → `400 invalid_query`.

### Auth on `/api/files`, `/api/chats`, `/api/config`

`Authorization: Bearer <token>` → sha256 → `access_tokens` lookup → `chat_id`.
Unknown → `401 unauthorized`. `/api/files` and `/api/chats` are filtered to
that chat (`chats`: the group row and its topics); any `chat_id` query param is
ignored. `/api/config` accepts any valid token.

### Removed

`DESKTOP_API_KEY`, `TEAM_CHAT_IDS`, `parseTeamChatIds`, `verifyBearerToken`
(replaced by token lookup), `scripts/new-api-key.ts` + `pnpm new-api-key`.
Docs (`architecture.md`, `data.md`, runbook, `.env.example`, AGENTS.md) updated.

### Shared (`packages/shared`)

Additive only: `LoginRequestSchema`, `LoginResponseSchema`.

## Desktop

- A saved "server" entry becomes a chat connection: `{id, api_base_url,
  token, chat_id, chat_title}`, persisted in the same Rust-side settings file
  as today; the token never reaches the webview.
- "Connect server" → **Connect chat**. Dialog fields: server URL + 6 single-char
  inputs shown `XXX – XXX`. Auto-focus to the next input, Backspace moves back,
  pasting a full code fills all inputs, letters uppercased. Submit calls
  `/api/login` from Rust; success stores the connection and selects it.
- One chat shown at a time; every request uses that connection's token.
- "Remove" deletes the connection locally only (`/logout` revokes server-side).
- Errors shown in the dialog: invalid/expired code, server unreachable.
- Existing connections saved with the old API key fail with 401; the UI shows
  "Reconnect chat".

## Testing

- Server (vitest): code generation/normalization; `/api/login` (valid, expired,
  reused, wrong, bad body); token lookup + per-chat filtering on files/chats;
  webhook `/login` admin / non-admin / private, `/logout`, bot-removed cleanup;
  setWebhook payload.
- Desktop: code-input component (advance, backspace, paste, uppercase);
  Rust unit test for the login client and connection persistence.
