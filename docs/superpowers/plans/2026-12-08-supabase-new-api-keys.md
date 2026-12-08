# Supabase New API Keys Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Flash-tuned** (same convention as the other plans in this repo): written for
> **glm-5.3-flash** executors — exact file contents given, one action per step, stop at the
> first unexpected output.

**Goal:** Migrate the server off the legacy Supabase `service_role` JWT before the 2027-02-18 retirement: rename the env var `SUPABASE_SERVICE_ROLE_KEY` → `SUPABASE_SECRET_KEY` (holding a new-style `sb_secret_…` key) and fix every deployment instruction that points at the retired dashboard UI.

**Architecture:** Exactly one code touchpoint exists — `getSupabaseAdmin()` in `apps/server/src/lib/supabase.ts`, which passes the key to `createClient()` as an opaque `apikey` header. The new `sb_secret_…` values are drop-in: no SDK change, no RLS semantics change (secret keys bypass RLS exactly like `service_role` did). The desktop app never reads Supabase keys (repo-wide grep 2026-12-08: zero references outside the four files below).

**Tech Stack:** Next.js 15, `@supabase/supabase-js ^2.120.0` — already supports the new opaque keys; **no dependency changes allowed.**

**Spec:** `docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md` §5.1 (env table — this plan updates one row). External authority: Supabase's migration guide, <https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys> — new projects no longer get legacy keys; legacy `service_role`/`anon` JWTs retire **2027-02-18**.

## Flash Executor Contract

Every implementer dispatch MUST carry this section verbatim. The implementer:

1. **Transcribes, doesn't design.** Where this plan gives code, copy it exactly. Where it gives a command, run it and compare against the expected output.
2. **Verifies every step.** If output differs from expected, stop and fix before moving on. Never commit with a failing build or failing tests.
3. **Builds nothing extra.** No additional files, deps, refactors, or "improvements" beyond what a step names. YAGNI.
4. **Commits only at the task's commit step**, with the exact message given.

## Global Constraints

- Work on a fresh branch off `main` (suggested: `chore/supabase-new-api-keys`). Touch ONLY the four files listed below.
- **Frozen history:** `docs/superpowers/plans/2026-12-08-server-bot.md`, `…-desktop-app.md`, and `…-strip-server-scaffold.md` intentionally keep the old env-var name — they are records of past work. Do NOT edit any file under `docs/superpowers/plans/`.
- **Premise (owner-confirmed 2026-12-08):** nothing is deployed — no live Vercel project or Supabase project exists yet, so renaming the env var has zero rotation cost. If you discover evidence this premise is false (a live deployment), STOP and report **BLOCKED** — renaming without updating a live environment would break the webhook.
- Never paste real key values into files, logs, or commits. This plan changes variable names and instructions only; values are entered at deploy time from the dashboard.
- The runbook prose above its env table says "the eight env vars" — a rename keeps the count at eight; that line needs no edit.

## Approaches Considered

- **Keep the env-var name, fix only the docs** — lowest churn, but the name lies from day one: the Supabase dashboard no longer shows anything labeled "service_role", so whoever does the first deploy would hunt for a key that no longer exists.
- **Rename to `SUPABASE_SECRET_KEY` (chosen)** — free while nothing is deployed (after first deploy the same rename would mean touching live Vercel config), and the name matches both the `sb_secret_…` value and the dashboard's "Secret API keys" UI.

## Review Focus

The failure modes this tiny task can actually produce; each is pinned by a verification step:

1. A missed reference → the app would read an unset env var at runtime → the Step 6 grep sweep pins the old name to zero live hits.
2. A typo'd new name (`SUPABASE_SECRETS_KEY` etc.) → the Step 6 sweep pins the exact occurrence list (6 lines, per file).
3. An accidental edit breaks a route → Step 1/Step 7 build+test with identical test counts pins it.
4. Scope creep into other work → Step 8 pins the diff to exactly 4 modified files.

## File Structure

```
apps/server/src/lib/supabase.ts                                    # MODIFY (env read, error, comment)
apps/server/.env.example                                            # MODIFY (one line)
docs/runbook.md                                                     # MODIFY (one table row)
docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md # MODIFY (§5.1, one table row)
```

---

### Task 1: Rename to `SUPABASE_SECRET_KEY` + fix deploy instructions

**Files:**
- Modify: `apps/server/src/lib/supabase.ts`, `apps/server/.env.example`, `docs/runbook.md`, `docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md`

**Interfaces:**
- Produces: nothing consumed by other code — `getSupabaseAdmin()`'s signature is unchanged; only the env var name it reads changes. No later tasks.

- [ ] **Step 1: Verify the baseline is green before changing anything**

Run: `pnpm --filter server build && pnpm --filter server test`
Expected: build exit 0; all tests PASS. Note the reported test count — it must be identical after your changes.

- [ ] **Step 2: Replace `apps/server/src/lib/supabase.ts` (exact content)**

```ts
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Server-only secret-key client (bypasses RLS — that's the point). Never
 * import from client code. Env is read per call; missing values throw
 * immediately.
 *
 * SUPABASE_SECRET_KEY holds a new-style secret API key (sb_secret_…, created
 * under Project Settings → API Keys → "Secret API keys"). The legacy
 * service_role JWT it replaces retires on 2027-02-18.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url) throw new Error("SUPABASE_URL is not set");
  if (!key) throw new Error("SUPABASE_SECRET_KEY is not set");
  return createClient(url, key, { auth: { persistSession: false } });
}
```

- [ ] **Step 3: Edit `apps/server/.env.example`**

Change line 5 from `SUPABASE_SERVICE_ROLE_KEY=` to:

```
SUPABASE_SECRET_KEY=
```

- [ ] **Step 4: Edit the `docs/runbook.md` env table (exact old → new)**

Replace this row (line ~88):

```markdown
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Settings → API → service_role key (**server-only, never client/git/chat**) |
```

with:

```markdown
| `SUPABASE_SECRET_KEY` | Supabase → Project Settings → API Keys → create a **Secret API key** (`sb_secret_…`) (**server-only, never client/git/chat**) |
```

- [ ] **Step 5: Edit the design doc §5.1 env table (exact old → new)**

In `docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md`, replace this row (line ~578):

```markdown
| `SUPABASE_SERVICE_ROLE_KEY` | all routes | Server-only; never in any client; bypasses RLS (that's the point). |
```

with:

```markdown
| `SUPABASE_SECRET_KEY` | all routes | New-style secret API key (`sb_secret_…`, Project Settings → API Keys); server-only; never in any client; bypasses RLS (that's the point). Replaces the legacy `service_role` JWT, which retires 2027-02-18. |
```

- [ ] **Step 6: Grep sweep — old name gone from live artifacts, new name exactly where expected**

Run:

```bash
git grep -n "SUPABASE_SERVICE_ROLE_KEY" -- ':!docs/superpowers/plans'
echo "exit=$?"
git grep -n "SUPABASE_SECRET_KEY"
```

Expected: the first grep prints **nothing** (exit 1). The second prints **exactly 6 lines**: 3 in `apps/server/src/lib/supabase.ts` (doc comment, env read, error message), 1 in `apps/server/.env.example`, 1 in `docs/runbook.md`, 1 in the design doc. If either output differs, fix the file that's off and re-run Steps 1 and 6.

- [ ] **Step 7: Build and tests still pass**

Run: `pnpm --filter server build && pnpm --filter server test`
Expected: build exit 0; all tests PASS with the SAME count as Step 1.

- [ ] **Step 8: Confirm the diff is exactly in scope, then commit**

Run: `git status --porcelain`
Expected: exactly the 4 files listed above, modified — nothing else.

```bash
git add apps/server/src/lib/supabase.ts apps/server/.env.example docs/runbook.md \
  docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md
git commit -m "chore(server): migrate to new supabase secret api key (sb_secret_)"
```

- [ ] **Step 9: Report**

Report back with: status (DONE / DONE_WITH_CONCERNS / BLOCKED), the commit SHA, the test counts from Steps 1 and 7 (they must match), the Step 6 grep outputs, and any concerns.
