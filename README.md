# TG Archive

A self-hosted media archive for Telegram teams. A bot ingests media from your
group chats into a searchable catalog; a desktop app browses it and downloads
the actual files straight from Telegram.

The server stores **metadata only** — media bytes never leave Telegram unless
a team member downloads them over MTProto.

## How it works

```
Telegram Bot API ──webhook──▶ apps/server (Next.js API) ──▶ Supabase Postgres
                                  │  GET /api/files          (media_files catalog)
                                  │  GET /api/config
                                  ▼
            apps/desktop (Tauri 2) ── MTProto ──▶ Telegram (media download)
```

- **apps/server** — Next.js 16 App Router, API-only. Receives the bot webhook
  and keeps a metadata catalog in Supabase Postgres. Deployed to Vercel.
- **apps/desktop** — Tauri 2 desktop app (React 19 + TypeScript). Browses the
  catalog and downloads media from Telegram via MTProto (grammers).
- **packages/shared** — zod wire contract shared by server and desktop.

## Development

```sh
pnpm install
pnpm build
pnpm test
```

| Command | Does |
|---|---|
| `pnpm --filter server dev` | server locally |
| `pnpm --filter desktop dev` | desktop frontend locally |
| `pnpm --filter desktop tauri dev` | full desktop shell |
| `pnpm set-webhook [--dry-run]` | register the Telegram webhook |

Secrets live only in env vars — never in the repo. See
[docs/runbook.md](docs/runbook.md) for deploy, env vars, webhook
registration, and secret rotation. [AGENTS.md](AGENTS.md) documents the repo
layout and contribution workflow.

## License

[MIT](LICENSE)
