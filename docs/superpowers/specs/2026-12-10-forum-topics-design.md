# Forum group topics — catalog structure record

- **Date:** 2026-12-10
- **Status:** awaiting builder check, then owner approval
- **Branch:** `feature/forum-topics`

## Intent & Why

Team media lives in Telegram forum groups (topics enabled). Today the catalog
throws the topic away: media rows keep only the group's chat id, and there is
no record of group/topic names anywhere. We want to keep, server-side:

1. **Which topic a file came from** — a `message_thread_id` on each `media_files` row.
2. **A structure record** — a table mapping group/topic ids to names and to
   their parent (owner's shape: id + name + `parent_id` hierarchy).

The desktop doesn't browse by chat/topic yet; consuming this record (sidebar
tree, topic column, per-topic filtering) is a follow-up task.

## Bot API facts that shape the design

- A forum group's messages **all arrive with the group's own chat id** — every
  topic, always. The topic is a separate field on the message:
  `message_thread_id` (1 = "General"). We currently drop it.
- Consequence for the ingest gate: **`TEAM_CHAT_IDS` holding the group id
  already passes media from all its topics, including topics added later.**
  No filter change is needed — the gate stays keyed by the group chat id
  (fail-closed behavior unchanged).
- Topic **names** are only learnable from service messages the bot can see
  (Group Privacy is off): `forum_topic_created` (has `name`) and
  `forum_topic_edited` (has `name` *only if it changed* — icon-only edits
  don't carry it). Both are plain `message` updates with no media; the webhook
  currently drops them.
- Topics created **before the bot was added** never announce themselves. Their
  rows exist (placeholder, name unknown) but stay nameless until a
  create/rename event is seen. MTProto backfill of old names is a possible
  follow-up, not in scope.
- `message_thread_id` is **per-group** (it's the topic's header message id),
  not globally unique — the key must include the group.
- `chat.title` is present on every group message → group names come for free
  from ordinary media traffic; latest wins.

## Goals

- Every ingested media row records its topic (`message_thread_id`, null for
  non-forum chats).
- `chats` table: one row per group (id = chat id, `parent_id` = 0) and one per
  known topic (id = thread id, `parent_id` = group chat id).
- Topic rows are created on first sight (media or service message) so the
  structure is complete; names fill in when learned; renames propagate
  (`forum_topic_edited`); nothing ever gets deleted (it's an archive record).
- `GET /api/chats` serves the whole structure, Bearer-protected like
  `/api/files`.
- Wire contract changes are **additive-only** (old desktop binaries keep
  working: unknown fields strip on read).

## Non-Goals

- Desktop UI for browsing/filtering by group/topic (follow-up task).
- Per-topic filtering on `/api/files` (add when the desktop consumes it).
- Pagination on `/api/chats` (the table stays tiny for a team).
- MTProto backfill of pre-bot topic names.
- Topic icons, closed/reopened/deleted state. (Bot API sends no
  topic-deleted event anyway; deleted topics keep their historical row.)
- Per-topic allowlist entries in `TEAM_CHAT_IDS` (e.g. `chat:topic`) — the
  gate stays per-group and that already covers all topics.

## Anti-Goals (failure even if technically working)

- Media bytes through the server (unchanged).
- The topic gate becoming per-topic — it must keep passing *all* topics of an
  allowlisted group, including topics added after deploy.
- Renaming the `chats` gate/behavior: no change to `parseTeamChatIds` or its
  fail-closed semantics.

## Constraints

- Supabase via Data API only (`supabase-js`); RLS enabled, zero policies;
  dashboard auto-expose ON (new table must be exposed to be reachable).
- Upserts via PostgREST `onConflict`; placeholder inserts must not clobber
  learned names → `ignoreDuplicates: true` for placeholders, full-row upsert
  for learn events (title seen, topic created, rename).
- The webhook never fails on DB errors (log + 200 OK) — applies to both writes.
- `MediaFileInsertSchema` is `.strict()` — extractor must emit the new field
  everywhere; read schemas strip unknowns (old desktop unaffected).
- **Rollout order (hard, owner-confirmed): apply migration 0002 in Supabase
  *before* the next server deploy.** The migration is purely additive, so old
  code on the new schema is fine (read schemas strip the extra column). The
  reverse is not: new code against the unmigrated DB silently loses ingest
  (upsert errors are logged, webhook still 200, Telegram never retries) and
  500s `/api/files` (read schema requires the new key to be present). The
  runbook update states the order as a hard pre-deploy step. The
  `z.number().nullish()` read-schema fallback was considered and not taken.

## Approaches Considered

| | Approach | Trades off | Verdict |
|---|---|---|---|
| A | **One `chats` table, composite PK `(id, parent_id)`** — group rows `(chat_id, 0)`, topic rows `(thread_id, chat_id)` | matches the owner's id+name+parent_id shape; one object for API and desktop tree; honest about per-group thread ids. Costs: 0-sentinel roots, no FK (composite half-key can't reference) | **Chosen** |
| B | Two tables `chats` + `topics(chat_id, thread_id)` | normalized, but two objects everywhere, no generic hierarchy — loses the owner's single-table shape | Rejected |
| C | Denormalize: `topic_name` column on `media_files`, no structure table | no rename propagation, no record of topics without media, contradicts "keep structure record" | Rejected |
| D | Synthetic global topic ids (arithmetic from chat_id + thread_id) for a single-column PK | int64 overflow risk (channel ids ~1e10 × 2^31 > int64 max); invented ids the desktop and future MTProto backfill must translate | Rejected |

## The Design

### 1. Migration `0002_chats_and_topics.sql` (idempotent)

```sql
alter table public.media_files add column if not exists message_thread_id bigint;

create table if not exists public.chats (
  id          bigint       not null,   -- group: Bot-API chat id; topic: message_thread_id (per group)
  parent_id   bigint       not null,   -- group: 0 (root); topic: the group's Bot-API chat id
  name        text,                    -- title / topic name; null until learned
  created_at  timestamptz  not null default now(),
  updated_at  timestamptz  not null default now(),
  primary key (id, parent_id)
);
alter table public.chats enable row level security;

create index if not exists chats_parent_idx on public.chats (parent_id);

create trigger chats_set_updated_at before update on public.chats
  for each row execute function set_updated_at();
```

`kind` is derivable (`parent_id = 0` → group) — not stored. `name` is nullable:
placeholder topic rows carry null until a create/rename event teaches the
name; the desktop falls back to "Topic \<id\>".

Per-topic listing index on `media_files (chat_id, message_thread_id,
message_date desc)` is deferred with the desktop browsing task — no query uses
it today.

SQL-editor re-run preamble gains a line: `drop trigger if exists
chats_set_updated_at on public.chats;` (alongside the existing media_files one).

### 2. Wire contract (`packages/shared`, additive-only)

- `MediaFileRowSchema` (+ `Insert`): add `message_thread_id: z.number().nullable()`.
- New: `ChatRowSchema` `{ id, parent_id, name: string|null }` and
  `ChatsResponseSchema` `{ data: ChatRow[] }`.

### 3. Webhook (`extractChatStructure` + wiring)

`extractMediaFile` additionally emits `message_thread_id ?? null`.

New `extractChatStructure(update)` returns upsert intents; the route processes
them under the **same** `parseTeamChatIds` gate as media (one source of truth):

- message from a gated-in chat with `chat.title` → full-row upsert of the
  group row (title changes propagate, latest wins);
- `forum_topic_created` → full-row upsert of the topic row (`msg.message_thread_id`
  + `name`);
- `forum_topic_edited` **only when it carries `name`** → full-row upsert
  (icon-only edits have no name; must not clobber with null);
- media/any message with `message_thread_id` whose topic row we haven't
  recorded → **placeholder insert, `ignoreDuplicates: true`** (never clobbers a
  learned name).

DB errors: log + 200 OK, same as the media path.

### 4. API

`GET /api/chats` — Bearer (`DESKTOP_API_KEY`), returns `ChatsResponse`,
ordered by `(parent_id, id)`. Flat list; the desktop builds the tree from
`parent_id`. `GET /api/files` is unchanged.

## Decisions

**Owner's:** separate structure table with id → name and `parent_id`
hierarchy; the group-id gate must keep passing all topics of a chat;
migration 0002 applied before the next deploy (ordering guaranteed).

**Agent's calls (flagged for review):**

- Scope is **server-only** (record + API); desktop browsing is a follow-up.
- Composite PK with 0-sentinel roots; `name` nullable; no `kind` column.
- Placeholder topic rows via `ignoreDuplicates`; learn events via full upsert.
- Group names learned opportunistically from `chat.title` on ordinary messages.
- Pre-bot topics stay nameless until an event (MTProto backfill = follow-up).
- General topic (thread id 1) never gets a `forum_topic_created` event, so its
  row stays nameless until someone renames it. No fabricated names stored; the
  follow-up desktop UI renders "General" for thread id 1 (display-layer
  fallback, matching Telegram's own convention).

## Left to the builder

- Exact test placement/fixtures (extractor, webhook, files route returns the
  new field, `/api/chats` auth + shape, shared strict-insert).
- `supabase-js` upsert call shapes (`onConflict: "id,parent_id"`).
- Doc updates: `data.md` (chats table, new column), `architecture.md` (webhook
  structure maintenance, `/api/chats`), `runbook.md` (apply 0002 — with the
  apply-before-deploy order as a hard step).
- Applying migration 0002 in Supabase is the owner's deploy step (runbook).
