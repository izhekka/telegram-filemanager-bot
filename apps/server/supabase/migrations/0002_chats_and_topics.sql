-- Forum topics: which topic a media message came from, and the group/topic
-- structure record. Additive to 0001_media_files.sql (idempotent; reuses its
-- set_updated_at() function).

alter table public.media_files
  add column if not exists message_thread_id bigint;  -- null for non-forum chats

-- Structure record: group rows (id = Bot-API chat id, parent_id = 0) and
-- topic rows (id = message_thread_id, parent_id = the group's chat id).
-- Thread ids are per-group, hence the composite key. Rows are never deleted.
create table if not exists public.chats (
  id          bigint       not null,
  parent_id   bigint       not null,   -- 0 = root (a group)
  name        text,                    -- title / topic name; null until learned
  created_at  timestamptz  not null default now(),
  updated_at  timestamptz  not null default now(),

  primary key (id, parent_id)
);

-- Deny-by-default: no policies created for any role.
alter table public.chats enable row level security;

-- Topic listing under a group
create index if not exists chats_parent_idx
  on public.chats (parent_id);

-- Keep updated_at authoritative: bump on every update (name changes).
create trigger chats_set_updated_at
  before update on public.chats
  for each row execute function set_updated_at();
