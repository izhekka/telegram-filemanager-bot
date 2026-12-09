# Radix UI → Base UI migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move all live shadcn `ui/` components from Radix primitives to Base UI, remove the `radix-ui` dependency, and keep the app visually and behaviorally identical (harness-verified).

**Architecture:** Whole-project golden-pair migration per the installed `migrate-radix-to-base` skill: flip `components.json` to `base-nova`, re-add each pristine component via CLI `--overwrite` (the CLI re-applies the install artifacts it manages — icon resolution, import rewrites, `"use client"`), three-way merge the one truly customized file (`progress.tsx`), sweep the single consumer break (`SortMenu`'s `asChild`), delete the two dead Radix-only files, remove the dependency last.

**Tech Stack:** React 19, Vite 8, Tailwind v4, shadcn CLI (v4.24.1), `@base-ui/react` (installed by the CLI), vitest + RTL.

**Spec:** `docs/superpowers/specs/2026-12-10-radix-to-base-migration-design.md` — parity bar, scope, and decisions; the skill (`apps/desktop/.agents/skills/migrate-radix-to-base/SKILL.md` + reference files) governs mechanics.

## Global Constraints

- Branch `feature/migrate-radix-to-base`; one commit per component (per the skill's hard rule); suite + `tsc` green per commit; full `pnpm build` at the end.
- Run shadcn CLI with pnpm from `apps/desktop` (`pnpm exec shadcn add <name> --overwrite`); pnpm for every install; never leave a stale lockfile.
- Classification (verified 2026-12-10 vs radix-nova goldens): **pristine-in-substance** = button, badge, button-group, label, separator, dropdown-menu (all diffs are CLI install artifacts); **customized** = progress (the `variant` prop, 12 diff lines). The spec's Parity bar and Anti-goals apply throughout.
- Skill hard rules in force: `button.tsx` must end on the real `@base-ui/react/button` primitive (never a hand-rolled `useRender` wrapper); never touch cmdk/vaul/sonner/input-otp/react-day-picker/recharts (none exist here — note in reports as intentionally absent); behavior deltas are flagged in `.migration/<component>.md`, never silently patched.
- **Leftover sweep on EVERY migrated file** (clean merge is not proof): `grep -n "radix-ui\|@radix-ui\|IconPlaceholder"`.
- Untouchable: `alert.tsx`, `table.tsx` (no Radix), `src/index.css` tokens and the `-webkit-user-select` block, `src/mocks/mockRuntime.ts`.
- Verification vocabulary: `pnpm test` + `pnpm exec tsc --noEmit` per commit; `pnpm build` at the end; harness = `pnpm dev` + `http://localhost:1420/?mock=1`, screenshots via the browser tools (drive interactions with `dom_cua` node clicks — coordinate clicks don't land in this environment).

## Review Focus

1. **Sort menu interaction parity** (Base Menu vs Radix DropdownMenu: open/close behavior, keyboard, focus) — pinned by the Task 5 harness check and the final parity pass.
2. **Progress `success` variant survives the merge replay** (the green download bar) — pinned by DownloadsPanel tests + Task 4 harness screenshot of a running download.
3. **`Label htmlFor` association still works** (Base label path) — pinned by SettingsScreen tests + a Task 3 harness glance at the Settings screen.
4. **SortMenu jsdom test compatibility** with Base components — Task 5's suite run; test adjustments only if a real, flagged delta forces them.
5. **Dependency removal leaves nothing dangling** — Task 7's repo-wide `radix-ui` grep (expect 0), lockfile update, clean `pnpm build`.

---

### Task 1: Flip base + baseline

**Files:**
- Modify: `apps/desktop/components.json` (style field)
- Create: workspace artifacts (git-ignored)

**Interfaces:**
- Produces: `components.json` style `base-nova` (all later `shadcn add` calls deliver base variants); baseline screenshots + `shadcn info --json` snapshot in the SDD workspace for the final parity comparison.

- [ ] **Step 1: Start the execution workspace** (executing-plans: `sdd-workspace PLAN_FILE`), create the ledger.
- [ ] **Step 2: Baselines** — `pnpm exec shadcn info --json > <workspace>/shadcn-info-before.json`; start `pnpm dev`, open `?mock=1`: screenshot main view, sort menu open (dom_cua click), download running; save to the workspace as `baseline-*.png`; stop the server.
- [ ] **Step 3: Flip** — in `components.json` set `"style": "base-nova"`. Run `pnpm exec shadcn info` → `base` must no longer read `radix` (record the new value in the ledger).
- [ ] **Step 4: Commit** — `git commit -am "chore(desktop): flip shadcn base to base-nova"`.

### Task 2: `button` + `label` (leaf/shared pair)

**Files:**
- Modify: `apps/desktop/src/components/ui/button.tsx`, `apps/desktop/src/components/ui/label.tsx` (via CLI)
- Create: `apps/desktop/.migration/button.md`, `apps/desktop/.migration/label.md`
- Modify: `apps/desktop/package.json` + lockfile (@base-ui/react added by CLI)

**Interfaces:**
- Produces: base `Button` (real `@base-ui/react/button` primitive; `render` prop instead of `asChild`) and base `Label` (native-label path). All later tasks consume these.

- [ ] **Step 1: Baseline check** — `pnpm test && pnpm exec tsc --noEmit` green before touching anything (skill preflight: pre-existing failures are never attributed to the migration).
- [ ] **Step 2: Migrate** — `pnpm exec shadcn add button label --overwrite`.
- [ ] **Step 3: Leftover sweep** — `grep -n "radix-ui\|@radix-ui\|IconPlaceholder" src/components/ui/button.tsx src/components/ui/label.tsx` → expect 0 hits. Confirm `button.tsx` uses `@base-ui/react/button` (skill hard rule). Read the files; flag anything that differs from the nova look (class diff vs the old file).
- [ ] **Step 4: Verify** — `pnpm test && pnpm exec tsc --noEmit` green. SettingsScreen (Label/Input) and every Button consumer are covered by the suite.
- [ ] **Step 5: Reports + commit** — write `.migration/button.md` + `.migration/label.md` (skill format: Changed / Left alone / Behavior changes / Verify by hand); `git add -A && git commit -m "feat(desktop): migrate button and label to base ui"`.

### Task 3: `separator` + `badge`

**Files:**
- Modify: `src/components/ui/separator.tsx`, `src/components/ui/badge.tsx` (via CLI)
- Create: `.migration/separator.md`, `.migration/badge.md`

**Interfaces:**
- Consumes: nothing from Task 2 at the file level (independent leaf components).
- Produces: base `Separator` (consumed by `button-group` in Task 6), base `Badge` (SettingsScreen).

- [ ] **Step 1: Migrate** — `pnpm exec shadcn add separator badge --overwrite`.
- [ ] **Step 2: Leftover sweep** — the grep, both files → 0 hits.
- [ ] **Step 3: Verify** — suite + tsc green.
- [ ] **Step 4: Reports + commit** — `.migration/{separator,badge}.md`; commit `feat(desktop): migrate separator and badge to base ui`.

### Task 4: `progress` (customized — merge replay)

**Files:**
- Modify: `src/components/ui/progress.tsx` (manual merge, NO `--overwrite` — it would destroy the `variant` prop)
- Create: `.migration/progress.md`

**Interfaces:**
- Consumes: base-nova progress golden from the registry.
- Produces: `Progress` with `variant?: "default" | "success"` preserved exactly (DownloadsPanel consumes it).

- [ ] **Step 1: Golden pair** — fetch base golden: `curl -s https://ui.shadcn.com/r/styles/base-nova/progress.json | python3 -c "import json,sys; print(json.load(sys.stdin)['files'][0]['content'])" > /tmp/base-golden-progress.tsx` (the radix ancestor is already at `/tmp/golden-progress.tsx` from classification; refetch if missing).
- [ ] **Step 2: Three-way merge** — copy current to `src/components/ui/progress.tsx.bak`; `git merge-file src/components/ui/progress.tsx /tmp/golden-progress.tsx /tmp/base-golden-progress.tsx` (radix golden as ancestor); hand-resolve conflicts; then **hand-verify the `variant` prop survived completely**: type signature `variant?: "default" | "success"`, default `"default"`, indicator `bg-success` on success / `bg-primary` on default, `data-variant` attribute. Delete the `.bak`.
- [ ] **Step 3: Leftover sweep** — the grep on progress.tsx → 0 hits; it must import from `@base-ui/react` (or be primitive-free per the base golden's shape).
- [ ] **Step 4: Verify** — suite + tsc green (DownloadsPanel tests exercise the variant).
- [ ] **Step 5: Report + commit** — `.migration/progress.md` (note the merge strategy + that the customization survived); commit `feat(desktop): migrate progress to base ui (success variant preserved)`.

### Task 5: `dropdown-menu` + SortMenu consumer sweep

**Files:**
- Modify: `src/components/ui/dropdown-menu.tsx` (via CLI), `src/components/SortMenu.tsx` (consumer)
- Test: `src/components/SortMenu.test.tsx` (adjust ONLY if a real flagged delta forces it)
- Create: `.migration/dropdown-menu.md`

**Interfaces:**
- Consumes: base `Button` (Task 2).
- Produces: base `DropdownMenu`; the one app call-site converted to Base idiom.

- [ ] **Step 1: Migrate the wrapper** — `pnpm exec shadcn add dropdown-menu --overwrite`; leftover grep → 0.
- [ ] **Step 2: Consumer sweep** — `SortMenu.tsx`: `<DropdownMenuTrigger asChild><Button ...>…</Button></DropdownMenuTrigger>` → Base idiom `<DropdownMenuTrigger render={<Button ... />}>…</DropdownMenuTrigger>` (per `.agents/skills/shadcn/rules/base-vs-radix.md`; move className/aria/title onto the `render` Button, children into the trigger). Grep the whole `src/` for any other Radix-only props (`asChild`): expect none left.
- [ ] **Step 3: Verify** — suite + tsc green. If `SortMenu.test.tsx` fails on interaction mechanics: diagnose via systematic-debugging; adjust ONLY for a real flagged behavior delta, recorded in the report.
- [ ] **Step 4: Harness check (Review Focus #1)** — `pnpm dev` + `?mock=1`: sort menu opens via dom_cua click, radio items render, picking Size sorts; screenshot.
- [ ] **Step 5: Report + commit** — `.migration/dropdown-menu.md` (flag any behavior deltas: close-on-click, keyboard, focus return); commit `feat(desktop): migrate dropdown-menu to base ui; SortMenu trigger to render prop`.

### Task 6: `button-group`

**Files:**
- Modify: `src/components/ui/button-group.tsx` (via CLI)
- Create: `.migration/button-group.md`

**Interfaces:**
- Consumes: base `Button` (Task 2), base `Separator` (Task 3).
- Produces: base `ButtonGroup` — `MediaTypeFilter` consumes it unchanged.

- [ ] **Step 1: Migrate** — `pnpm exec shadcn add button-group --overwrite`; check its `Separator` import still matches `@/components/ui/separator` (the CLI rewrites registry paths); leftover grep → 0.
- [ ] **Step 2: Verify** — suite + tsc green (MediaTypeFilter tests exercise the group).
- [ ] **Step 3: Report + commit** — `.migration/button-group.md`; commit `feat(desktop): migrate button-group to base ui`.

### Task 7: Dead code, dependency removal, full parity verification

**Files:**
- Delete: `src/components/ui/toggle.tsx`, `src/components/ui/toggle-group.tsx`
- Modify: `package.json` (remove `radix-ui`), lockfile
- Create: `.migration/project.md`

**Interfaces:**
- Produces: zero `radix-ui` imports in `src/`; zero `radix-ui` dependency; final parity evidence.

- [ ] **Step 1: Delete the dead pair** — `git rm src/components/ui/toggle.tsx src/components/ui/toggle-group.tsx` (unused since the Button Group change; owner-approved in the spec).
- [ ] **Step 2: Repo-wide sweep** — `grep -rn "radix-ui\|@radix-ui" apps/desktop/src apps/desktop/package.json` → expect 0. Remove `"radix-ui"` from package.json; `pnpm install` (lockfile updates cleanly).
- [ ] **Step 3: Full verification** — `pnpm test && pnpm exec tsc --noEmit && pnpm build` all green.
- [ ] **Step 4: Harness parity pass (Review Focus #1/#2/#3)** — `pnpm dev` + `?mock=1`: screenshots of main view, sort menu open + picking Size, download running (green bar), Settings screen (label association) — compare against the Task 1 baselines; any visible difference is a finding, not a shrug.
- [ ] **Step 5: Project report + commit** — `.migration/project.md` (dependency swap, consumer sweep summary, final build result, "0 wrappers remain on Radix"); commit `feat(desktop): remove radix-ui, delete dead toggle components, migration reports`.
