# Strip Server Scaffold Leftovers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Flash-tuned** (same convention as the server-bot / desktop-app plans): written for
> **glm-5.3-flash** executors — exact file contents given, one action per step, stop at the
> first unexpected output.

**Goal:** Remove the unused create-next-app demo UI from `apps/server` (marketing page, CSS, icons, web fonts) and replace it with a one-screen "API only" placeholder, with the build, all tests, and all three API routes provably untouched.

**Architecture:** The server is an API-only deployment (webhook + two catalog endpoints, design doc §1/§3). The App Router demo page is never referenced by any route handler. We delete every demo asset and swap `layout.tsx`/`page.tsx` for minimal versions — no `globals.css`, no web fonts, no `public/` assets.

**Tech Stack:** Next.js 15 App Router, pnpm workspaces. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md` (§1 — the server stores metadata and serves the catalog; a human-facing UI is not part of it). This cleanup was requested by the owner 2026-12-08 after reviewing the merged server code.

## Flash Executor Contract

Every implementer dispatch MUST carry this section verbatim. The implementer:

1. **Transcribes, doesn't design.** Where this plan gives code, copy it exactly. Where it gives a command, run it and compare against the expected output.
2. **Verifies every step.** If output differs from expected, stop and fix before moving on. Never commit with a failing build or failing tests.
3. **Builds nothing extra.** No additional files, deps, refactors, or "improvements" beyond what a step names. YAGNI.
4. **Commits only at the task's commit step**, with the exact message given.

## Global Constraints

- Work on a fresh branch off `main` (suggested: `chore/strip-server-scaffold`). Do NOT touch `apps/desktop/**`, `packages/**`, `scripts/**`, or any file outside the list below — the unmerged desktop work on `feat/desktop-app` must be unaffected.
- The three API routes and their tests are NOT touched by this task; the full test suite must pass unchanged afterward.
- `tsconfig.tsbuildinfo` is gitignored — ignore it if you see it on disk.
- Deleting `favicon.ico` means browsers get a 404 for `/favicon.ico` on the placeholder page. That is accepted (noted in the plan deliberately; do not "fix" it).

## Approaches Considered

- **Delete `page.tsx` + `layout.tsx` entirely** (`/` returns 404) — rejected: the deployed root URL is the natural "is it alive" check; a 404 reads as broken.
- **Keep the demo page, restyle it** — rejected: it is create-next-app marketing content (Vercel "Deploy Now" CTAs, Geist web fonts); restyling preserves junk.
- **Replace with a minimal placeholder, delete all demo assets (chosen)** — one screen of honest text, zero leftover branding.

## Review Focus

The failure modes this tiny task can actually produce; each is pinned by a verification step:

1. Something still imports a deleted file → `next build` fails, or the source grep sweep hits → Steps 5 and 6 pin it.
2. The root page stops rendering (layout deleted or broken) → the dev-server curl check in Step 7 pins it.
3. An API route regresses → the unchanged test suite in Step 5 pins it.
4. Scope creep into other work → the diff in Step 8 must contain exactly the 8 deletions + 2 modifications.

## File Structure

```
apps/server/src/app/
├─ layout.tsx        # MODIFY → minimal (no fonts, no globals.css)
├─ page.tsx          # MODIFY → "API only" placeholder
├─ page.module.css   # DELETE
├─ globals.css       # DELETE
├─ favicon.ico       # DELETE
└─ api/…             # UNTOUCHED
apps/server/public/  # DELETE ENTIRELY (file.svg, globe.svg, next.svg, vercel.svg, window.svg)
```

---

### Task 1: Strip the demo UI, add the placeholder

**Files:**
- Modify: `apps/server/src/app/layout.tsx`, `apps/server/src/app/page.tsx`
- Delete: `apps/server/src/app/globals.css`, `apps/server/src/app/page.module.css`, `apps/server/src/app/favicon.ico`, `apps/server/public/file.svg`, `apps/server/public/globe.svg`, `apps/server/public/next.svg`, `apps/server/public/vercel.svg`, `apps/server/public/window.svg`

**Interfaces:**
- Produces: nothing consumed by other code. Later tasks: none. The API routes are untouched.

- [ ] **Step 1: Verify the baseline is green before changing anything**

Run: `pnpm --filter server build && pnpm --filter server test`
Expected: build exit 0; all tests PASS. Note the reported test count — it must be identical after your changes.

- [ ] **Step 2: Delete the demo assets**

```bash
git rm -q apps/server/src/app/globals.css apps/server/src/app/page.module.css \
  apps/server/src/app/favicon.ico \
  apps/server/public/file.svg apps/server/public/globe.svg \
  apps/server/public/next.svg apps/server/public/vercel.svg apps/server/public/window.svg
rmdir apps/server/public 2>/dev/null || true
```

Expected: `git status --porcelain` shows 8 `D` entries and nothing else.

- [ ] **Step 3: Replace `layout.tsx` (exact content)**

```tsx
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Telegram Media Archiver",
  description: "Serverless catalog API — see /api/files and /api/config.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
```

- [ ] **Step 4: Replace `page.tsx` (exact content)**

```tsx
export default function Home() {
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "2rem", maxWidth: "40rem" }}>
      <h1>Telegram Media Archiver</h1>
      <p>
        This deployment is an API only. The desktop app calls{" "}
        <code>/api/files</code> and <code>/api/config</code>; Telegram sends
        updates to <code>/api/webhook</code>.
      </p>
    </main>
  );
}
```

- [ ] **Step 5: Build and tests still pass**

Run: `pnpm --filter server build && pnpm --filter server test`
Expected: build exit 0; all tests PASS with the SAME count as Step 1 (no test was added or removed).

- [ ] **Step 6: Grep sweep — no dangling references**

Run: `git grep -nE "(globals\.css|page\.module\.css|favicon\.ico|next\.svg|vercel\.svg|globe\.svg|window\.svg|file\.svg|Geist)" -- apps/server/src apps/server/next.config.ts`
Expected: no output (exit 1 from grep = clean). If it prints matches, a file still references a deleted asset — fix that file by removing the reference, then re-run Steps 5 and 6.

- [ ] **Step 7: Runtime check — the root page renders**

Run from repo root:

```bash
pnpm --filter server dev >/tmp/server-dev.log 2>&1 &
for i in {1..30}; do curl -sf http://localhost:3000/ >/dev/null 2>&1 && break; sleep 1; done
curl -s http://localhost:3000/ | grep -q "API only" && echo "PAGE OK"
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api/files   # expect 401 (guarded, alive)
kill %1
```

Expected: `PAGE OK` printed; the `/api/files` status line shows `401`. If the loop never succeeds, check `/tmp/server-dev.log`; if you cannot get the server up within the bounded loop, report **BLOCKED** with the log tail — do not continue silently.

- [ ] **Step 8: Confirm the diff is exactly in scope, then commit**

Run: `git status --porcelain && git diff --cached --stat`
Expected: exactly 8 deletions + `layout.tsx` + `page.tsx` modified — nothing else.

```bash
git add apps/server/src/app/layout.tsx apps/server/src/app/page.tsx
git commit -m "chore(server): strip next.js demo ui, add api-only placeholder page"
```

- [ ] **Step 9: Report**

Report back with: status (DONE / DONE_WITH_CONCERNS / BLOCKED), the commit SHA, the test count from Steps 1 and 5 (they must match), the output of Step 7, and any concerns.
