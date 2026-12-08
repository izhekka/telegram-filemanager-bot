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
