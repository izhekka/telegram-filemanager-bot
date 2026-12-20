# project — Radix UI → Base UI migration summary

2026-12-10 — whole-project golden-pair migration per the
`migrate-radix-to-base` skill; spec
`docs/superpowers/specs/2026-12-10-radix-to-base-migration-design.md`
(git-ignored, kept local).

## Dependency swap

- Added `@base-ui/react@1.9.0` (manual `pnpm add` — the CLI's `add
  --overwrite` rewrites imports but does not install the base package).
- Removed `radix-ui@^1.8.4` after the last wrapper migrated. Lockfile
  verified 0 radix entries; `grep -rn "radix-ui|@radix-ui" src/ package.json`
  → 0 hits.
- `components.json` style flipped `radix-nova` → `base-nova` before the
  component adds; `shadcn info` reads `base: base`.

## Wrappers migrated (7)

button (real `@base-ui/react/button` primitive), label (native `<label>`),
separator, badge, progress (three-way merge — house `variant` preserved),
dropdown-menu (`@base-ui/react/menu`), button-group (`merge-props` +
`use-render`). Dead radix-only files DELETED instead of migrating:
`toggle.tsx`, `toggle-group.tsx` (unused since the Button Group change).

## App-code sweep summary

- Single consumer break: `SortMenu.tsx` — `DropdownMenuTrigger asChild` →
  `render={<Button/>}`; `closeOnClick` on radio items preserving pick-
  closes-menu (owner decision "keep"; Base default is keep-open).
- Repo-wide `asChild` sweep post-migration: 0 hits in app code.
- `DownloadsPanel.test.tsx` fill assertion updated
  (`translateX` → native `width`) — flagged in progress.md.

## Final build result

`pnpm test` 62/62 · `tsc --noEmit` clean · `pnpm build` clean. Harness
parity screenshots (main view / sort menu / download with green bar)
compared against pre-migration baselines: no visible differences.

## Status

**0 wrappers remain on Radix.**
