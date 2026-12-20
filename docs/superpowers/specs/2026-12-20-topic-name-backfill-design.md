# Topic names via MTProto backfill — short design

- **Date:** 2026-12-20
- **Status:** approved
- **Branch:** `feature/topic-name-backfill`

## Intent

The file table shows `Topic <id>` for topics whose name the server never
learned (the name only arrives via `forum_topic_created` / `forum_topic_edited`
webhook updates — topics that predate the bot stay nameless). Show the real
current topic name instead.

Bot API has no method to list topics, so names are backfilled over MTProto
from the desktop: `messages.getForumTopicsByID` (bot-usable, confirmed on the
TL reference).

## Decisions (owner-picked)

- **Desktop-only storage**: fetched names live in webview memory; no server
  write path.

## Design

**Fetch.** When a chat's file list loads and rows carry thread ids, collect
the distinct ids and call a new Rust command
`topic_names(server_id, chat_id, thread_ids)`:
`ensure_source` → `resolver::resolve_or_learn` the chat peer (same
learn-closure as thumbs/downloads) → raw invoke
`messages.getForumTopicsByID` → `{thread_id: title}` map. Re-fetched on every
catalog load, so renames show up. In-memory only (per server+chat) — the
re-fetch makes persistence redundant.

**Precedence.** Section header name: MTProto title → server `chats.name` →
`Topic <id>` (today's fallback). MTProto errors (non-forum chat, offline) are
swallowed — fallback names behave exactly as today.

**My calls (correctable):** fetch only for the selected chat when topic rows
exist; no server changes; no localStorage.

## Goals / Non-goals

- Goals: current topic names in the file table sections, with graceful
  fallback.
- Non-goals: writing names back to the server, topic list in the sidebar,
  persistence across restarts.

## Risk

Exact grammers binding name for the raw TL invoke is settled in the plan
(worst case a small local wrapper).

## Verification

Vitest: name-precedence merge (MTProto > server > placeholder) and section
headers using fetched names. Rust: response-mapping helper with a built
`ForumTopics` result. Owner live check in a forum chat.
