# dropdown-menu

2026-12-10 — golden pair via CLI (`shadcn add dropdown-menu --overwrite`) +
consumer sweep in SortMenu — migrated to `@base-ui/react/menu`; verdict:
clean with flagged interaction-mechanics deltas. Owner decision applied:
menu closes on pick (Base default is open-on-select; `closeOnClick` set at
the call site per the parity bar — wrapper kept pristine).

## Changed

- `src/components/ui/dropdown-menu.tsx`: Radix `Menu` →
  `@base-ui/react/menu`; exports unchanged (all 15 names). IconPlaceholder
  resolved to lucide by the CLI (as before). Leftover scan clean.
- `src/components/SortMenu.tsx` (consumer):
  - `DropdownMenuTrigger asChild` → `render={<Button …/>}` (Base idiom;
    the only `asChild` in app code — repo-wide sweep now 0).
  - `closeOnClick` on every `DropdownMenuRadioItem` — preserves the
    Radix-era pick-closes-menu behavior (owner chose "keep" explicitly;
    Base default would leave it open).
- `src/components/SortMenu.test.tsx`: switched from `userEvent` to
  `fireEvent` and now ALSO pins close-on-pick (`aria-expanded` false after
  selecting). See flagged deltas.

## Left alone

- No cmdk/vaul/sonner present. Other app components don't use menus.

## Behavior changes

- **FLAGGED — menu stays open on select by default in Base UI.** Preserved
  old behavior via `closeOnClick` (owner decision).
- **FLAGGED — test mechanics:** `@testing-library/user-event` v14's full
  synthetic pointer sequence (pointerdown → pointerup → click) conflicts
  with Base UI's press handling in jsdom — the menu opens on the press and
  the trailing synthetic click registers as a toggle/outside interaction,
  leaving it closed. `fireEvent.click` (single click event) works. Real
  mouse users are unaffected (Base's press logic consumes its own
  sequence); this is an automation-only delta.
- **FLAGGED — automation note (live browser):** real trusted Playwright locator
  clicks drive the menu normally (open, stay open, pick closes — independently
  verified in the final review). My own `dom_cua` node-click tool failed only
  due to its coordinate mapping; keyboard (focus + ArrowDown/Enter) is the
  reliable fallback there. Product behavior unaffected.

## Verify by hand

- Sort menu: opens on click, arrow keys navigate, Enter picks and closes,
  trigger label updates, table re-sorts. Esc/outside-click closes without
  picking.
