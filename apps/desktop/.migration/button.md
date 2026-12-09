# button

2026-12-10 — golden pair via CLI (`shadcn add button --overwrite` after
flipping style to base-nova) — migrated to the real `@base-ui/react/button`
primitive, verdict: clean.

## Changed

- `src/components/ui/button.tsx`: `import { Slot } from "radix-ui"` →
  `import { Button as ButtonPrimitive } from "@base-ui/react/button"`; the
  wrapper now spreads `ButtonPrimitive.Props` (Base `render` replaces
  Radix `asChild`); `asChild` prop removed from the wrapper. cva variant /
  size tables byte-identical to the radix-nova file. Leftover scan clean:
  `grep -n "radix-ui\|@radix-ui\|IconPlaceholder"` → 0 hits.
- `package.json` / lockfile: `@base-ui/react@1.9.0` added (CLI did not
  install it itself — manual `pnpm add`, per the skill's preflight rule).

## Left alone

- No cmdk/vaul/sonner/input-otp/react-day-picker/recharts in this repo
  (intentionally absent). `alert.tsx` / `table.tsx` have no Radix imports —
  out of scope by design.

## Behavior changes

- `asChild` is gone from `Button` props. No app call site used `Button
  asChild` (verified by grep during planning; the only `asChild` in app
  code is on `DropdownMenuTrigger`, migrated in the dropdown-menu task).

## Verify by hand

- Buttons across the app still render/disable/hover identically: filter
  bar pane toggles, media filter segments (pressed fill), sort trigger,
  Settings buttons, download row icons. One minute in the `?mock=1`
  harness.
