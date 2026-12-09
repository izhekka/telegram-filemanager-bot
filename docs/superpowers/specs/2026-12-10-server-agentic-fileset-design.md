# Server agentic file set — design

**Date:** 2026-12-10 · **Status:** approved (owner, 2026-12-10) · **Size:** small change (docs only)

## Intent and why

`apps/desktop` has an agentic file set (router `AGENTS.md` + `docs/{architecture,ui,sdlc,ponytail}.md`) that landed with `4536db7`. `apps/server` has none: its `AGENTS.md` holds only the Next.js auto-managed block, and there is no server-side doc telling an agent how the app is designed, what the database looks like, or what process governs changes. This adds the server's file set so any agent working in `apps/server` gets the same routing, process, and scoping discipline — with the server's own content (architecture from the server's perspective, database structure, decisions from the `[Server]` implementation session of 2026-12-08).

**Amendment (owner directive, 2026-12-10, mid-task):** add a **repo-root `AGENTS.md`** — the entry point for agents landing at the repo root — routing into both app file sets and carrying the common project info (structure, scripts, repo-wide rules).

**Amendment 2 (owner decision, 2026-12-10):** eliminate the real duplications via the **"Single-source at root"** option (owner picked it from three approaches presented): (a) `sdlc.md` + `ponytail.md` move to repo-root `docs/` as the single copies — app routers and `ui.md` link up (`../../docs/…`), the server's byte-identical copies are deleted, and the keep-copies-in-sync rule goes away; (b) desktop `architecture.md`'s "Server" section and "Supabase table" section become short pointers into `apps/server/docs/` (desktop keeps only what it consumes: the two endpoints its Rust client calls and the lookup-key/album-grouping facts). The 3-line conversational rules and a 2-line ponytail pointer stay in every router on purpose — each router is an entry point for sessions starting inside that app. Applied on this branch by explicit owner directive (normally a separate branch; the owner overrode the sequencing).

## Goals / non-goals / anti-goals

**Goals**

- 5 files in `apps/server`: `AGENTS.md` (router) + `docs/{architecture,data,ponytail,sdlc}.md`.
- 1 file at repo root: `AGENTS.md` — conversational rules, ponytail mode, system overview + monorepo structure, scripts, guides router (→ both app `AGENTS.md`s, runbook, superpowers conventions), repo-wide iron rules.
- `architecture.md`: components & connections, external integrations, deploy target, ops scripts, decisions from the `[Server]` session.
- `data.md`: `media_files` schema, constraints, indexes, RLS stance, migration notes, Supabase dashboard settings decisions.
- `ponytail.md`: copied from desktop verbatim.
- `sdlc.md`: mirrored from desktop (already matches the owner's stated workflow: superpowers, branch-always, brainstorming → spec → **hard stop** → plan → TDD → **hard stop** at finish, squash only after explicit approval).
- `AGENTS.md`: owner's 3 conversational rules verbatim, ponytail-always-on, stack summary, guides router table — **plus the Next.js auto-managed block kept intact**.

**Non-goals**

- No code changes, no dependency changes, no README rewrite (the `[Server]` session decision stands: deploy steps live in repo-root `docs/runbook.md`; `apps/server/README.md` stays create-next-app boilerplate).
- No new facts invented: content is drawn from the code, the migration SQL, the plans/spec, `docs/runbook.md`, and the `[Server]` session decisions below.

**Anti-goals**

- Session history or narration in these docs (desktop `ui.md` precedent: usage footprint, not a diary).
- Duplicating the runbook's step-by-step deploy instructions — `architecture.md`/`data.md` point at `docs/runbook.md`.

## Constraints

- `apps/server/AGENTS.md` is partly machine-written (`BEGIN:nextjs-agent-rules` / `nextjs-agent-upgrade`, re-added by `next dev`). Keep both blocks verbatim and outside; committing them with our work keeps the tree clean.
- Document the stack as it **is**, not as the rev-2 plan pinned it: Next.js 16.5 (App Router, `src/`), zod 4, vitest 5, React 19.3, Node ≥ 22 (Ruling 6), pnpm workspace.
- The docs live under `apps/server/docs/`; relative links must resolve from there (repo-root runbook = `../../../docs/runbook.md`).
- Desktop `ponytail.md` copies verbatim (owner: "get the same from desktop"); its relative links (`../AGENTS.md`, `sdlc.md`) resolve identically in the server tree.

## Approaches considered

1. **One file: extend `AGENTS.md` with everything** — rejected: desktop precedent is a router + focused guides; one file would bloat past usefulness and break the desktop-parity structure.
2. **Server-wide file set at repo root** — rejected: this file set routes agents working *in* `apps/server`; the desktop set lives in `apps/desktop`. Mirroring per-app keeps each self-contained.
3. **Mirror the desktop set, server-specific content** (chosen) — same shape (`AGENTS.md` router + `docs/`), same process docs verbatim/near-verbatim, server owns its architecture/data content. Owner approved.

## Decisions made

**Owner's (from the request + `[Server]` session, encoded in the docs):**

- Supabase: **Data API ON** (supabase-js is a PostgREST client — the only DB channel; no direct Postgres connection), **auto-expose new tables ON** (the secret key bypasses RLS but not table exposure), **auto-RLS ON**; RLS stays deny-by-default with zero policies; `SUPABASE_SECRET_KEY` holds a new-style `sb_secret_…` key (legacy `service_role` JWT retires 2027-02-18); `SUPABASE_URL` is the bare project URL (supabase-js appends `/rest/v1/`).
- `TEAM_CHAT_IDS` is the **permanent fail-closed ingest gate**, not test scaffolding: every ingested group must be in the env var; adding one = Vercel env edit + redeploy; a DB-table allowlist was considered and rejected (not in the approved spec).
- Bot setup: Group Privacy **OFF** (required), everything else minimal/off; toggling privacy on an existing group requires remove + re-add the bot.
- API contract is **additive-only** (fields may be added, never removed/renamed/repurposed).
- Route handlers use plain `Response.json`/`new Response` — never `next/server` imports (zero-Next-runtime unit tests); webhook never fails after the secret check; error envelope `{error:{code,message}}` with `unauthorized`/`invalid_query`/`config_missing`/`internal`.

**Agent's calls (flagged):**

- Root `AGENTS.md` stays a thin router: it does NOT duplicate the app guides — common facts only (system shape, structure tree, scripts, cross-cutting rules), with everything app-specific delegated to the app routers. The duplicated process docs (`docs/sdlc.md`, `docs/ponytail.md` in both apps) must be kept in sync — the root file states that rule.
- Stack line reflects reality (Next 16.5 / zod 4 / vitest 5 / Node ≥ 22), not the plan's older pins.
- `sdlc.md` mirrors desktop's verbatim rather than re-wording: the owner's listed workflow matches it exactly.
- Migration notes include the re-run guard (`drop trigger if exists media_files_set_updated_at …` prepended — Ruling 9) and Ruling 8's `create index if not exists` / `updated_at` trigger, since `data.md` is where an agent touching the schema needs them.

## What's left to the builder

- Exact prose per file (sources: `apps/server/src/**`, `supabase/migrations/0001_media_files.sql`, `docs/superpowers/plans/2026-12-08-server-bot.md`, `…-supabase-new-api-keys.md`, `docs/runbook.md`, desktop file set).
- Verification: docs-only steps verify by stated checks (links resolve, `ponytail.md` byte-identical to desktop, decision-coverage checklist), not unit tests — per sdlc §5's config-like-steps rule.

**Amendment 3 (owner directive, 2026-12-10):** the landing rule is revised — **merging is always a squash merge**; the "keep per-task commits" merge option no longer exists. The squash still requires the owner's explicit, current approval at the finish gate (the owner's finishing choice IS that approval). Encoded in `docs/sdlc.md` §7-8 and the three routers' iron-rule lines.
