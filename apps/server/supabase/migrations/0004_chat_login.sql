-- Chat login: short-lived login codes and per-chat access tokens.
-- Additive. Deny-by-default RLS (no policies), like the other tables.

create table if not exists public.login_codes (
  code        text         primary key,          -- 6 chars, uppercase, no dash
  chat_id     bigint       not null unique,      -- one live code per chat
  expires_at  timestamptz  not null
);

create table if not exists public.access_tokens (
  token_hash  text         primary key,          -- sha256 hex; the token itself is never stored
  chat_id     bigint       not null,
  created_at  timestamptz  not null default now()
);

create index if not exists access_tokens_chat_idx
  on public.access_tokens (chat_id);

alter table public.login_codes   enable row level security;
alter table public.access_tokens enable row level security;
