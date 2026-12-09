# Native shadcn/ui rebuild — same look, component-native — Design

Date: 2026-12-10
Branch: `feature/native-shadcn-ui` (off `main` @ 3ebef68)
Status: builder check done (one round, folded in); awaiting user approval

## Intent

Rebuild the desktop app's hand-rolled UI chrome on native shadcn/ui registry
components, with every color flowing through the theme token system — while
keeping the approved ZCode-pane / Supabase-table dark look pixel-for-pixel.
The output must be visually indistinguishable from today's `main` (dark),
with "native shadcn" and "our coloring" both literally true.

## Why

The shadcn migration (fcab8f0) was genuine: `components/ui/*` are stock
radix-nova primitives, used correctly where they exist (Button, Card, Input,
Label, Badge, ToggleGroup, Progress). The bad pre-fix look came from that
first pass assembling them in a default stacked layout. The redesign session
(3ebef68) then fixed the look by hand-rolling the app chrome with raw divs +
Tailwind, which left:

- **Registry bypass where equivalents exist**: `FileTable` is a raw `<table>`
  (shadcn `Table` unused), the sort control is a click-cycle button (native
  idiom: `DropdownMenu`), the flood banner is a raw div (`Alert`), the media
  filter pills override `ToggleGroupItem` with `rounded-full` per item.
- **Off-token color, defeating the theme system**: window shell hardcodes
  `bg-neutral-800`; download progress uses raw `bg-emerald-500` via a
  `[&>div]` child-selector hack; the flood banner is raw `bg-amber-950/40
  text-amber-200`; the resizer tints raw `bg-sky-500/*`; the 8 media-type
  dots are palette literals in a TS map (`mediaTypeColors.ts`).
- **Silently broken light mode**: the hardcoded dark shell means an
  OS-light user gets a dark-gray window frame around white cards.
- **Hand-rolled a11y**: `PaneResizer` is mouse-only (no focus, no arrow
  keys); the sort cycle button is undiscoverable.

## Goals

1. **Registry-native where a registry component fits**:
   - `FileTable` → shadcn `Table` primitives (sticky header + right-stuck
     action column preserved via className on the primitives).
   - Sort control → `DropdownMenu` (radio items: Default/Name/Size/Date),
     trigger keeps the current ghost `Button` look with ArrowUpDown icon.
   - Flood banner → shadcn `Alert` with a custom `warning` variant.
2. **All color through tokens in `index.css`** (no palette literals in app
   components; `index.css` is the only place raw oklch values live):
   - Window shell `bg-neutral-800` → `bg-shell`, backed by a new `--shell`
     token = `oklch(0.269 0 0)` (verified against installed
     tailwindcss@4.3.5 `theme.css`, the value `bg-neutral-800` renders on
     main today). **Not** `--background`, which stays at `oklch(0.145 0 0)`
     so the body / Settings / first-run backdrop is untouched.
   - New `--success` token; `ui/progress.tsx` gains a `success` variant
     (registry components are owned source — editing them is the shadcn
     model). Replaces the `[&>div]:bg-emerald-500` hack.
   - New `--warning` / `--warning-foreground` tokens backing the Alert
     variant, matching today's amber values.
   - Media dots: 8 `--color-dot-*` `@theme` tokens; `mediaTypeColors.ts`
     returns `bg-dot-photo` etc. (also fixes the Tailwind v4 scanner
     fragility noted in that file).
3. **Dark-only theme**: single palette on `:root`, forced via `class="dark"`
   on the document root + `@custom-variant dark`. The light-mode block is
   deleted (it is already broken; see Decisions).
4. **A11y upgrades where we touch things**: resizer focusable + arrow-key
   resize (see Decisions), sort via menu, table semantics via `Table`.
5. **Visual parity**: the owner judges the result against the reference
   screenshots and current `main`, except exactly two permitted visible
   deviations (listed under Decisions: resizer tint, sort menu surface).
   Everything else is a no-op by construction (token values match the
   palette literals they replace; `--background` is untouched).
6. **Suite stays green**: all 52 vitest tests pass (updated where behavior
   legitimately changed, e.g. dot class names); `tsc` clean.

## Verification bar

- `vitest` + `tsc` after every task; suite green at the end.
- A dev-only mock harness (`?mock=1` in Vite dev) so the main UI renders
  in a plain browser with a seeded catalog and fake download events —
  enabling screenshot verification of each task during the dev cycle.
  **Built first, before any visual change**: the harness render at that
  point *is* the baseline (it renders main's look unchanged), so baseline
  screenshots need no commits on `main`. The owner's ZCode/Supabase
  reference crops stay external aids for the final judgment; the parity
  target for this work is the harness baseline plus current `main`.
  The manual `tauri dev` checklist remains the owner's final gate, per
  established workflow; `.dmg` builds fail in this environment.
- Final owner pass in `tauri dev` before merge.

## Non-goals

- No layout or visual redesign — the look is fixed and approved.
- No shadcn app-shell idioms (`Sidebar` component etc.) — approach B,
  rejected in conversation.
- No new features or behavior beyond the flagged UI idioms (sort menu).
- No persistence changes (pane widths stay in-memory state).
- `apps/server`, dashboard, `packages/shared`, and Tauri Rust code
  untouched (mock harness touches only Vite dev entry path).

## Anti-goals

- Look drift from the approved screenshots.
- Raw palette classes or child-selector color hacks returning anywhere
  outside `index.css`.
- Breaking the tuned interactions: pane px clamps (sidebar 120–400,
  downloads 240–560), sliding collapse (transition-off while dragging),
  fixed shared `h-11` pane headers, `select-none` + `-webkit-user-select`
  webview rules (Lightning CSS does not prefix these).

## Constraints

- Tailwind v4.3, shadcn v4.24 registry (`components.json` style
  "radix-nova"), React 19, pnpm workspace (`apps/desktop` only).
- Registry components are added via `shadcn` CLI and then owned as source;
  editing `ui/*.tsx` to add variants is sanctioned and expected.
- Tauri macOS WKWebView: the unlayered `-webkit-user-select` block in
  `index.css` must survive untouched.
- Approved geometry: pane cards `rounded-[10px]` (== `var(--radius)` =
  10px → becomes `rounded-lg`), 4px resizer gutters.

## Approaches considered

1. **Same look, native components (chosen — user picked "option a").**
   Keep the ZCode/Supabase design pixel-for-pixel; rebuild hand-rolled
   parts on registry primitives; move every off-token color into CSS
   variables. Most work of the three, but the only one where "native
   shadcn" and "our coloring" are both literally true.
2. **shadcn app idioms (rejected).** Also adopt the opinionated `Sidebar`
   component and app-shell patterns. Its collapse/header structure fights
   the owner-directed pane design; the look would drift and need
   re-approval.
3. **Stock look, our palette (rejected).** Theme shadcn defaults and drop
   the custom chrome. Fastest, but discards the design the owner spent the
   fixing session approving.

### Sub-decision — the pane resizer

- **shadcn `Resizable` (rejected).** react-resizable-panels is
  percentage-only — it cannot express the owner-tuned px clamps (120–400 /
  240–560) without runtime %-conversion hacks — and has no width animation
  for the approved sliding collapse. We would fight the library with more
  overrides than the 60 lines it replaces.
- **Keep `PaneResizer`, tokenize + keyboard (chosen).** The interaction is
  approved and tested; changes: focusable separator with arrow-key resize
  (±8px steps, respecting the same clamps), and hover/drag tints move from
  raw `bg-sky-500/*` to tokens.

## Decisions made

**User-decided (in conversation):**
- Approach A overall; sort control becomes a `DropdownMenu`.

**Permitted visible deviations (the complete list the owner judges
against — everything else must be visually identical to main):**
1. Resizer gutter tint: `bg-sky-500/40`-family hover/drag blue → neutral
   gray tokens. (ZCode-consistent; the blue was our invention, not from
   the reference screenshots.)
2. Sort control: clicking opens a `DropdownMenu` (radio items) instead of
   cycling modes on click. The trigger keeps today's ghost-Button look;
   the menu panel itself is a new, shadcn-styled surface.
3. Dark-only (below): for an OS-light user the app goes from broken-light
   to correct dark. Invisible to the owner's dark setup.

**My calls — flag any you want flipped:**
1. **Dark-only, without repurposing `--background`.** `:root` holds the
   current dark palette directly (today's dark media-query values); the
   light block is deleted; dark forced via `.dark` class on the document
   root + `@custom-variant dark` so registry components' `dark:` variants
   stay correct regardless of OS setting. A dedicated `--shell` token
   (`oklch(0.269 0 0)`) carries the window gray instead of raising
   `--background` — that keeps `body`, the Settings screen, and the
   first-run backdrop pixel-identical to today (builder-check finding:
   repurposing `--background` would have silently lightened those and
   inverted the Settings card contrast).
2. **Success/warning tokens** (`--success`, `--warning`,
   `--warning-foreground`) with `ui/progress.tsx` and `ui/alert.tsx`
   variants. Values match today's emerald/amber.
3. **Media dots as `@theme` tokens** (`--color-dot-photo` … `sticker` +
   neutral fallback), values = today's `-400` palette shades.
4. **`rounded-[10px]` → `rounded-lg`** (identical computed value, tokenized).
5. **Mock harness is dev-only** (`?mock=1` search param in Vite; zero
   production/import-map impact in Tauri builds), built as the first task
   so it doubles as the baseline renderer.
6. **No Tooltip component** — native `title=` stays (desktop feel, smaller
   diff).
7. **`SearchBar`, `AppSidebar`, `FilterBar`, `SettingsScreen`,
   `FirstRunGate` unchanged** — already native and token-clean (only the
   pill `rounded-full` overrides in `MediaTypeFilter` stay, as the
   approved look overrides shape, not color).

## Parts inventory

| Part | Change |
|------|--------|
| `index.css` | Single dark palette on `:root`; `--background` unchanged (0.145); new `--shell` token (0.269); success/warning/dot tokens; `@custom-variant dark`; `-webkit-user-select` block untouched |
| `App.tsx` | `bg-neutral-800` → `bg-shell`; sort Button → DropdownMenu trigger + radio items |
| `FileTable.tsx` | Raw table → `Table`/`TableHeader`/`TableHead`/`TableBody`/`TableRow`/`TableCell`, sticky + hairline classNames preserved |
| `DownloadsPanel.tsx` | `[&>div]:bg-emerald-500` → Progress `success` variant; flood div → `Alert` warning variant |
| `PaneResizer.tsx` | Token tints; focusable + arrow-key resize |
| `mediaTypeColors.ts` | Palette literals → `bg-dot-*` token classes |
| `MediaTypeFilter.tsx` | Dot classes now token-backed; shape overrides stay |
| `DownloadsAside.tsx` | `rounded-[10px]` → `rounded-lg` |
| `main.tsx` (+ new `mocks/`) | `.dark` class on root; `?mock=1` mock harness |
| CLI adds | `table`, `alert`, `dropdown-menu` |
| Unchanged | `SearchBar`, `AppSidebar`, `FilterBar`, `SettingsScreen`, `FirstRunGate`, `ui/{button,input,label,badge,card,toggle,toggle-group,progress-stock}` |

## Left to the builder

- Exact `Table` primitive mapping for the sticky header and right-stuck
  action column (className on primitives; keep `scope="col"` and
  `whitespace-nowrap` handling).
- DropdownMenu details: trigger label shows current mode (as today), radio
  group state, closing behavior; App-level test strategy (App has no test
  file today — minimal new test or rely on tsc + visual verification).
- Alert `warning` variant oklch values matching `bg-amber-950/40` +
  `text-amber-200`; Progress `success` value matching `bg-emerald-500`.
- Mock harness shape (search-param conditional in `main.tsx`, seeded
  catalog module, fake `download://*` event emitter).
- Which existing tests need updating (FileTable, MediaTypeFilter/dot
  classes, DownloadsPanel flood) vs additions (PaneResizer keyboard);
  keep the suite green.
- Task ordering in the implementation plan.
