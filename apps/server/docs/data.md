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
| `media_type` | text | no | check-constrained to the 8 shared types |
| `file_unique_id` | text | no | Telegram's stable file identity |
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

**Dedup key: `unique (chat_id, message_id)`.** Every webhook insert is an
upsert with `onConflict: "chat_id,message_id"` — Telegram re-deliveries and
caption edits update the existing row instead of duplicating or failing.

**Check constraint** `media_files_media_type_check` pins `media_type` to the
same 8 values as `MEDIA_TYPES` in `packages/shared`: `photo`, `document`,
`video`, `audio`, `voice`, `video_note`, `animation`, `sticker`.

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

## Migration notes

Source: `supabase/migrations/0001_media_files.sql` (idempotent: `create table
if not exists`, `create index if not exists`, `create or replace function`).

**Applying by SQL-editor paste is NOT plain-idempotent:** `create trigger`
errors on a second run and aborts the rest of the script. Paste this line
first, then the migration:

```sql
drop trigger if exists media_files_set_updated_at on public.media_files;
```

Verify after: table + the 5 indexes exist; RLS enabled with zero policies.
Full apply/deploy steps: [`../../../docs/runbook.md`](../../../docs/runbook.md).

## Supabase dashboard settings (decided)

| Setting | State | Why |
|---|---|---|
| Data API | **on** | supabase-js is a PostgREST client — the only channel to the DB |
| Auto-expose new tables | **on** | the secret key bypasses RLS but not table exposure; unexposed = "not found" |
| Auto-RLS on new tables | **on** | matches deny-by-default; the migration enables RLS explicitly anyway |

The `anon` key is never used; anonymous Data API requests hit the empty RLS
deny-all. `SUPABASE_SECRET_KEY` is server-only — never client, repo, chat.
