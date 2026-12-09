# badge

2026-12-10 — golden pair via CLI (`shadcn add badge --overwrite`) —
migrated, verdict: clean.

## Changed

- `src/components/ui/badge.tsx`: Radix `Slot` import removed (Base shape —
  plain span with `render`-style composition if needed). Leftover scan
  clean.

## Left alone

- `SettingsScreen.tsx` consumer unchanged (plain `<Badge>` usage, no
  `asChild`).

## Behavior changes

- `asChild` no longer part of Badge props; no app call site used it.

## Verify by hand

- Settings screen test-connection ✓ / ✗ badges render identically.
