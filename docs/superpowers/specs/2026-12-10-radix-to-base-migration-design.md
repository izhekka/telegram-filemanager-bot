# Radix UI → Base UI migration — Design

Date: 2026-12-10
Branch: `feature/migrate-radix-to-base` (off `main` @ 4536db7)
Status: awaiting builder check, then user approval

## Intent

Move the desktop app's shadcn components from the Radix UI lineage to Base
UI, so the app sits on the line shadcn invests in (new components land
base-first; our repo is already mixed since the Button Group). End state:
zero `radix-ui` imports, zero `radix-ui` dependency, `components.json` on
the base style — with the app visually and behaviorally unchanged.

## Why now

The surface is at its smallest ever: 6 live Radix-backed components, one
consumer file with breaking-surface props (`SortMenu`), one dead pair. We
agreed the cost only grows as new radix-based components get added.

## Goals

1. All **live** `ui/` components on Base UI primitives: `button`, `badge`,
   `button-group`, `separator`, `label`, `progress`, `dropdown-menu`.
2. `components.json` style flips `radix-nova` → `base-nova` (verified
   served by the registry; fall back to progressive URL fetch if not).
3. The `radix-ui` package is removed from `apps/desktop/package.json` at
   the end; nothing imports it anymore.
4. **Parity bar:** the app must look and behave the same. Verified by the
   full suite + `tsc` + `pnpm build`, and harness screenshots
   (`?mock=1`) before/after — including the open sort menu and a running
   download.
5. Per-component migration reports in `apps/desktop/.migration/<name>.md`
   (the skill's mandated format), committed to the repo as the record.
6. House customizations survive the migration, replayed onto the base
   golden: `Progress`'s `variant="default" | "success"`; anything the
   golden-pair diff surfaces elsewhere.

## Non-goals

- No visual redesign — base-nova carries the same nova styling.
- No new components, no API changes for app code beyond the documented
  Radix→Base prop mappings (e.g. `asChild` → `render`).
- `alert.tsx` and `table.tsx` are untouched (no Radix imports).
- No Tauri/Rust or server changes.

## Anti-goals

- Look drift vs `main` (the rebuild's parity discipline applies).
- Silent behavior deltas: Base UI differences (e.g. menu interactions,
  focus management) must be **flagged** in the migration report and the
  final summary, never silently patched or ignored.

## Approaches considered

1. **Whole-project, one clean cut (chosen).** Flip the style once, migrate
   all live components in dependency order (leaf/shared first: button,
   label → separator, badge, progress, dropdown-menu → button-group),
   one commit per component, consumer sweep, dependency removal at the
   end. Chosen because the surface is 6 components and 1 consumer file;
   a decisive pass avoids a long mixed radix/base state.
2. **Strangler-fig (rejected).** `-base.tsx` copies + per-consumer
   repointing, style flip after the last component. The safe pattern for
   large apps; here it doubles the file churn for nothing.
3. **Defer (rejected).** Owner already decided to migrate.

## Decisions made

**User-decided:** whole-project mode; migrate now (this branch).

**My calls — flag any you want flipped:**
1. **`toggle.tsx` and `toggle-group.tsx` are deleted, not migrated.** Dead
   app-side since the Button Group change (19b9a12); migrating dead code
   contradicts the house ponytail rule. Deleting them also unblocks the
   `radix-ui` removal (they're radix-only files).
2. **Customization replay over `--overwrite` for `progress.tsx`** (the one
   wrapper we modified): three-way merge of our diff onto the base golden,
   per the skill; pristine wrappers use CLI `--overwrite`.
3. **The `.migration/` reports are committed** — they're the audit record
   the sdlc favors (git history is the record).
4. **Consumer sweep scope = every `asChild`/Radix-prop call site.** Known
   today: `SortMenu`'s `DropdownMenuTrigger asChild` → `render`. Full grep
   during the plan; the skill's `consumer-props.md` is the mapping source.
5. **Baseline first:** task 1 captures a harness screenshot baseline and a
   `shadcn info --json`/golden-pair diff classification (pristine vs
   customized) before anything changes.
6. **Procedure authority:** the installed
   `migrate-radix-to-base` skill (`.agents/skills/migrate-radix-to-base/`)
   governs mechanics — golden pairs, prop mappings, leftover sweep, hard
   rules (never touch cmdk/vaul/sonner/etc., `button.tsx` must use the
   real `@base-ui/react/button` primitive). This spec governs scope,
   parity, and process.

## Constraints

- pnpm workspace; dependency changes land in `apps/desktop` only.
- Branch per sdlc: already created (`feature/migrate-radix-to-base`); one
  commit per component; suite + `tsc` green per commit; full build at the
  end; `main` untouched until the finish hard stop.
- Dark-only token theme and the `-webkit-user-select` block are untouched.
- Behavior deltas flagged by the skill (e.g. menu close-on-click) are
  accepted as Base UI idiom ONLY if the harness check shows no user-facing
  regression on our two surfaces (sort menu; download interactions); any
  regression stops that component for a decision.

## Left to the builder

- Exact base-nova registry availability check + fallback (URL fetch).
- Per-component classification (pristine vs customized) via golden-pair
  diff — the known customization list (Progress) is a floor, not a ceiling.
- Consumer sweep inventory (grep `asChild` + Radix-only props) beyond
  SortMenu.
- Whether any existing test needs updating due to flagged behavior deltas
  (SortMenu's jsdom interaction path is the known risk) — updates are
  allowed only when the delta is real and flagged in that component's
  `.migration/` report.
- Task order within the dependency constraint; commit granularity.
