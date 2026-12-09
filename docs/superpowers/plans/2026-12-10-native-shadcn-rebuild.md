# Native shadcn/ui rebuild Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the desktop app's hand-rolled UI chrome on native shadcn/ui registry components with every color flowing through theme tokens, visually identical to `main` except the two approved deviations (resizer tint, sort dropdown).

**Architecture:** A dev-only mock harness renders the app in a plain browser as the parity baseline; then the theme is collapsed to a single dark-only token palette (new `--shell`, `--success`, `--warning`, `--dot-*` tokens); then each hand-rolled part is rebuilt on registry primitives (`Table`, `Alert`, `DropdownMenu`) or re-tokened (`Progress`, `PaneResizer`, media dots).

**Tech Stack:** React 19, Vite 8, TypeScript, Tailwind CSS v4.3.5, shadcn v4.24 registry (style `radix-nova`), radix-ui, vitest + RTL + user-event, Tauri 2 (`@tauri-apps/api` 2.13).

**Spec:** `docs/superpowers/specs/2026-12-10-native-shadcn-rebuild-design.md` (executors read both; the spec's Decisions and permitted-deviations list are binding).

## Global Constraints

- Branch: `feature/native-shadcn-ui`. All work lands there; `main` untouched.
- NEVER modify the unlayered `html, body { -webkit-user-select: ... }` block at the bottom of `apps/desktop/src/index.css` (WKWebView requirement; Lightning CSS does not prefix).
- All raw oklch values live ONLY in `apps/desktop/src/index.css` (`:root` / `@theme`). No palette literals (`bg-neutral-800`, `bg-emerald-500`, `bg-amber-*`, `bg-sky-500`) in app components after Task 8's sweep.
- Registry components under `src/components/ui/` are owned source — editing them is sanctioned, but only the edits these tasks specify.
- Do not change component props, data flow, or Tauri wiring, except: `Progress` gains a `variant` prop, and the sort control is extracted into `SortMenu.tsx`.
- Dark-only: after Task 2, no `prefers-color-scheme` media query remains in `index.css`; dark is forced via `.dark` on the document root.
- Tests run from `apps/desktop`: `pnpm test` (vitest run). Suite (52 tests today) must be green after every task. Final task runs `pnpm build` (tsc + vite build).
- Tailwind v4 scanner picks up class names from string literals in `.ts` — the exact pinned class names below must be used verbatim so utilities get generated.
- Approved interactions stay intact: pane px clamps (sidebar 120–400, downloads 240–560), sliding collapse (transition off while dragging), fixed shared `h-11` pane headers, `rounded-[10px]` geometry (== `rounded-lg`, `--radius` = 0.625rem).

## Review Focus

1. **OS-light machine launches the app** → must render the dark theme (not a white-card-in-dark-frame mess). Pinned in Task 2 by a harness render with DevTools color-scheme forced to light (visual check; jsdom cannot emulate media queries).
2. **Server returns an unknown `media_type`** (new type deployed server-side) → dot falls back to a neutral gray dot, nothing crashes. Pinned by Task 3's `mediaTypeDotClass("holographic") === "bg-dot-other"` test.
3. **Downloads listeners unmount cleanly** (switching to Settings unmounts `DownloadsPanel`; its `listen()` promises may resolve after unmount) → `unlisten` must work without error. Pinned by Task 1's mock-runtime unlisten test; production wiring unchanged.
4. **Small window height** → the table header stays sticky over scrolled rows; the action column stays right-stuck. Pinned by Task 4's harness visual check (jsdom does no layout, so this is a browser check, not a unit test).
5. **Arrow-key resize beyond the tuned clamps** → parent clamp keeps sidebar 120–400 px and downloads 240–560 px. Pinned by Task 7's keyboard test (asserts ±8 px deltas; the clamp itself is existing parent logic, exercised again in the Task 8 harness pass).

---

### Task 1: Dev-only mock harness (`?mock=1`)

**Files:**
- Create: `apps/desktop/src/mocks/mockRuntime.ts`
- Create: `apps/desktop/src/mocks/mockRuntime.test.ts`
- Modify: `apps/desktop/src/main.tsx`

**Interfaces:**
- Consumes: `CatalogRow` shape from `src/catalog.ts`; command names from `src/lib/tauri.ts` (`load_catalog`, `enqueue_download`, `save_settings`, `get_settings_view`, `test_connection`, `connect_engine`, `pause_download`, `resume_download`, `cancel_download`, `reveal_in_folder`, `open_file`) plus `plugin:event|listen`, `plugin:event|unlisten`, `plugin:dialog|open`.
- Produces: `installMockRuntime(): void` (synchronous, idempotent) and `mockEmit(event: string, payload: unknown): void` from `src/mocks/mockRuntime.ts`. Later tasks consume the harness only as a running dev server (`pnpm dev`, open `http://localhost:1420/?mock=1`).

- [ ] **Step 1: Write the failing test** — `src/mocks/mockRuntime.test.ts`:

```ts
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { MEDIA_TYPES } from "@tgarchive/shared";
import { installMockRuntime, mockEmit } from "./mockRuntime";

installMockRuntime();

test("load_catalog returns 12 seeded rows covering all 8 media types", async () => {
  const rows = await invoke("load_catalog", { params: {} });
  expect(rows).toHaveLength(12);
  expect(new Set(rows.map((r: any) => r.row.media_type))).toEqual(new Set(MEDIA_TYPES));
});

test("load_catalog filters by media_type", async () => {
  const rows = await invoke("load_catalog", { params: { media_type: "photo" } });
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r: any) => r.row.media_type === "photo")).toBe(true);
});

test("listen + mockEmit delivers the payload; unlisten stops delivery", async () => {
  const seen: any[] = [];
  const un = await listen("download://progress", (e) => seen.push(e.payload));
  mockEmit("download://progress", { id: "x", bytes: 5 });
  expect(seen).toEqual([{ id: "x", bytes: 5 }]);
  await un();
  mockEmit("download://progress", { id: "x", bytes: 9 });
  expect(seen).toEqual([{ id: "x", bytes: 5 }]);
});

test("unknown command rejects", async () => {
  await expect(invoke("nope")).rejects.toThrow("nope");
});
```

- [ ] **Step 2: Run it to verify it fails** — `cd apps/desktop && pnpm exec vitest run src/mocks/mockRuntime.test.ts`
  Expected: FAIL (module `./mockRuntime` does not exist).

- [ ] **Step 3: Implement `src/mocks/mockRuntime.ts`**

Approach: install a `window.__TAURI_INTERNALS__` shim (`invoke`, `transformCallback`, `unregisterCallback`, `convertFileSrc`) — verified against installed `@tauri-apps/api@2.13.0`: `core.js:341` routes `invoke` through `window.__TAURI_INTERNALS__.invoke(cmd, args, options)`; `event.js:139` registers via `invoke('plugin:event|listen', { event, target, handler: transformCallback(handler) })`. So:

- `transformCallback(cb)` stores `cb` under a numeric id and returns it; `unregisterCallback(id)` deletes.
- `invoke` switch: `plugin:event|listen` → register `args.handler` in a `Map<eventName, Set<callbackId>>`, resolve a numeric id; `plugin:event|unlisten` → remove; `plugin:dialog|open` → `"/Users/demo/Downloads"`; `get_settings_view` → `{ configured: true, api_base_url: "https://mock.local" }`; `save_settings` / `test_connection` / `connect_engine` / `pause_download` / `resume_download` / `reveal_in_folder` / `open_file` → resolve; `load_catalog` → filtered seed (below); `enqueue_download` → resolve `"mock-<n>"` and start a fake progress run; `cancel_download` → cancel that run's timers; default → reject `Error(\`mock runtime: unhandled command ${cmd}\`)`.
- Seed: `MOCK_CATALOG` — exactly 12 `CatalogRow` objects covering all 8 `MEDIA_TYPES` entries, realistic names (`beach-sunset.jpg`, `report.pdf`, `clip.mp4`, …), sizes 1 KiB–500 MiB, `message_date` spread over 2025–2026. Filter: `media_type` exact match; `q` case-insensitive substring on `file_name`/`file_unique_id`.
- Fake download run for `enqueue_download`: 10 progress ticks (`download://progress`, bytes 10%→100% of the row's size) every 300 ms, then one `download://done` with `path: "/Users/demo/Downloads/<file_name>"`; keep timer ids so `cancel_download` clears them. Emit via the same dispatch `mockEmit` uses.
- `mockEmit(event, payload)` calls every callback registered for `event` with `{ event, id: 0, payload }`.

- [ ] **Step 4: Wire `main.tsx`** — static import, conditional synchronous install BEFORE `createRoot(...).render(...)` (synchronous, so no race with `FirstRunGate`'s mount-time `get_settings_view`):

```tsx
import { installMockRuntime } from "./mocks/mockRuntime";

if (new URLSearchParams(window.location.search).has("mock")) {
  installMockRuntime();
}
```

(Static import on purpose: a dynamic import would race the first mount-time invoke. The module is inert in Tauri builds — the search param never matches.)

- [ ] **Step 5: Run the harness** — `cd apps/desktop && pnpm dev`, open `http://localhost:1420/?mock=1` in a browser: the full main UI renders with 12 catalog rows, search/filter/sort work, clicking Download animates a fake download into the right pane. Save a screenshot as the **parity baseline** (this renders `main`'s look unchanged). Close the server.
- [ ] **Step 6: Full suite** — `pnpm test` → all green (52 + 4 new).
- [ ] **Step 7: Commit** — `git add src/mocks src/main.tsx && git commit -m "feat(desktop): dev-only ?mock=1 harness (seeded catalog, fake download events)"`

### Task 2: Dark-only theme foundation

**Files:**
- Modify: `apps/desktop/src/index.css`
- Modify: `apps/desktop/src/main.tsx` (one line)

**Interfaces:**
- Consumes: nothing from Task 1 (test-only dependency: suite stays green).
- Produces: token utilities consumed by Tasks 3–5, pinned verbatim: `bg-shell`, `bg-success`, `bg-warning/40`, `text-warning-foreground`, `bg-dot-photo`, `bg-dot-document`, `bg-dot-video`, `bg-dot-audio`, `bg-dot-voice`, `bg-dot-video-note`, `bg-dot-animation`, `bg-dot-sticker`, `bg-dot-other`. Also `@custom-variant dark (&:is(.dark *));` right after the `@import` lines, and the `.dark` class set on `document.documentElement` in `main.tsx`.

- [ ] **Step 1: Edit `index.css`**
  - Add after the imports: `@custom-variant dark (&:is(.dark *));`
  - Replace the `:root` light-palette values with the values from the current `@media (prefers-color-scheme: dark)` block, verbatim (e.g. `--background: oklch(0.145 0 0)`, `--card: oklch(0.205 0 0)`, `--border: oklch(1 0 0 / 10%)`, `--input: oklch(1 0 0 / 15%)`, …), then DELETE the entire media-query block.
  - Append to `:root` (values verified against installed `tailwindcss@4.3.5/theme.css` — these equal the palette literals they replace):

```css
    --shell: oklch(0.269 0 0);              /* == neutral-800 (window gray) */
    --success: oklch(0.696 0.17 162.48);    /* == emerald-500 */
    --warning: oklch(0.279 0.077 45.635);   /* == amber-950 */
    --warning-foreground: oklch(0.924 0.12 95.746); /* == amber-200 */
    --dot-photo: oklch(0.765 0.177 163.223);     /* emerald-400 */
    --dot-document: oklch(0.707 0.165 254.624);  /* blue-400 */
    --dot-video: oklch(0.702 0.183 293.541);     /* violet-400 */
    --dot-audio: oklch(0.746 0.16 232.661);      /* sky-400 */
    --dot-voice: oklch(0.828 0.189 84.429);      /* amber-400 */
    --dot-video-note: oklch(0.75 0.183 55.934);  /* orange-400 */
    --dot-animation: oklch(0.718 0.202 349.761); /* pink-400 */
    --dot-sticker: oklch(0.852 0.199 91.936);    /* yellow-400 */
    --dot-other: oklch(0.708 0 0);               /* neutral-400 fallback */
```

  - Append to the `@theme inline` block (keep alphabetical placement style of the file):

```css
    --color-shell: var(--shell);
    --color-success: var(--success);
    --color-warning: var(--warning);
    --color-warning-foreground: var(--warning-foreground);
    --color-dot-photo: var(--dot-photo);
    --color-dot-document: var(--dot-document);
    --color-dot-video: var(--dot-video);
    --color-dot-audio: var(--dot-audio);
    --color-dot-voice: var(--dot-voice);
    --color-dot-video-note: var(--dot-video-note);
    --color-dot-animation: var(--dot-animation);
    --color-dot-sticker: var(--dot-sticker);
    --color-dot-other: var(--dot-other);
```

  - Do NOT touch the `@layer base` block or the `-webkit-user-select` block.
- [ ] **Step 2: `main.tsx`** — add `document.documentElement.classList.add("dark");` immediately after the imports (before render).
- [ ] **Step 3: Verify suite + tsc** — `cd apps/desktop && pnpm test && pnpm exec tsc --noEmit` → green.
- [ ] **Step 4: Verify visually, including Review Focus #1** — `pnpm dev`, open `?mock=1`; the app renders identically to the Task 1 baseline on a dark-scheme machine. Then force light: DevTools → Rendering → Emulate `prefers-color-scheme: light` → reload → the app must still render the same dark theme (not a white frame). Close the server.
- [ ] **Step 5: Commit** — `git commit -am "feat(desktop): dark-only token theme (shell/success/warning/dot tokens, forced .dark)"`

### Task 3: Token consumers — shell color, radius, media dots

**Files:**
- Modify: `apps/desktop/src/App.tsx` (line 108: shell div; line 123: pane card)
- Modify: `apps/desktop/src/components/DownloadsAside.tsx` (line 21: `rounded-[10px]`)
- Modify: `apps/desktop/src/lib/mediaTypeColors.ts`
- Test: `apps/desktop/src/lib/mediaTypeColors.test.ts`, `apps/desktop/src/components/FileTable.test.tsx` (one selector)

**Interfaces:**
- Consumes: `bg-shell`, `bg-dot-*` utilities from Task 2.
- Produces: `MEDIA_TYPE_DOTS` values are the pinned `bg-dot-*` classes; `mediaTypeDotClass(type: string): string` fallback is `"bg-dot-other"`.

- [ ] **Step 1: Write the failing tests** — update `mediaTypeColors.test.ts`:

```ts
test("photo maps to its dot token", () => {
  expect(MEDIA_TYPE_DOTS.photo).toBe("bg-dot-photo");
});

test("unknown media type falls back to the neutral dot", () => {
  expect(mediaTypeDotClass("holographic")).toBe("bg-dot-other");
});
```

(keep the existing "every MEDIA_TYPES entry has a bg- dot class" test), and in `FileTable.test.tsx` change the dot selector `span.bg-emerald-400` → `span.bg-dot-photo`.
- [ ] **Step 2: Run to verify they fail** — `pnpm exec vitest run src/lib/mediaTypeColors.test.ts src/components/FileTable.test.tsx` → FAIL (classes are still `bg-emerald-400`).
- [ ] **Step 3: Implement**
  - `mediaTypeColors.ts`: map values → `photo: "bg-dot-photo"`, `document: "bg-dot-document"`, `video: "bg-dot-video"`, `audio: "bg-dot-audio"`, `voice: "bg-dot-voice"`, `video_note: "bg-dot-video-note"`, `animation: "bg-dot-animation"`, `sticker: "bg-dot-sticker"`; fallback `?? "bg-dot-other"`; update the doc-comment (values now live in `index.css` tokens — the old "full class literals so the scanner keeps every shade" note is obsolete).
  - `App.tsx:108`: `bg-neutral-800` → `bg-shell`; `App.tsx:123` and `DownloadsAside.tsx:21`: `rounded-[10px]` → `rounded-lg` (identical 10px via `--radius`; tokenized geometry).
- [ ] **Step 4: Run to verify they pass** — `pnpm test` → all green.
- [ ] **Step 5: Harness check** — `pnpm dev` + `?mock=1`: identical to baseline (same grays, same dot colors, same radii).
- [ ] **Step 6: Commit** — `git commit -am "feat(desktop): consume theme tokens (bg-shell, rounded-lg, bg-dot-*)"`

### Task 4: FileTable on shadcn `Table`

**Files:**
- Create: `apps/desktop/src/components/ui/table.tsx` (via CLI)
- Modify: `apps/desktop/src/components/ui/table.tsx` (one edit, below)
- Modify: `apps/desktop/src/components/FileTable.tsx`

**Interfaces:**
- Consumes: `bg-dot-*` classes from Task 3; CLI registry (network).
- Produces: `src/components/ui/table.tsx` exporting the registry's `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell` (+ whatever else the registry ships). No other task consumes these.

- [ ] **Step 1: Add the component** — `cd apps/desktop && pnpm exec shadcn add table` (uses `components.json`, style `radix-nova`).
- [ ] **Step 2: Fix the scroll container** — in `ui/table.tsx`, if the `Table` root wraps the `<table>` in a container div with `overflow-x-auto`, change that class to `relative w-full`: a non-visible `overflow` makes the wrapper the sticky containing block, which would kill the sticky header against `App.tsx`'s `<main>` scroller. Keep everything else as shipped.
- [ ] **Step 3: Rewrite `FileTable.tsx`** on `Table`/`TableHeader`/`TableHead`/`TableBody`/`TableRow`/`TableCell` imports from `@/components/ui/table`. Preserve exactly (today's classes, now on primitives):
  - table: `w-full text-xs` (registry adds `text-sm` → override with `text-xs` on `Table`).
  - header row: `th` = `sticky top-0 z-10 border-b border-border bg-card px-2 py-1.5 text-left font-medium text-muted-foreground` plus per-column: col 0 `w-10`, col 2 `text-right`, col 4 `sticky right-0 z-10 border-l`, others `border-r`; override the registry `th` defaults (`h-10` → `h-auto`, its foreground → `text-muted-foreground`).
  - header row `tr`: suppress registry hover (`hover:bg-transparent`), keep `border-b border-border`.
  - body rows `tr`: `border-b border-border/50 hover:bg-accent/50` (overrides registry `hover:bg-muted/50`).
  - cells `td`: `px-2 py-1`; name cell `max-w-0` + inner `truncate` span; action cell `sticky right-0 z-10 border-b border-border/50 bg-card text-center`; size `text-right whitespace-nowrap`; date `whitespace-nowrap`; dot span untouched (`inline-block size-2 rounded-full` + `mediaTypeDotClass`).
  - Keep `scope="col"` semantics (registry provides), the same five labels, and the same `Button` in the action cell.
- [ ] **Step 4: Suite** — `pnpm test` → all green; `FileTable.test.tsx` needs no changes (semantics preserved).
- [ ] **Step 5: Harness check incl. Review Focus #4** — `pnpm dev` + `?mock=1`: identical table; shrink window height → header stays stuck over scrolled rows; action column stays put. Screenshot vs baseline.
- [ ] **Step 6: Commit** — `git add src/components/ui/table.tsx src/components/FileTable.tsx && git commit -m "feat(desktop): FileTable on shadcn Table primitives (sticky header + action column preserved)"`

### Task 5: DownloadsPanel — `Progress` success variant + `Alert` warning banner

**Files:**
- Create: `apps/desktop/src/components/ui/alert.tsx` (via CLI)
- Modify: `apps/desktop/src/components/ui/alert.tsx` (add `warning` variant)
- Modify: `apps/desktop/src/components/ui/progress.tsx` (add `variant` prop)
- Modify: `apps/desktop/src/components/DownloadsPanel.tsx` (two swaps)

**Interfaces:**
- Consumes: `--success`, `--warning`, `--warning-foreground` tokens (Task 2).
- Produces: `Progress` accepts `variant?: "default" | "success"` (default `"default"`, applied to the indicator: success → `bg-success`, default → `bg-primary`); `Alert` accepts `variant="warning"`. Later tasks don't consume these.

- [ ] **Step 1: Add Alert** — `cd apps/desktop && pnpm exec shadcn add alert`.
- [ ] **Step 2: Add the variants** —
  - `ui/alert.tsx`: add to the cva variant map: `warning: "border-0 bg-warning/40 text-warning-foreground [&>svg]:text-warning-foreground"` (composites identical to today's `bg-amber-950/40 text-amber-200`).
  - `ui/progress.tsx`: extend the props type with `variant?: "default" | "success"` (default `"default"`); the Indicator className becomes `cn("size-full flex-1 transition-all", variant === "success" ? "bg-success" : "bg-primary")`.
- [ ] **Step 3: Swap in `DownloadsPanel.tsx`** —
  - Progress: drop `className="[&>div]:bg-emerald-500"`, add `variant="success"`.
  - Flood banner: raw div → `<Alert variant="warning" className="rounded-md px-2 py-1 text-xs">Telegram rate limit — resuming in {floodSeconds}s</Alert>` (overrides the registry's `rounded-lg border px-4 py-3 text-sm` defaults to keep the compact banner look; no icon, no title).
- [ ] **Step 4: Suite** — `pnpm test` → all green (the flood test asserts the banner text; `role="alert"` is additive).
- [ ] **Step 5: Harness check** — `pnpm dev` + `?mock=1`: click Download → progress bar renders emerald as before; to see the banner, temporarily `mockEmit("download://flood", { wait_seconds: 33 })` from the console (the harness exposes it on `window` — if it isn't exposed, add `window.__mockEmit = mockEmit` inside `installMockRuntime` in this task and include it in the commit) → amber banner identical to baseline.
- [ ] **Step 6: Commit** — `git commit -am "feat(desktop): Progress success variant, flood banner on Alert warning"`

### Task 6: Sort control → `DropdownMenu` (extract `SortMenu`)

**Files:**
- Create: `apps/desktop/src/components/ui/dropdown-menu.tsx` (via CLI)
- Create: `apps/desktop/src/components/SortMenu.tsx`
- Create: `apps/desktop/src/components/SortMenu.test.tsx`
- Modify: `apps/desktop/src/App.tsx`

**Interfaces:**
- Consumes: `SortMode` type (`"default" | "name" | "size" | "date"`) from `src/catalog.ts`.
- Produces: `SortMenu({ mode, onChange }: { mode: SortMode; onChange: (m: SortMode) => void })`; also exports `SORT_LABELS: Record<SortMode, string>` (`default: "Sort"`, `name: "Name"`, `size: "Size"`, `date: "Date"`) — moved out of `App.tsx`. App consumes `SortMenu`.

- [ ] **Step 1: Add dropdown-menu** — `cd apps/desktop && pnpm exec shadcn add dropdown-menu`.
- [ ] **Step 2: Write the failing test** — `SortMenu.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import SortMenu from "./SortMenu";

test("trigger shows the current mode label", () => {
  render(<SortMenu mode="name" onChange={vi.fn()} />);
  expect(screen.getByTitle("Sort: Name")).toBeInTheDocument();
});

test("menu offers four radio items; picking one calls onChange", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<SortMenu mode="default" onChange={onChange} />);
  await user.click(screen.getByTitle("Sort: Sort"));
  for (const label of ["Default", "Name", "Size", "Date"]) {
    expect(screen.getByRole("menuitemradio", { name: label })).toBeInTheDocument();
  }
  await user.click(screen.getByRole("menuitemradio", { name: "Name" }));
  expect(onChange).toHaveBeenCalledWith("name");
});
```

- [ ] **Step 3: Run to verify it fails** — `pnpm exec vitest run src/components/SortMenu.test.tsx` → FAIL (no SortMenu).
- [ ] **Step 4: Implement `SortMenu.tsx`** — `DropdownMenu` > `DropdownMenuTrigger asChild` > ghost `Button` (`size="sm"`, `className="text-muted-foreground"`, `title={`Sort: ${SORT_LABELS[mode]}`}`, `aria-label` same string, `<ArrowUpDown className="size-3.5" />` + label `mode === "default" ? "Sort" : SORT_LABELS[mode]`) > `DropdownMenuContent align="start"` > `DropdownMenuRadioGroup value={mode} onValueChange={(v) => onChange(v as SortMode)}` with four `DropdownMenuRadioItem`s (values/labels `default`/Default, `name`/Name, `size`/Size, `date`/Date).
- [ ] **Step 5: Run to verify it passes** — `pnpm exec vitest run src/components/SortMenu.test.tsx` → PASS.
- [ ] **Step 6: Wire `App.tsx`** — delete the inline sort `Button` block and the `SORT_LABELS` record; render `<SortMenu mode={sortMode} onChange={setSortMode} />` in the same spot inside the search strip; drop the now-unused `ArrowUpDown` import. (App gets no test file — SortMenu covers the behavior; App is covered by tsc + harness per the spec.)
- [ ] **Step 7: Suite** — `pnpm test && pnpm exec tsc --noEmit` → green.
- [ ] **Step 8: Harness check** — `pnpm dev` + `?mock=1`: trigger looks identical to baseline; clicking opens the menu (this is approved deviation #2); picking "Name" sorts by name.
- [ ] **Step 9: Commit** — `git commit -am "feat(desktop): sort control as SortMenu dropdown (radix DropdownMenu)"`

### Task 7: PaneResizer — token tints + keyboard resize

**Files:**
- Modify: `apps/desktop/src/components/PaneResizer.tsx`
- Test: `apps/desktop/src/components/PaneResizer.test.tsx`

**Interfaces:**
- Consumes: nothing new.
- Produces: `PaneResizer` props unchanged (`label?`, `onDelta`, `onDragStart?`, `onDragEnd?`); handle is now focusable (`tabIndex={0}`) and resizes via Arrow keys (±8 px). App-side usage unchanged (clamps stay in `App.tsx`).

- [ ] **Step 1: Write the failing tests** — append to `PaneResizer.test.tsx`:

```tsx
test("arrow keys emit ±8 deltas and preventDefault", () => {
  const onDelta = vi.fn();
  render(<PaneResizer onDelta={onDelta} />);
  const handle = screen.getByRole("separator", { name: "Resize" });
  expect(handle).toHaveAttribute("tabindex", "0");
  const keyDown = (key: string) => {
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    handle.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  expect(keyDown("ArrowRight")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(8);
  expect(keyDown("ArrowLeft")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(-8);
  expect(keyDown("ArrowUp")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(8);
  expect(keyDown("ArrowDown")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(-8);
  expect(keyDown("x")).toBe(false);
  expect(onDelta).toHaveBeenCalledTimes(4);
});
```
- [ ] **Step 2: Run to verify it fails** — `pnpm exec vitest run src/components/PaneResizer.test.tsx` → FAIL.
- [ ] **Step 3: Implement** — in `PaneResizer.tsx`:
  - className: `bg-sky-500/0 hover:bg-sky-500/40 data-[dragging]:bg-sky-500/60` → `bg-transparent hover:bg-foreground/20 data-[dragging]:bg-foreground/30` (approved deviation #1; keep `transition-colors` and `cursor-col-resize`).
  - Add `tabIndex={0}` and:

```tsx
onKeyDown={(e) => {
  const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 8
    : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -8 : 0;
  if (step === 0) return;
  e.preventDefault();
  cb.current.onDelta(step);
}}
```

- [ ] **Step 4: Run to verify it passes** — `pnpm test` → all green.
- [ ] **Step 5: Commit** — `git commit -am "feat(desktop): PaneResizer neutral token tints + keyboard resize"`

### Task 8: Sweep, full verification, parity sign-off

**Files:**
- Modify: only whatever the sweep finds (expected: none)

**Interfaces:**
- Consumes: everything above.
- Produces: the finished branch.

- [ ] **Step 1: Literal sweep** — `grep -rnE "neutral-800|emerald-500|amber-950|amber-200|sky-500|rounded-\[10px\]" apps/desktop/src --include="*.tsx" --include="*.ts" --include="*.css"` → the ONLY hits are the token definitions/comments in `index.css` (`:root` values and their `/* == palette */` annotations). Any other hit: fix by tokenizing, rerun suite.
- [ ] **Step 2: Full suite + build** — `cd apps/desktop && pnpm test && pnpm build` → all tests green, tsc + vite build clean.
- [ ] **Step 3: Parity pass incl. Review Focus #5** — `pnpm dev` + `?mock=1`, screenshots vs the Task 1 baseline: main view identical; downloads pane identical (progress emerald, flood banner amber); resizer gutters highlight gray (approved); sort menu opens (approved); keyboard resize works and pane widths clamp at 120–400 / 240–560.
- [ ] **Step 4: Commit (if anything changed)** and report — summarize suite counts, build result, and any visual deltas observed, for the owner's final `tauri dev` gate and the whole-branch review.
