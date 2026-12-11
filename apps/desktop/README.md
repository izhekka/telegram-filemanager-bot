# TG Archive — Desktop

Telegram Media Archiver desktop app: Tauri 2 + React, with the MTProto engine in Rust. The webview is pure presentation; all network I/O, secrets, and the grammers MTProto engine live in the Rust core.

## Prerequisites

- [pnpm](https://pnpm.io) (the workspace manager)
- [Rust](https://rustup.rs) stable (`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`)
- Node.js (any recent LTS — pnpm requires it)

## Run locally (dev mode)

```bash
# from the repo root
pnpm install
pnpm --filter desktop tauri dev
```

First run: the app opens on the **Connect chat** screen. A group admin sends `/login` in the Telegram group; the bot posts a code (`XXX-XXX`, valid 2 minutes). Enter your deployed server's base URL and the code, then press **Connect** — the app stores a per-chat access token, the engine connects to Telegram silently and the catalog appears.

## Useful commands (from the repo root)

```bash
pnpm --filter desktop test              # webview unit tests (vitest)
pnpm --filter desktop exec vite build   # webview build only
cd apps/desktop/src-tauri && cargo test # Rust engine tests (no Telegram needed)
pnpm --filter desktop tauri build       # release build → bundle/
```

Release artifacts land in `apps/desktop/src-tauri/target/release/bundle/` (`.app` on macOS; `.dmg` may require running the build interactively once so Finder grants the AppleScript prompt). First-launch caveats (Gatekeeper, SmartScreen, secret rotation) are in [`docs/runbook.md`](../../docs/runbook.md).

Note: catalog listing and downloads need a deployed server and Telegram credentials — the desktop engine fetches MTProto credentials from `GET /api/config` at launch, so there is nothing to configure in the binary (spec §5.3).

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
