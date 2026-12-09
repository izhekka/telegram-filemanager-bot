# Desktop UI migration to shadcn/ui — Design

Date: 2026-12-09
Status: awaiting user approval (committed bbfe378)

## Intent

Move the desktop app's UI onto shadcn/ui (the open-source component
library, https://ui.shadcn.com) so that all current and future screens are
built from shadcn primitives styled with Tailwind. This is the first step
of adopting the library; later UI work builds on it. Scope is the desktop
app only (`apps/desktop`); the Next.js dashboard (`apps/server`) and all
bot/server logic are untouched.

## Why

- The current styling is leftover Vite/Tauri starter CSS (a single
  `App.css` with template cruft like `.logo.vite:hover`) with no real
  design behind it — there is nothing worth preserving visually.
- Hand-rolled CSS does not scale to the features planned for the desktop
  app; shadcn gives accessible, themeable components for free (light/dark,
  dialogs, toasts, etc.).

## Goals

- Tailwind CSS v4 wired into the Vite build (`@tailwindcss/vite` plugin).
- shadcn/ui initialized in `apps/desktop` (`npx shadcn@latest init`),
  including the `@/*` import alias it requires (add to `tsconfig.json`
  and `vite.config.ts`; Vite resolves the alias in dev/build/tests).
- All 6 existing UI components rebuilt on shadcn primitives, keeping
  their current layout, behavior, props, and Tauri wiring unchanged:
  - `FirstRunGate` (setup screen — button, card)
  - `SettingsScreen` (form — input, button, card)
  - `SearchBar` (input, button)
  - `MediaTypeFilter` (segmented control / toggle group)
  - `CatalogList` (table / list)
  - `QueuePanel` (list + status)
  - plus whatever `App.tsx` itself renders inline.
- Dark mode follows the OS via `prefers-color-scheme`, as today (no
  in-app toggle; shadcn's `.dark` class driven by the media query).
- `App.css` fully retired — zero global hand-rolled styles remain.
- Existing vitest tests keep passing, and the six rebuilt components get
  component tests (React Testing Library + jsdom as new devDependencies
  in `apps/desktop`), so the restyle is verified automatically. The
  Tauri IPC layer (`src/lib/tauri.ts`) is already mock-able (see the
  mock-runtime command dispatch test); tests assert behavior/props/Tauri
  wiring, not styling. No behavior changes to the app itself.

## Verification bar (decided by user)

- Component tests for all six rebuilt components (RTL + jsdom), mocking
  the Tauri IPC boundary like the existing command-dispatch test does.
- A manual smoke pass in `tauri dev` during the work, as a sanity check
  on real IPC and native dialogs.

## Non-goals

- No changes to `apps/server`, `packages/shared`, Tauri Rust code, or
  the catalog/queue data flow.
- No new features or layout redesign — this is a restyle on shadcn, not a
  UX rework. (Layout may shift slightly where shadcn's defaults differ;
  that is accepted.)
- No dashboard setup; it gets shadcn later when its screens are built.

## Anti-goals

- Pixel-perfect recreation of the current look. We chose to adopt
  shadcn's aesthetic rather than preserve the starter-template styling.

## Constraints

- React 19 + Vite 8 + TypeScript ~6 — all supported by current Tailwind
  v4 and shadcn tooling (shadcn registry is React 19-compatible).
- pnpm workspace monorepo; dependencies land in `apps/desktop` only.
- Windows/macOS/Linux desktop via Tauri; shadcn components are plain
  React + Tailwind, so no platform issues.

## Approaches considered

1. **Adopt shadcn's default look (chosen).** Rebuild each component with
   shadcn primitives under its default (New York, neutral) theme; tune
   later by editing CSS variables if wanted. Best value: the polish is
   the point of the migration; the old look has no design worth keeping.
2. **Preserve today's look, swap internals (rejected).** Theme shadcn to
   reproduce current colors. Spends effort preserving starter-template
   CSS and delivers almost none of the visual benefit the user wants.
3. **Component library from scratch (not considered seriously).** Tailwind
   without shadcn, or another library. Rejected: the user explicitly chose
   shadcn/ui.

## Decisions made (user + designer)

- **Look**: shadcn's default theme (New York style, neutral palette),
  OS-driven light/dark. (User picked "Option A"; default theme is the
  designer's call — trivially rethemeable via CSS variables later.)
- **Scope**: desktop app only.
- **Migration shape**: one focused effort, component by component, ending
  with `App.css` deleted and no transitional period longer than the task
  itself.
- **Verification**: component tests (RTL + jsdom) for the six rebuilt
  components; manual smoke pass in `tauri dev` as sanity check. (User
  picked component tests over the manual-only default.)

## Left to the builder

- Exact mapping of shadcn registry components to each existing component
  (e.g. `Command` vs plain `Input` for `SearchBar` if search grows
  autocomplete later — default to the simpler primitive for now).
- Tailwind class details and spacing polish during conversion.
- Order of component conversion in the implementation plan.
