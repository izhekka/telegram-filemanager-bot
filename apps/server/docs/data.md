# Data — TG Archive server (Supabase Postgres)

The server's only database is the Supabase project's Postgres, reached
**only** through the Supabase Data API (PostgREST) via `@supabase/supabase-js`
— there is no direct Postgres connection anywhere. `SUPABASE_URL` is the bare
project URL (`https://<ref>.supabase.co`, no `/rest/v1/` — supabase-js appends
it). Access is server-only, with the new-style secret key `SUPABASE_SECRET_KEY`
(`sb_secret_…`); the legacy `service_role` JWT it replaced retires 2027-02-18.
Apply/verify steps: [`../../../docs/runbook.md`](../../../docs/runbook.md).

## Table `public.media_files`

One row per ingested Telegram media message. Metadata only — media bytes are
never stored here (the desktop downloads them straight from Telegram).

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | uuid | no | PK, `gen_random_uuid()` |
| `chat_id` | bigint | no | Bot-API chat id (negative for groups) |
| `message_id` | bigint | no | Bot-API message id |
| `message_thread_id` | bigint | yes | forum topic id (per group); null for non-forum chats |
| `media_type` | text | no | check-constrained to the 9 shared types (8 media + `link`) |
| `file_unique_id` | text | no | Telegram's stable file identity; link rows: `lnk-` + sha256(url) |
| `file_name` | text | yes | extracted, or derived (e.g. `photo_<uid>.jpg`) |
| `mime_type` | text | yes | extracted, or derived |
| `file_size` | bigint | yes | bytes; photos = largest size entry |
| `media_group_id` | text | yes | album grouping — N messages share one id |
| `sender_user_id` | bigint | yes | null for anonymous admins |
| `sender_name` | text | yes | first + last name, null for anonymous |
| `caption` | text | yes | refreshed on `edited_message` |
| `message_date` | timestamptz | no | from the update's unix `date` |
| `created_at` | timestamptz | no | default `now()` |
| `updated_at` | timestamptz | no | default `now()`; trigger-bumped on update |

**Dedup key: `unique (chat_id, message_id, file_unique_id)`** (widened in
0003). Every webhook insert is an upsert with
`onConflict: "chat_id,message_id,file_unique_id"` — Telegram re-deliveries
and caption edits update the existing row instead of duplicating or failing.
Media rows were already unique on the narrower `(chat_id, message_id)` pair;
the widened key lets sibling link rows of one message coexist (link rows:
`media_type = 'link'`, `file_name` = the URL, `file_unique_id` =
`lnk-<sha256(url)>`, media/size fields null). A message edited to remove a
link leaves its link row in place (forward-only archive).

**Check constraint** `media_files_media_type_check` pins `media_type` to the
same 9 values as `MEDIA_TYPES` in `packages/shared`: `photo`, `document`,
`video`, `audio`, `voice`, `video_note`, `animation`, `sticker`, `link`.

**Row-level security: enabled, zero policies** — deny-by-default. Nothing can
read or write the table except the secret-key client, which bypasses RLS (but
NOT table exposure — see the dashboard settings below). No Supabase
Auth/Storage; no other tables.

**`updated_at` trigger** (`set_updated_at`, `before update`): keeps
`updated_at` authoritative on every update (e.g. caption edits).

### Indexes (5)

| Index | Purpose |
|---|---|
| `media_files_sort_idx` (`chat_id, message_date desc, message_id desc`) | listing + pagination, newest first per chat |
| `media_files_media_type_idx` (`media_type, message_date desc`) | media-type filter + recency sort |
| `media_files_file_name_trgm` (GIN `gin_trgm_ops`) | ilike substring search on file name |
| `media_files_caption_trgm` (GIN `gin_trgm_ops`) | ilike substring search on caption |
| `media_files_media_group_idx` (`media_group_id`, partial `where not null`) | album grouping |

Requires the `pg_trgm` extension (created in the migration). The migration
also sketches a future `status` column (local-availability bookkeeping) as a
comment — not applied.

## Table `public.chats`

The group/topic structure record (added in migration 0002). One row per
group and per known topic; rows are never deleted (it's an archive record).
A row's kind is derivable: `parent_id = 0` → group.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | bigint | no | group: Bot-API chat id; topic: `message_thread_id` (**per group**) |
| `parent_id` | bigint | no | group: 0 (root sentinel); topic: the group's Bot-API chat id |
| `name` | text | yes | group title / topic name; null until learned (placeholder rows) |
| `created_at` | timestamptz | no | default `now()` |
| `updated_at` | timestamptz | no | default `now()`; trigger-bumped on update |

**PK: `(id, parent_id)`** — thread ids are per-group, so a topic is only
unique within its group. Names are learned from what the webhook can see:
group titles from any message's `chat.title` (latest wins), topic names
from `forum_topic_created` / `forum_topic_edited` — the latter **only when
renamed** (icon-only edits carry no name and must not clobber one). A topic
first seen via media gets a placeholder row (`name` null, `ignoreDuplicates`
insert — never overwrites a learned name). Topics created before the bot
was added stay nameless until an event teaches the name; General (thread
id 1) never gets a fabricated name.

**RLS: enabled, zero policies** — same deny-by-default as `media_files`.

### Index (1)

| Index | Purpose |
|---|---|
| `chats_parent_idx` (`parent_id`) | topics under a group |

## Table `public.login_codes`

| Column | Type | Notes |
|---|---|---|
| `code` | text PK | 6 chars, uppercase, no dash |
| `chat_id` | bigint, unique | one live code per chat (a new `/login` replaces it) |
| `expires_at` | timestamptz | 2 minutes after issue; a redeemed code is deleted |

## Table `public.access_tokens`

| Column | Type | Notes |
|---|---|---|
| `token_hash` | text PK | sha256 hex — the token itself is never stored |
| `chat_id` | bigint, indexed | the chat the token can read |
| `created_at` | timestamptz | default `now()` |

Tokens never expire; `/logout` or removing the bot deletes them. **RLS: enabled,
zero policies** on both tables (migration `0004_chat_login.sql`).

## Migration notes

Sources (idempotent: `create table if not exists`, `create index if not
exists`, `create or replace function`): `0001_media_files.sql`,
`0002_chats_and_topics.sql` (additive: `message_thread_id` column + `chats`
table; reuses 0001's `set_updated_at()`), `0003_links.sql` (additive:
widened dedup key + `link` check value).

**Applying by SQL-editor paste is NOT plain-idempotent:** `create trigger`
errors on a second run and aborts the rest of the script. Paste the matching
drop line(s) first, then the migration:

- 0001: `drop trigger if exists media_files_set_updated_at on public.media_files;`
- 0002: `drop trigger if exists chats_set_updated_at on public.chats;`
- 0003: drop-first lines are inside the migration itself (the `alter table
  ... drop constraint` statements); a second paste fails on the missing
  constraint — paste once.

Verify after: `media_files` + the 5 indexes + the `message_thread_id`
column; `chats` + `chats_parent_idx`; RLS enabled with zero policies on
both tables. Full apply/deploy steps:
[`../../../docs/runbook.md`](../../../docs/runbook.md) — **0002 and 0003
must be applied before the next server deploy** (ordering is a hard step
there; the webhook's conflict target after 0003 lands is
`chat_id,message_id,file_unique_id`, so 0003 must precede any deploy of it).

## Supabase dashboard settings (decided)

| Setting | State | Why |
|---|---|---|
| Data API | **on** | supabase-js is a PostgREST client — the only channel to the DB |
| Auto-expose new tables | **on** | the secret key bypasses RLS but not table exposure; unexposed = "not found" |
| Auto-RLS on new tables | **on** | matches deny-by-default; the migration enables RLS explicitly anyway |

The `anon` key is never used; anonymous Data API requests hit the empty RLS
deny-all. `SUPABASE_SECRET_KEY` is server-only — never client, repo, chat.
