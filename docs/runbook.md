# Desktop App Runbook — Telegram Media Archiver

Distribution, first launch, and secret rotation for the Tauri desktop app
(`apps/desktop`). Secrets never live in the repo, chat, or build artifacts
(spec §5.3).

## (a) Distribution

- Build per platform: `pnpm --filter desktop tauri build`
  - macOS bundle: `apps/desktop/src-tauri/target/release/bundle/` (`.app` / `.dmg`)
  - Windows: build on a Windows machine with the same command (`.exe`/`.msi`).
- Share the `.dmg` / `.exe` **and** the `DESKTOP_API_KEY` **via the team
  password manager only** — never chat, never email, never the repo. The API
  key is a full credential: it unlocks `/api/files` and `/api/config` (which
  serves the Telegram bot credentials per launch).
- The app binary contains no secrets. Telegram credentials are fetched at
  runtime from `GET /api/config` and never persisted (only the grammers
  session file, which behaves as the bot credential).

## (b) macOS first launch

The app is unsigned in v1 (spec: ad hoc / unsigned within the team). Gatekeeper
blocks unidentified developers once:

1. Double-click the app → "can't be opened because Apple cannot check it..."
2. Right-click the app icon → **Open** → confirm **Open**. One-time per app
   version.

## (c) Windows first launch

Build on a Windows machine: `pnpm --filter desktop tauri build`. SmartScreen
warns on unsigned binaries once:

1. On launch, SmartScreen shows "Windows protected your PC".
2. **More info** → **Run anyway**. One-time.

## (d) Member offboarding

A departing member's copy can act as the bot (read group media) until rotation.
Revoke in Vercel env settings:

1. Rotate `DESKTOP_API_KEY` (new random ≥32-byte value) → old installs fail
   closed at `/api/files` and `/api/config`.
2. Rotate `TELEGRAM_BOT_TOKEN` via BotFather (`/revoke`) → kills **all** MTProto
   authorizations of the bot, including the old session file. Deploy the new
   token in Vercel env vars; every legitimate install silently re-auths on next
   launch (spec §4.3).
3. (Paranoid) rotate the Supabase service-role key if the departed device also
   had repo/server access.

## (e) Lost laptop

Same as (d): rotate `DESKTOP_API_KEY` + `TELEGRAM_BOT_TOKEN` in Vercel. The
stale grammers session dies with the rotated token; the local
`settings.json`/`state.sqlite` on the lost laptop contain nothing usable after
rotation (the bearer key no longer passes). File bytes on that machine were
only the files that member had already downloaded.
