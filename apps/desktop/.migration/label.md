# label

2026-12-10 — golden pair via CLI (`shadcn add label --overwrite`) — migrated
to the Base registry's native `<label>` wrapper, verdict: clean.

## Changed

- `src/components/ui/label.tsx`: Radix `LabelPrimitive` import removed; the
  component is now a plain native `<label>` with the same nova classes.
  Leftover scan clean (`radix-ui|@radix-ui|IconPlaceholder` → 0 hits).

## Left alone

- `SettingsScreen.tsx` consumer unchanged — `htmlFor`/`id` association is
  native and unaffected.

## Behavior changes

- None visible: Radix Label's only extra behavior was grid/flexible
  sizing defaults we never used.

## Verify by hand

- Settings screen: click the "API base URL" / "API key" labels — the
  matching input must focus.
