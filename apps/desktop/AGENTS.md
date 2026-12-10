# AGENTS.md — TG Archive desktop app

You are an agent working in `apps/desktop` of the Media Archiver monorepo.
This file routes you to the right guide. Read the guide for the work you
were asked to do before you start.

## General conversational rules for every agent

1. Speak in a simple language, be concise, don't overcomplicate sentences, use simple words.
2. Be as much concise as possible, save output tokens.
3. Always ask questions one-by-one with 2-3 option provided to select. Never present questions as a list.
4. If a question gets no answer, hard stop — never decide by default. Re-ask or wait; only the owner's answer resolves it.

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

- Desktop app: Tauri 2 (Rust backend) + React 19 + TypeScript, built with Vite
- UI: Tailwind CSS v4 + shadcn/ui (`base-nova` style on `@base-ui/react`, lucide icons), dark-only token theme
- Tests: vitest + React Testing Library; typecheck via `tsc --noEmit`
- Backend: `apps/server` (Next.js API) over Supabase Postgres; Telegram ingestion via webhook; the desktop downloads media directly from Telegram over MTProto (grammers)
- Monorepo: pnpm workspace — `apps/desktop`, `apps/server`, `packages/shared` (zod schemas)

**What this app does:** a team archive of Telegram media. Browse the
catalog (from the server API) and download the actual files straight from
Telegram via MTProto with a serial, resumable download queue.
Details: [`docs/architecture.md`](docs/architecture.md).

## Guides

| Read | When |
|------|------|
| [`docs/sdlc.md`](../../docs/sdlc.md) | **Before starting any work** — the workflow: branch first, superpowers flow, hard stops, squash rules. Always in force. |
| [`docs/architecture.md`](docs/architecture.md) | Before changing data flow, Tauri IPC, the download queue, or anything touching the server/Telegram/Supabase — components, connections, external integrations. |
| [`docs/ui.md`](docs/ui.md) | Before any UI work — shadcn/ui usage rules: tokens-only theming, owned `ui/` components, established patterns, verification bar. |
| [`docs/ponytail.md`](../../docs/ponytail.md) | Scoping every change (always on) — smallest change that fully solves the task. |
| [`.agents/skills/shadcn/`](.agents/skills/shadcn/SKILL.md) | When working with shadcn/ui components or the shadcn CLI — project-aware skill (loads automatically in capable agents; includes CLI reference, theming, MCP). |
| [`.agents/skills/migrate-radix-to-base/`](.agents/skills/migrate-radix-to-base/) | When migrating a component from Radix to Base UI. |

**Iron rules** (details in the guides): never edit on `main`; hard stop for
spec approval before any build; hard stop before merge/push; merge = squash only,
after explicit approval; all raw colors live only in `src/index.css`; never
touch the `-webkit-user-select` block at the bottom of `index.css`; Base UI
only — no Radix imports or dependencies (the drift-guard test enforces it).
