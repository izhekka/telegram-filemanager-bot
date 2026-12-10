# shadcn/ui — how this app uses it

The footprint for building UI here. Follow it so every screen stays one
system. Workflow rules live in [sdlc.md](../../../docs/sdlc.md); scoping in
[ponytail.md](../../../docs/ponytail.md).

## The rules

1. **Registry first.** For any UI need, add the shadcn component with
   `pnpm exec shadcn add <name>` (run in `apps/desktop`) instead of
   hand-rolling HTML/CSS. The `.agents/skills/shadcn/` skill knows the CLI
   and component APIs — use it. Hand-rolling is only OK when no registry
   component fits (today: `PaneResizer`, because the registry Resizable is
   percentage-based and cannot do our px clamps or sliding collapse).
2. **Base UI, never Radix.** The registry style is `base-nova` and
   primitives come from `@base-ui/react`. Radix UI must not reappear:
   no `radix-ui`/`@radix-ui` imports, no radix dependencies, style stays
   `base-*`. Enforced by `src/radix-drift-guard.test.ts` on every test
   run. Base call-site idioms differ from Radix: `render={<Button />}`
   instead of `asChild`, and menus need explicit `closeOnClick` to close
   on select.
3. **`src/components/ui/` is owned source.** Editing generated components
   is the shadcn model: extend the component (add a variant, adjust a base
   class) instead of fighting it from the outside with className hacks.
   Keep edits small and in the file's own style. Example: `Progress` grew a
   `success` variant; `Alert` grew a `warning` variant; `Table`'s container
   dropped `overflow-x-auto` so the sticky header binds to our scrollport.
4. **Colors are tokens, nowhere else.** Raw color values live only in
   `src/index.css` (`:root` + `@theme inline`). App components use token
   utilities (`bg-shell`, `bg-card`, `bg-success`, `bg-dot-photo`) — never
   Tailwind palette literals (`bg-neutral-800`, `bg-emerald-500`). New
   colors = new tokens in `index.css`, then a token utility.
5. **Dark-only.** One palette on `:root`; `.dark` forced on the document
   root in `main.tsx`; `@custom-variant dark (&:is(.dark *))` in
   `index.css`. There is no light theme and no `prefers-color-scheme`
   logic; `dark:` variants are the normal way to write dark-mode values.
6. **Never touch** the unlayered `-webkit-user-select` block at the bottom
   of `index.css` (WKWebView needs it; Lightning CSS does not prefix).
7. **Tooltips are native `title=`** — no Tooltip component.
8. **Select nothing:** the app is `user-select: none` app-wide; only
   `input`/`textarea` opt into text selection.

## Conventions

**Compact density.** `text-xs` tables, `h-6`/`h-7` controls (`size="xs"` /
`size="sm"` buttons), `size-3.5` lucide icons, tight paddings (`px-2 py-1`
table cells). Roomier `text-sm`/`h-8` only in forms (Settings).

**Pane layout.** Window background is `bg-shell` with `p-1`; each pane is a
`rounded-lg bg-card` card; pane headers are a **fixed shared `h-11`**
(`border-b border-border/50 px-3`) — identical across panes, never
content-derived; pane content sits in `px-3 pt-4`.

**Geometry.** `rounded-lg` is the app radius (10px — `--radius` 0.625rem).
Resizer gutters are 4px wide; pane width clamps: sidebar 120–400px,
downloads 240–560px; the sliding collapse disables the width transition
while dragging. Hairlines: `border-border/50` for row separators,
`border-border` for header separators.

## Component map — what to reach for

| Need | Component | House pattern |
|------|-----------|---------------|
| Data table | `Table` primitives | `FileTable.tsx`: sticky header (`sticky top-0 z-10 bg-card`), right-stuck action column, `hover:bg-accent/50` rows, `border-border/50` hairlines |
| Connected button bar / segmented single-select | `ButtonGroup` + outline `Button`s | `MediaTypeFilter.tsx`: one connected bar (group collapses inner borders/rounding); active = `aria-pressed` + `bg-muted dark:bg-muted`; clicking the active segment clears |
| Dropdown choice | `DropdownMenu` | `SortMenu.tsx`: ghost `Button` trigger showing current value, `DropdownMenuRadioGroup` for exclusive choices |
| Settings form | `Card` + `Label` + `Input` + `Button` | `SettingsScreen.tsx` |
| Status banner | `Alert` with variant | compact banner via className overrides (`rounded-md px-2 py-1 text-xs`) |
| Progress | `Progress` with variant | `DownloadsPanel.tsx` (`variant="success"`) |
| Media/legend dots | `bg-dot-*` token utilities | `lib/mediaTypeColors.ts` maps keys → `bg-dot-<type>`; unknown keys → `bg-dot-other` |
| Sidebar server tree | ghost rows + `bg-selected` pill | `AppSidebar.tsx`: status circle doubles as the row icon (`size-2.5`), server labels dim (`text-muted-foreground`), group rows brighter; rows are `text-sm` `rounded-lg` (owner-directed ZCode-projects density — exception to compact `text-xs`); hover reveal = `opacity-0 group-hover:opacity-100`; row click toggles expansion, no persistent server pill — the selected chat's `bg-selected` pill is the only sticky highlight |
| Icons | lucide-react | `size-3.5` inside compact buttons |

## Verification

`pnpm test` + `pnpm exec tsc --noEmit` green before any commit (tests
assert behavior and wiring, not styling); `pnpm build` at the end.
Visual state is verified in the dev-only mock harness: `pnpm dev`, open
`http://localhost:1420/?mock=1` (seeded catalog, fake download events,
`window.__mockEmit` from the console), screenshot before/after — unapproved
look drift is a defect.
