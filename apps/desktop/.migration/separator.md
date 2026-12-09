# separator

2026-12-10 — golden pair via CLI (`shadcn add separator --overwrite`) —
migrated, verdict: clean.

## Changed

- `src/components/ui/separator.tsx`: Radix `SeparatorPrimitive` import replaced by the Base registry's
  `@base-ui/react/separator` primitive. Leftover scan clean (`radix-ui|@radix-ui|IconPlaceholder` → 0).

## Left alone

- `button-group.tsx` still imports `@/components/ui/separator` — path
  unchanged; that file migrates in its own task.

## Behavior changes

- None (decorative element).

## Verify by hand

- Button Group dividers (unused visually today — MediaTypeFilter joins via
  borders), nothing to click.
