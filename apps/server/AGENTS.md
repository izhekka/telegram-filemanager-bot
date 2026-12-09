# AGENTS.md — TG Archive server

You are an agent working in `apps/server` of the Media Archiver monorepo.
This file routes you to the right guide. Read the guide for the work you
were asked to do before you start.

## General conversational rules for every agent

1. Speak in a simple language, be concise, don't overcomplicate sentences, use simple words.
2. Be as much concise as possible, save output tokens.
3. Always ask questions one-by-one with 2-3 option provided to select. Never present questions as a list.

## Working mode: ponytail (always on)

Every change request — implementation, fix, refactor, review, dependency
choice — is scoped with [`docs/ponytail.md`](../../docs/ponytail.md): the smallest
change that fully solves the task. Applies without being asked; default
level `full`, the user may request `lite`/`ultra`. It governs how much code
to write, not how work is gated — the branch/review/landing flow still
applies, and its "never cut" list wins when minimalism collides with any
of its protected items.

## About the project

**Stack**

- API server: Next.js 16 (App Router, `src/`), TypeScript — API-only, deployed to Vercel (Root Directory `apps/server`)
- Contract: zod **3** schemas in `packages/shared` (`@tgarchive/shared`, `transpilePackages`) — the only code importing `zod`; write schema changes against zod 3. The server's declared `zod ^4` dep is unused (cleanup candidate — owner's call).
- Database: Supabase Postgres via `@supabase/supabase-js` over the Data API (PostgREST); RLS deny-all + `SUPABASE_SECRET_KEY` (`sb_secret_…`) server-only
- Tests: vitest 5 (globals: true), handlers tested with zero Next runtime; Node ≥ 22
- Monorepo: pnpm workspace — `apps/desktop`, `apps/server`, `packages/shared`

**What this service does:** ingests Telegram media *metadata* via webhook
into the `media_files` catalog and serves it — Bearer-protected, searchable —
to the desktop app, plus hands it the MTProto credentials to download the
actual files straight from Telegram. Media bytes never pass through here.
Details: [`docs/architecture.md`](docs/architecture.md).

## Guides

| Read | When |
|------|------|
| [`docs/sdlc.md`](../../docs/sdlc.md) | **Before starting any work** — the workflow: branch first, superpowers flow, hard stops, squash rules. Always in force. |
| [`docs/architecture.md`](docs/architecture.md) | Before changing routes, auth, the webhook, or anything touching Telegram/Supabase — components, connections, external integrations. |
| [`docs/data.md`](docs/data.md) | Before touching the schema, the migration, or Supabase configuration — `media_files` structure, RLS stance, dashboard settings. |
| [`docs/ponytail.md`](../../docs/ponytail.md) | Scoping every change (always on) — smallest change that fully solves the task. |
| [`../../docs/runbook.md`](../../docs/runbook.md) | Deploy, env vars, webhook registration, secret rotation. |

**Iron rules** (details in the guides): never edit on `main`; hard stop for
spec approval before any build; hard stop before merge/push; merge = squash only,
after explicit approval; secrets never in the repo, chat, or logs.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
