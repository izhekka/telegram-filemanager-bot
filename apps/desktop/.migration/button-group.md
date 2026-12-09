# button-group

2026-12-10 — golden pair via CLI (`shadcn add button-group --overwrite`) —
migrated to `@base-ui/react/merge-props` + `@base-ui/react/use-render`
(replacing Radix `Slot`); verdict: clean.

## Changed

- `src/components/ui/button-group.tsx`: Radix `Slot` import →
  `@base-ui/react/merge-props` + `@base-ui/react/use-render`. `Separator`
  import path unchanged (`@/components/ui/separator` — migrated in Task 3;
  CLI noted it as already identical to the base golden). Leftover scan
  clean.

## Left alone

- `MediaTypeFilter.tsx` consumer unchanged — `<ButtonGroup>` + outline
  `Button`s API is identical.

## Behavior changes

- None flagged (composition-only component; selection lives on the
  Buttons).

## Verify by hand

- Media filter renders as one connected bar (rounded outer ends, square
  inner edges), active segment pressed fill, click toggles filter.
