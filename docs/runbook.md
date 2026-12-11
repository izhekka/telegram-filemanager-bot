# Desktop App Runbook — Telegram Media Archiver

Distribution, first launch, and secret rotation for the Tauri desktop app
(`apps/desktop`). Secrets never live in the repo, chat, or build artifacts
(spec §5.3).

## (a) Distribution

- Build per platform: `pnpm --filter desktop tauri build`
  - macOS bundle: `apps/desktop/src-tauri/target/release/bundle/` (`.app` / `.dmg`)
  - Windows: build on a Windows machine with the same command (`.exe`/`.msi`).
- Share the `.dmg` / `.exe` and the server URL. Access is per chat: a group
  admin sends `/login` in the group, the bot posts a code (valid 2 minutes),
  and the member enters the server URL and the code in **Connect chat**. The
  app then stores a chat access token locally. A token unlocks that chat's
  `/api/files` + `/api/chats` and `/api/config` (which serves the Telegram bot
  credentials per launch), so treat it as a credential.
- The app binary contains no secrets. Telegram credentials are fetched at
  runtime from `GET /api/config` and never persisted (only the grammers
  session file, which behaves as the bot credential).

## (b) macOS first launch

The app is unsigned in v1 (spec: ad hoc / unsigned within the team). Gatekeeper
blocks unidentified developers once:

1. Double-click the app → "can't be opened because Apple cannot check it..."
2. Right-click the app icon → **Open** → confirm **Open**. One-time per app
   version.

## (c) Windows first launch

Build on a Windows machine: `pnpm --filter desktop tauri build`. SmartScreen
warns on unsigned binaries once:

1. On launch, SmartScreen shows "Windows protected your PC".
2. **More info** → **Run anyway**. One-time.

## (d) Member offboarding

A departing member's copy can act as the bot (read group media) until rotation.
Revoke in Vercel env settings:

1. A group admin sends `/logout` in the group → every token of that chat is
   deleted; old installs fail closed with 401 until they reconnect. Members who
   stay run `/login` again.
2. Rotate `TELEGRAM_BOT_TOKEN` via BotFather (`/revoke`) → kills **all** MTProto
   authorizations of the bot, including the old session file. Deploy the new
   token in Vercel env vars; every legitimate install silently re-auths on next
   launch (spec §4.3).
3. (Paranoid) rotate the Supabase service-role key if the departed device also
   had repo/server access.

## (e) Lost laptop

Same as (d): `/logout` in each group + rotate `TELEGRAM_BOT_TOKEN` in Vercel. The
stale grammers session dies with the rotated token; the local
`settings.json`/`state.sqlite` on the lost laptop contain nothing usable after
rotation (the token no longer passes). File bytes on that machine were
only the files that member had already downloaded.

---

# Server Bot — First Deploy (plan Task 9)

One-time setup for the Vercel server (`apps/server`). Prerequisites: a
BotFather bot with **Group Privacy off**, `api_id`/`api_hash` from
my.telegram.org, and a test group with the bot added.

## 1. Apply the database migrations

### First deploy — 0001

Supabase dashboard → SQL Editor → paste, in this order:

1. `drop trigger if exists media_files_set_updated_at on public.media_files;`
2. the full contents of `apps/server/supabase/migrations/0001_media_files.sql`

(The drop line makes the paste re-runnable — `create trigger` alone errors on
a second run and aborts the rest of the script.)

Verify: `media_files` table + its 5 indexes exist; RLS enabled with **zero**
policies (Database → Tables → media_files → RLS on, no policies listed).

### 0002 — forum topics (`chats` table + `message_thread_id`)

Same SQL Editor paste, in this order:

1. `drop trigger if exists chats_set_updated_at on public.chats;`
2. the full contents of `apps/server/supabase/migrations/0002_chats_and_topics.sql`

**Apply BEFORE the next server deploy — this order is hard.** The migration
is purely additive (old code on the new schema is fine), but new code on the
unmigrated DB silently drops ingested media (upsert errors are logged, the
webhook still returns 200) and 500s `/api/files`. Migration first, deploy
second.

Verify: `media_files.message_thread_id` column exists; `chats` table +
`chats_parent_idx` exist; RLS on `chats` enabled with **zero** policies.

### 0003 — links (widened dedup key + `link` type)

Same SQL Editor paste: the full contents of
`apps/server/supabase/migrations/0003_links.sql` (the drop-constraint lines
are inside the migration itself; a second paste fails on the already-dropped
constraint — paste once).

**Apply BEFORE the next server deploy — this order is hard.** New server code
on the unmigrated DB makes EVERY `media_files` upsert fail (the old unique
key is gone: link rows would collide, and the webhook's conflict target is
the widened key) — errors are logged, the webhook still returns 200, so all
ingestion (media and links) silently stops. Migration first, deploy second.

Verify: `media_files` unique constraint `(chat_id, message_id,
file_unique_id)` exists (Database → Tables → media_files → indexes); the
`media_files_media_type_check` constraint lists `link` among its values.

## 2. Deploy to Vercel

Import the repo; set **Root Directory = `apps/server`**; add the six env
vars (names from `apps/server/.env.example`):

| Var | Value source |
|---|---|
| `SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `SUPABASE_SECRET_KEY` | Supabase → Project Settings → API Keys → create a **Secret API key** (`sb_secret_…`) (**server-only, never client/git/chat**) |
| `TELEGRAM_WEBHOOK_SECRET` | random ≥32 chars — you generate it; also needed in step 3 |
| `TELEGRAM_API_ID` | my.telegram.org → API development tools |
| `TELEGRAM_API_HASH` | my.telegram.org → API development tools |
| `TELEGRAM_BOT_TOKEN` | BotFather `/token` |

Verify: `https://<app>.vercel.app/api/files` without auth → `401` with the
`unauthorized` envelope.

Also apply migration `apps/server/supabase/migrations/0004_chat_login.sql`
(SQL editor). Recommended: a Vercel Firewall rate-limit rule on `/api/login`
(e.g. 10 requests/min per IP) — the app has no guess limiter of its own.

## 3. Register the webhook (from the repo root)

1. Create `.env` (copy root `.env.example`): `TELEGRAM_BOT_TOKEN`,
   `TELEGRAM_WEBHOOK_SECRET` (same value as Vercel), `PUBLIC_BASE_URL`
   (the `https://<app>.vercel.app` URL).
2. `pnpm set-webhook --dry-run` → review the payload (`secret_token` shown as `***`).
3. `pnpm set-webhook` (re-run after upgrading to chat login: it adds the
   `my_chat_member` update, needed to delete a chat's data when the bot is removed).
4. Verify: `curl https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getWebhookInfo`.
   If you changed Group Privacy **after** adding the bot to the group,
   remove and re-add the bot first — privacy changes don't apply retroactively.

## 4. Live smoke test

In the test group send: a photo, a >50 MB video, a two-photo album. Check in
Supabase (`media_files`): 4 rows; photo has derived `photo_<uid>.jpg` /
`image/jpeg` and the largest size; album rows share `media_group_id`;
`sender_name` populated.

API smoke:

```bash
# TOKEN: run /login in the group, then POST the code to /api/login
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://<app>.vercel.app/api/files?limit=10&media_type=video"
```

→ 200 with correct `pagination.total`; a bad `media_type` → 400
`invalid_query`; `q=<substring>` searches file names and captions.

## Troubleshooting

- **No rows after posting media**: check `getWebhookInfo`
  (`last_error_message`). Only groups (negative chat ids) are stored; private
  chats are ignored.
- **401 on the webhook from Telegram**: `TELEGRAM_WEBHOOK_SECRET` differs
  between Vercel and the registered webhook — re-run step 3.
