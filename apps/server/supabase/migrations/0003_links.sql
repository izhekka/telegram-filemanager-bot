-- 0003: link support (spec 2026-12-11-links-and-settings).
-- Widen the dedup key so sibling link rows of one message coexist
-- (media rows were already unique on the narrower pair), and admit
-- media_type = 'link' (URL rows: file_name = the URL, file_unique_id =
-- 'lnk-' + sha256(url)).

alter table public.media_files
  drop constraint media_files_chat_id_message_id_key;
alter table public.media_files
  add constraint media_files_chat_id_message_id_file_unique_id_key
  unique (chat_id, message_id, file_unique_id);

alter table public.media_files drop constraint media_files_media_type_check;
alter table public.media_files
  add constraint media_files_media_type_check
  check (media_type in
    ('photo', 'document', 'video', 'audio', 'voice',
     'video_note', 'animation', 'sticker', 'link'));
