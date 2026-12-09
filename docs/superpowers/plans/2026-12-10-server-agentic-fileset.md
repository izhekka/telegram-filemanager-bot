# Server Agentic File Set Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the agentic file set to `apps/server` — router `AGENTS.md` + `docs/{architecture,data,ponytail,sdlc}.md` — mirroring the desktop set with server-specific architecture/data content and the `[Server]` session decisions.

**Architecture:** Docs-only change on branch `feature/server-agentic-fileset`. Process docs copy/mirror the desktop's; architecture/data docs are written from the server source of truth (route handlers, lib modules, `0001_media_files.sql`, `docs/runbook.md`, the `[Server]` session decisions listed in the spec). No code or dependency changes.

**Tech Stack:** Markdown only.

**Spec:** `docs/superpowers/specs/2026-12-10-server-agentic-fileset-design.md` — the plan argues from the spec; read both.

## Global Constraints

- Branch: `feature/server-agentic-fileset` (already created off `main`); one conventional `docs:` commit per task.
- `apps/server/AGENTS.md`: the two Next.js auto-managed blocks (`BEGIN:nextjs-agent-rules` … `END:nextjs-agent-rules`, `BEGIN:nextjs-agent-upgrade` … `END:nextjs-agent-upgrade`) are preserved **byte-identical**; router content goes above them.
- Stack facts are the ones on disk, not the old plan pins: Next.js 16.5 (App Router, `src/`), React 19.3, zod 4, vitest 5 (globals: true), `@supabase/supabase-js` 2.120, Node ≥ 22, pnpm 12 workspace, package name `server`, shared contract `@tgarchive/shared`.
- Relative links from `apps/server/docs/*.md`: siblings by bare name / `../AGENTS.md`; repo-root runbook is `../../../docs/runbook.md`. No dead links anywhere in the set.
- Never insert secret values into docs; env vars by name only.
- Docs-only steps verify by their stated checks (no unit tests — sdlc §5 config-like-steps rule).

## Review Focus

1. **Dead relative links** after the set lands — every link must resolve from its own file's directory (checked in Task 5 with a link sweep).
2. **Next.js auto-block drift** — a careless `Write` of `AGENTS.md` could drop the auto-managed blocks; Task 4 pins them with a before/after `git diff` on the block lines only.
3. **Decision coverage** — the spec's Decisions list (Data API ON + why, bare `SUPABASE_URL`, `sb_secret_` key, `TEAM_CHAT_IDS` permanent fail-closed gate, Group Privacy OFF, additive-only contract, plain-`Response` route convention, Node ≥ 22) must be findable in the set; Task 5 pins with a grep checklist.
4. **Ponytail fidelity** — owner said verbatim; Task 1 pins with `diff` against the desktop file.

---

### Task 1: Process docs — `docs/ponytail.md` + `docs/sdlc.md`

**Files:**
- Create: `apps/server/docs/ponytail.md`, `apps/server/docs/sdlc.md`

**Interfaces:**
- Produces: the two process guides referenced by `AGENTS.md` (Tasks 4's router table) and by each other's "Relationship to workflow" links.

- [ ] **Step 1: Copy `apps/desktop/docs/ponytail.md` → `apps/server/docs/ponytail.md` verbatim** (`cp`). Its relative links (`../AGENTS.md`, `sdlc.md`) resolve identically in the server tree.

- [ ] **Step 2: Copy `apps/desktop/docs/sdlc.md` → `apps/server/docs/sdlc.md` verbatim** (`cp`). It already matches the owner's stated workflow (branch-always, brainstorming, spec, hard stop before plan, plan, TDD, hard stop at finish, squash only after explicit approval, superpowers skills named) — no edits.

- [ ] **Step 3: Verify ponytail is byte-identical**

Run: `diff apps/desktop/docs/ponytail.md apps/server/docs/ponytail.md`
Expected: no output.

- [ ] **Step 4: Commit**

```bash
git add apps/server/docs/ponytail.md apps/server/docs/sdlc.md
git commit -m "docs(server): ponytail + sdlc process guides (mirrored from desktop)"
```

---

### Task 2: `docs/data.md` — database structure and notes

**Files:**
- Create: `apps/server/docs/data.md`

**Interfaces:**
- Produces: the database guide referenced by `AGENTS.md`'s router table; links out to `../../../docs/runbook.md` for apply steps.

**Required coverage (sections, sources in parens):**

- `public.media_files` column list with types/nullability — `supabase/migrations/0001_media_files.sql` (15 columns; `id uuid PK default gen_random_uuid()`; nullable: `file_name`, `mime_type`, `file_size`, `media_group_id`, `sender_user_id`, `sender_name`, `caption`).
- Dedup key `unique (chat_id, message_id)` — upsert target (`onConflict: "chat_id,message_id"` in `src/app/api/webhook/route.ts`); every Telegram redelivery/edited caption updates the same row.
- Check constraint pinning the 8 `media_type` values (same list as `packages/shared` `MEDIA_TYPES`).
- RLS: enabled, **zero policies** (deny-by-default); only the `sb_secret_…` key writes/reads; key bypasses RLS but NOT table exposure → Data API + auto-expose stay ON.
- `updated_at` trigger (`set_updated_at`, bumps on update — caption edits).
- The 5 indexes + pg_trgm extension (sort, media_type, 2× GIN trgm, partial media_group_id). Note: `docs/runbook.md` says "6 indexes" — an overcount; `data.md` says 5 and lists them.
- Access path note: supabase-js over PostgREST `/rest/v1/` — no direct Postgres connection; `SUPABASE_URL` = bare project URL.
- Migration notes: apply via Supabase SQL editor **prepending** `drop trigger if exists media_files_set_updated_at on public.media_files;` (re-runnable paste); all `create index if not exists` / `create table if not exists`; future `status` column sketch (commented in migration); full steps in `../../../docs/runbook.md`.
- Supabase dashboard settings decisions (from the `[Server]` session): Data API ON, auto-expose ON, auto-RLS ON.

- [ ] **Step 1: Write `apps/server/docs/data.md`** per the coverage list, ~1 screen, table-form columns, runbook link.

- [ ] **Step 2: Verify coverage against the migration**

Run: `grep -c "create index if not exists" apps/server/supabase/migrations/0001_media_files.sql` → 5, and cross-check every column name in the SQL appears in `data.md`.
Expected: all 15 columns + 5 indexes + the trigger present.

- [ ] **Step 3: Commit**

```bash
git add apps/server/docs/data.md
git commit -m "docs(server): media_files database guide"
```

---

### Task 3: `docs/architecture.md` — components, connections, integrations

**Files:**
- Create: `apps/server/docs/architecture.md`

**Interfaces:**
- Produces: the architecture guide referenced by `AGENTS.md`'s router table; links to `data.md`, `../../../docs/runbook.md`.

**Required coverage (sources: `src/app/api/*/route.ts`, `src/lib/*`, plans `2026-12-08-server-bot.md` / `…-supabase-new-api-keys.md`, spec Decisions):**

- System overview ASCII diagram: Telegram Bot API → webhook → server (3 routes) → Supabase; desktop ← `/api/files` + `/api/config`; desktop downloads bytes via MTProto directly from Telegram (never through the server); `packages/shared` zod contract mirrored by desktop Rust.
- Place in monorepo: pnpm workspace, `@tgarchive/shared` via `transpilePackages`.
- The 3 routes with auth + behavior table: `POST /api/webhook` (`x-telegram-bot-api-secret-token` timing-safe vs `TELEGRAM_WEBHOOK_SECRET`; 401 empty body, zero DB; unparseable → 200; allowlist check `parseTeamChatIds`; upsert never fails the webhook), `GET /api/files` (bearer vs `DESKTOP_API_KEY`; ilike `q` on file_name/caption with `,()` stripped; `media_type`/`chat_id` filters; `message_date desc, message_id desc`; range pagination; limit clamp 100; `FilesResponseSchema`-validated), `GET /api/config` (bearer; returns `TELEGRAM_API_ID/HASH/BOT_TOKEN/WEBHOOK_SECRET`; 500 `config_missing`).
- Route conventions: plain `Response.json`/`new Response`, **never** `next/server` (zero-Next-runtime tests); error envelope `{error:{code,message}}` — `unauthorized` / `invalid_query` / `config_missing` / `internal`; `runtime = "nodejs"` / `dynamic = "force-dynamic"` where used.
- lib modules: `auth.ts` (sha256 + `timingSafeEqual`, empty expected → false; `parseTeamChatIds` fail-closed), `supabase.ts` (`getSupabaseAdmin`, throws on unset env), `telegram.ts` (pure `extractMediaFile`; priority photo→document→video→audio→voice→video_note→animation→sticker; derived names/mimes per fallback table; photos = largest size entry), `fixtures.ts`, `set-webhook-payload.ts` (`allowed_updates` 4 message kinds, `max_connections: 40`).
- External integrations table: Telegram Bot API (webhook + setWebhook via root `scripts/set-webhook.ts`, `pnpm set-webhook [--dry-run]` redacts; `pnpm new-api-key`), Supabase Postgres via Data API (server only; RLS deny-all; `SUPABASE_SECRET_KEY` `sb_secret_…`).
- `TEAM_CHAT_IDS` decision: permanent fail-closed ingest gate; adding a group = Vercel env edit + redeploy; DB-table allowlist considered and rejected.
- Deployment: Vercel, Root Directory `apps/server`, 8 env vars (names only, from `.env.example`), Node ≥ 22; steps in `../../../docs/runbook.md`. Root `src/app/page.tsx` is the API-only notice page. API contract **additive-only**.

- [ ] **Step 1: Write `apps/server/docs/architecture.md`** per the coverage list, mirror the desktop architecture doc's density (~110 lines).

- [ ] **Step 2: Verify route/lib coverage**

Run: `ls src/app/api && ls src/lib` — every route and lib module named in the plan appears in the doc; no invented modules.

- [ ] **Step 3: Commit**

```bash
git add apps/server/docs/architecture.md
git commit -m "docs(server): architecture guide (components, integrations, deploy)"
```

---

### Task 4: `AGENTS.md` router

**Files:**
- Modify: `apps/server/AGENTS.md` (router content above the preserved auto-managed blocks)

**Interfaces:**
- Consumes: all 4 docs files (Tasks 1–3) + repo-root `../../../docs/runbook.md` for the router table.
- Produces: the entry point an agent reads first in `apps/server`.

**Required content, in order:**

- Title + one-line role (`apps/server` of the Media Archiver monorepo; read the guide for your task).
- `## General conversational rules for every agent` — the owner's 3 rules **verbatim**.
- `## Working mode: ponytail (always on)` — same wording as desktop's `AGENTS.md` section.
- `## About the project` — **Stack** bullets (Next.js 16 App Router API-only on Vercel, TypeScript, zod 4 + `@tgarchive/shared`, Supabase Postgres via supabase-js/Data API, vitest 5, Node ≥ 22, pnpm workspace) + "what this service does" line (ingest Telegram media metadata via webhook; serve Bearer-protected catalog + MTProto config to the desktop).
- `## Guides` — router table: `docs/sdlc.md` (before ANY work), `docs/architecture.md` (data flow / routes / integrations), `docs/data.md` (schema / migration / Supabase), `docs/ponytail.md` (scoping, always on), `../../../docs/runbook.md` (deploy, secrets, rotation).
- Iron-rules footer (desktop's wording, adapted: never edit on `main`; hard stop for spec approval; hard stop before merge/push; squash only after explicit approval; secrets never in repo/chat/logs).
- Below the router: the two Next.js auto-managed blocks, **unchanged**.

- [ ] **Step 1: Capture the auto-blocks**

Run: `git show HEAD:apps/server/AGENTS.md > /tmp/agents-before.md` — reference copy.

- [ ] **Step 2: Write the router content above the two blocks** (blocks kept byte-identical).

- [ ] **Step 3: Verify the blocks survived**

Run: `diff <(sed -n '/BEGIN:nextjs/,$p' /tmp/agents-before.md) <(sed -n '/BEGIN:nextjs/,$p' apps/server/AGENTS.md)`
Expected: no output.

- [ ] **Step 4: Commit**

```bash
git add apps/server/AGENTS.md
git commit -m "docs(server): AGENTS.md router for the server file set"
```

---

### Task 6: Repo-root `AGENTS.md` (owner amendment, added mid-task)

**Files:**
- Create: `AGENTS.md` (repo root)

**Interfaces:**
- Consumes: both app routers (`apps/desktop/AGENTS.md`, `apps/server/AGENTS.md`), root `docs/runbook.md`, `docs/superpowers/{specs,plans}/` convention, root `package.json` scripts.
- Produces: the entry point for agents landing at the repo root.

**Required content, in order:**

- Title + one-line role (Media Archiver monorepo; pick the app, read its router).
- `## General conversational rules for every agent` — owner's 3 rules **verbatim**.
- `## Working mode: ponytail (always on)` — same wording as the app routers, pointing at the per-app `docs/ponytail.md` copies.
- `## About the project` — what the system is (one short graph: Telegram → server webhook → Supabase catalog; desktop browses catalog + downloads bytes via MTProto direct); **Structure** tree (apps/desktop, apps/server, packages/shared, docs/runbook.md, docs/superpowers/{specs,plans}, scripts/); per-app stack one-liners (desktop: Tauri 2 + React 19 + Vite + Tailwind v4 + Base UI (`base-nova`), vitest, Rust backend with grammers MTProto; server: Next.js 16 API-only on Vercel, zod 4 + shared contract, Supabase via Data API, Node ≥ 22).
- `## Scripts` — root: `pnpm build` / `pnpm test` (recursive), `pnpm set-webhook [--dry-run]`, `pnpm new-api-key`; per-app: `pnpm --filter server dev|build|test`, `pnpm --filter desktop dev|build|test|tauri <cmd>`.
- `## Guides` — router table: `apps/desktop/AGENTS.md` (any desktop work), `apps/server/AGENTS.md` (any server work), `docs/runbook.md` (deploy/env/secrets/rotation), `docs/superpowers/` (spec + plan convention; branch per task, docs committed on branch).
- `## Repo-wide rules` — never edit on `main`; branch per task (`feature/<topic>`, `fix/<topic>`); two hard stops (spec approval, finishing); squash only after explicit approval; conventional commits; secrets never in repo/chat/logs; API contract additive-only; **process docs are duplicated per app (`apps/*/docs/{sdlc,ponytail}.md`) — keep the copies in sync**.

- [ ] **Step 1: Write root `AGENTS.md`** per the coverage list; thin router — no duplication of app-guide content.

- [ ] **Step 2: Verify** — extend the Task 5 check: link sweep includes the root file (targets resolve from repo root), root file names both app routers + runbook + superpowers dirs, and none of the app-specific guide sections (ui.md rules, data.md schema) are duplicated into it.

- [ ] **Step 3: Commit**

```bash
git add AGENTS.md docs/superpowers/specs/2026-12-10-server-agentic-fileset-design.md docs/superpowers/plans/2026-12-10-server-agentic-fileset.md
git commit -m "docs: repo-root AGENTS.md router (common info, app routing)"
```

---

### Task 5: Whole-set verification

*(Executed before Task 6 — Task 6 was amended in mid-task, so it appears above; numbering follows execution order, matching the ledger.)*

**Files:**
- Create: nothing (fix pass only, if a check fails)

- [ ] **Step 1: Link sweep** — extract every relative markdown link target from the 5 files; resolve each from its file's directory. Expected: all exist.

- [ ] **Step 2: Decision-coverage grep checklist** — each of these appears somewhere in the set: `Data API`, `sb_secret_`, `TEAM_CHAT_IDS`, `timing-safe`/`timingSafeEqual`, `additive`, `Group Privacy`, `Node` (≥ 22), `onConflict`, `fail`+`closed`. Expected: all hit.

- [ ] **Step 3: No stray facts** — spot-check 3 claims against source (route behaviors vs `route.ts`; column list vs migration; stack line vs `package.json`). Fix any mismatch.

- [ ] **Step 4: Report to owner with finishing options (hard stop).** No merge/push without the owner's choice; squash only after explicit approval.

---

### Task 7: Single-source process docs at repo root (owner amendment 2)

**Files:**
- Move: `apps/desktop/docs/sdlc.md` → `docs/sdlc.md`, `apps/desktop/docs/ponytail.md` → `docs/ponytail.md` (`git mv`; content unchanged — ponytail's `../AGENTS.md` + sibling `sdlc.md` links resolve at root docs/)
- Delete: `apps/server/docs/sdlc.md`, `apps/server/docs/ponytail.md` (byte-identical copies — nothing lost)
- Modify: `AGENTS.md` (root), `apps/desktop/AGENTS.md`, `apps/server/AGENTS.md`, `apps/desktop/docs/ui.md`

**Interfaces:**
- Produces: the single process docs at root; every app guide references them by `../../docs/…` (root router by `docs/…`). The keep-copies-in-sync rule is removed.

- [ ] **Step 1: Move + delete** — `git mv apps/desktop/docs/sdlc.md docs/sdlc.md`; `git mv apps/desktop/docs/ponytail.md docs/ponytail.md`; `git rm apps/server/docs/sdlc.md apps/server/docs/ponytail.md`.

- [ ] **Step 2: Rewire links**
  - `apps/desktop/AGENTS.md` + `apps/server/AGENTS.md`: ponytail section link, sdlc guides row, ponytail guides row → `../../docs/sdlc.md` / `../../docs/ponytail.md`.
  - `apps/desktop/docs/ui.md:4-5` → `[sdlc.md](../../docs/sdlc.md)` / `[ponytail.md](../../docs/ponytail.md)`.
  - Root `AGENTS.md`: ponytail section links the per-app copies → single `docs/ponytail.md` + `docs/sdlc.md`; "Two hard stops" bullet → `docs/sdlc.md`; **remove** the "process docs are duplicated per app — keep the copies in sync" bullet; Structure tree gains `docs/sdlc.md` / `docs/ponytail.md` line.

- [ ] **Step 3: Verify** — link sweep over root + both routers + all `apps/*/docs/*.md` + root `docs/*.md` (all resolve); grep: zero live references to `apps/*/docs/sdlc.md` / `apps/*/docs/ponytail.md` (frozen plans/specs excluded); moved files untouched by `git diff HEAD` content-wise.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "docs: single-source sdlc + ponytail at repo root"
```

---

### Task 8: Dedupe desktop architecture.md server/Supabase sections

**Files:**
- Modify: `apps/desktop/docs/architecture.md`

**Interfaces:**
- Consumes: `apps/server/docs/architecture.md`, `apps/server/docs/data.md` (pointer targets, Task 2-3 outputs).
- Produces: desktop doc keeps only desktop-owned facts; server facts live in one place.

- [ ] **Step 1: Replace the "Server (`apps/server`) — what the desktop depends on" section** with a short block: the desktop consumes `GET /api/files` (bearer `DESKTOP_API_KEY`; search/filter/pagination params) and `GET /api/config` (MTProto credentials) — behavior, auth details, and the webhook live in [`../server/docs/architecture.md`](../server/docs/architecture.md).

- [ ] **Step 2: Replace the "Supabase table `public.media_files`" section** with a pointer to [`../server/docs/data.md`](../server/docs/data.md), keeping the desktop-relevant facts: `unique (chat_id, message_id)` is the catalog lookup key; `media_group_id` groups albums.

- [ ] **Step 3: Trim the External-integrations Supabase row** to one line + pointer; keep the desktop-owned rows (MTProto/grammers, Bot API seeding fallback).

- [ ] **Step 4: Verify** — link sweep; grep the desktop doc: route-table facts gone (`x-telegram-bot-api-secret-token`, `pg_trgm`, `media_files_media_type_check` → 0 hits); runbook link still resolves.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/docs/architecture.md
git commit -m "docs(desktop): point server/Supabase sections at the server docs"
```
