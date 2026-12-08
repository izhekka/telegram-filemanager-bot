This is the server app of the Telegram Media Archiver monorepo — a [Next.js](https://nextjs.org) [App Router](https://nextjs.org/docs/app) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app). It deploys to Vercel.

## Getting Started

Run the development server (from the repo root or this folder — pnpm manages the workspace):

```bash
pnpm install   # once, from the repo root
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Desktop app — build and run locally

The desktop app lives in [`apps/desktop`](../desktop): Tauri 2 + React, with the MTProto engine in Rust. Prerequisites:

- [pnpm](https://pnpm.io) (the workspace manager)
- [Rust](https://rustup.rs) stable (`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`)
- Node.js (any recent LTS — pnpm requires it)

Install, then run in dev mode (hot-reloading webview + `tauri dev` window):

```bash
# from the repo root
pnpm install
pnpm --filter desktop tauri dev
```

First run: the app opens on a Settings screen. Enter your deployed server's base URL and the `DESKTOP_API_KEY` (shared via the team password manager), press **Test connection**, then **Save** — the engine then connects to Telegram silently and the catalog appears.

Useful commands, all from the repo root:

```bash
pnpm --filter desktop test              # webview unit tests (vitest)
pnpm --filter desktop exec vite build   # webview build only
cd apps/desktop/src-tauri && cargo test # Rust engine tests (no Telegram needed)
pnpm --filter desktop tauri build       # release build → bundle/
```

Release artifacts land in `apps/desktop/src-tauri/target/release/bundle/` (`.app` on macOS; `.dmg` may require running the build interactively once so Finder grants the AppleScript prompt). First-launch caveats are in [`docs/runbook.md`](../../docs/runbook.md).

Note: catalog listing and downloads need a deployed server and Telegram credentials — the desktop engine fetches MTProto credentials from `GET /api/config` at launch, so there is nothing to configure in the binary (spec §5.3).


## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
