# progress

2026-12-10 — golden pair via CLI + three-way merge (`git merge-file`, hand-
resolved) — migrated; the house `variant` customization survived; verdict:
clean with one flagged delta.

## Changed

- `src/components/ui/progress.tsx`: rebuilt on `@base-ui/react/progress`
  with the base-nova anatomy (Root → Track → Indicator, plus Label/Value
  parts kept from the golden). House customization preserved: `variant?:
  "default" | "success"` on the root (default `"default"`, `data-variant`
  attribute), drilled into the Indicator (`bg-success` on success, tw-merge
  drops the base `bg-primary`). Track carries the old 1px bar look
  (`h-1 w-full rounded-full bg-muted`). The manual `translateX` fill style
  is gone — Base UI drives the fill natively via inline `width` from the
  Root's value context. Leftover scan clean.
- `src/components/DownloadsPanel.test.tsx`: "progress bar scales
  bytes/total" asserted the old implementation detail
  (`style.transform === "translateX(-75%)"`); updated to the equivalent
  behavioral assertion (`style.width === "25%"`) — flagged delta below.

## Left alone

- `DownloadsPanel.tsx` consumer: `value` + `variant="success"` props
  unchanged.
- `ProgressLabel` / `ProgressValue` exports (golden parts, unused by the
  app) kept as owned registry source.

## Behavior changes

- **FLAGGED — fill mechanism:** radix wrapper set the fill via a manual
  `translateX(-X%)` transform; Base UI sets the indicator's inline `width`
  (and logical inset) from the Root's value. Identical visual result
  (bar fills by percent); DOM/style mechanics differ. Covered by the
  updated test.
- **FLAGGED — DOM structure:** the rendered tree gained the Track element
  between Root and Indicator (`data-slot="progress-track"`), and Root is
  now a `flex flex-wrap gap-3` wrapper rather than the bar itself. No
  consumer reads those internals; visual output unchanged (verified by
  suite + harness in Task 7).

## Verify by hand

- Start a download in the `?mock=1` harness: the green bar fills
  left-to-right to the right proportion and the track stays the 1px
  rounded gray bar.
