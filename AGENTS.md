# AGENTS.md — Media Archiver (monorepo root)

You are an agent working in the Media Archiver monorepo: a team archive of
Telegram media. Pick the app you were asked to work in and read its router
first — app-specific guides live there, not here.

## General conversational rules for every agent

1. Speak in a simple language, be concise, don't overcomplicate sentences, use simple words.
2. Be as much concise as possible, save output tokens.
3. Always ask questions one-by-one with 2-3 option provided to select. Never present questions as a list.
4. If a question gets no answer, hard stop — never decide by default. Re-ask or wait; only the owner's answer resolves it.

## Working mode: ponytail (always on)

Every change request — implementation, fix, refactor, review, dependency
choice — is scoped with the repo-wide [`docs/ponytail.md`](docs/ponytail.md):
the smallest change that fully solves the task. Applies without being asked; default
level `full`, the user may request `lite`/`ultra`. It governs how much code
to write, not how work is gated — the branch/review/landing flow still
applies, and its "never cut" list wins when minimalism collides with any
of its protected items.

## About the project

A Telegram media archive for a team:

```
Telegram Bot API ──webhook──▶ apps/server (Next.js API) ──▶ Supabase Postgres
                                  │  GET /api/files          (media_files catalog)
                                  │  GET /api/config
                                  ▼
            apps/desktop (Tauri 2) ── MTProto ──▶ Telegram (media download)
```

The server stores **metadata only**; the desktop browses the catalog and
downloads the actual files straight from Telegram over MTProto (grammers).
The wire contract is zod schemas in `packages/shared` — **additive-only**:
fields may be added, never removed, renamed, or repurposed.

**Structure**

```
apps/desktop    # Tauri 2 (Rust) + React 19 + TypeScript + Vite; Tailwind v4 +
                #   Base UI (base-nova style); agent guides in AGENTS.md + docs/
apps/server     # Next.js 16 App Router, API-only, deployed to Vercel (Root
                #   Directory = apps/server); Node ≥ 22; AGENTS.md + docs/
packages/shared # @tgarchive/shared — zod 3 wire contract (server + desktop TS)
docs/runbook.md # deploy, env vars, webhook registration, secret rotation
docs/sdlc.md + docs/ponytail.md  # process: workflow + working mode (single copies)
docs/superpowers/{specs,plans}/  # design docs + implementation plans
scripts/        # ops CLIs (set-webhook.ts, new-api-key.ts)
```

## Scripts

| Command | Does |
|---|---|
| `pnpm build` / `pnpm test` | all workspace packages, recursively |
| `pnpm --filter server dev` / `build` / `test` | server only |
| `pnpm --filter desktop dev` / `build` / `test` | desktop frontend only |
| `pnpm --filter desktop tauri <cmd>` | Rust shell (e.g. `tauri dev`, `tauri build`) |
| `pnpm set-webhook [--dry-run]` | register the Telegram webhook (`--dry-run` prints the payload, `secret_token` redacted, sends nothing) |
| `pnpm new-api-key` | prints a fresh `DESKTOP_API_KEY` value |

Secrets live only in env vars (Vercel for the server, root `.env` for the
scripts) — never in the repo, chat, or logs.

## Guides

| Read | When |
|------|------|
| [`apps/desktop/AGENTS.md`](apps/desktop/AGENTS.md) | **Any desktop work** — UI, Rust backend, download queue. |
| [`apps/server/AGENTS.md`](apps/server/AGENTS.md) | **Any server work** — routes, auth, webhook, database. |
| [`docs/runbook.md`](docs/runbook.md) | Deploy, the 8 server env vars, webhook registration, secret rotation, first-launch guides. |
| `docs/superpowers/specs/` / `docs/superpowers/plans/` | Where design docs and implementation plans live — one per task, committed on the task's branch. |

## Repo-wide rules

- **Never edit on `main`.** Branch per task off `main` (`feature/<topic>`,
  `fix/<topic>`); docs and config changes included.
- **Two hard stops** (full flow in [`docs/sdlc.md`](docs/sdlc.md)): the owner
  approves the spec before anything gets built, and approves the finish
  (merge / push / keep branch) — never merge, push, or publish on your own.
- **Merging = squash, only after explicit approval** — the branch keeps its
  per-task commits; `main` gets one commit per landing. There is no
  per-task-commit merge. A past approval does not carry over.
- Conventional commits, one commit per plan task.
- Secrets never in the repo, chat, or logs.
- The process docs are single-sourced at the root — [`docs/sdlc.md`](docs/sdlc.md)
  and [`docs/ponytail.md`](docs/ponytail.md) are the only copies; the app
  routers link to them.
