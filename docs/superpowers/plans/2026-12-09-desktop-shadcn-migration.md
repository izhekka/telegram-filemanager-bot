# Desktop shadcn/ui Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the desktop app's UI on Tailwind CSS v4 + shadcn/ui, retiring `App.css`, with identical behavior verified by new component tests.

**Architecture:** Vite-only setup change (Tailwind v4 `@tailwindcss/vite` plugin, `@/*` path alias, shadcn `components.json` + primitives), then one component converted per task — each keeps its exact current props and Tauri wiring, swaps CSS-class markup for shadcn primitives + Tailwind classes, and gains a React Testing Library test that mocks the `../lib/tauri` (or event) boundary. Last task converts the `App.tsx` shell and deletes `App.css`.

**Tech Stack:** React 19, Vite 8, TypeScript ~6, vitest 5 (+ jsdom, @testing-library/react, @testing-library/jest-dom, @testing-library/user-event), Tailwind CSS v4, shadcn/ui (New York, neutral), lucide-react.

**Spec:** `docs/superpowers/specs/2026-12-09-desktop-shadcn-migration-design.md`

## Global Constraints

- All commands run from repo root via pnpm filters: `pnpm --filter desktop <script>`; `pnpm dlx shadcn@latest ...` runs with cwd `apps/desktop`.
- Desktop app only: never modify `apps/server`, `packages/shared`, or anything under `src-tauri/`.
- Every converted component keeps its current props interface and handler behavior byte-identical (same callbacks, same call arguments, same disabled logic, same rendered text strings).
- Styling via shadcn primitives + Tailwind utility classes only; no new global CSS rules anywhere.
- Theme: shadcn New York, base color neutral; dark mode driven by `prefers-color-scheme` (see Task 1 Step 6 — the init template must be adjusted to media-query scoping).
- Component tests assert behavior, props, and Tauri wiring — never styling (no class-name assertions).
- `pnpm --filter desktop test` and `pnpm --filter desktop build` must pass at the end of every task.

## Review Focus

- **Debounce timing**: `SearchBar` must still emit `onSearch` exactly 300ms after typing stops (App.tsx depends on this — it refetches on every `q` change). Pinned by Task 2 fake-timer test.
- **Unavailable rows**: `disabled={row.unavailable}` on Download must survive; album "Download all N" must work even if it contains unavailable rows (current behavior). Pinned by Task 6 tests.
- **Busy-state mutual exclusion**: in `SettingsScreen`, Test/Save/Close must all be disabled while any request is in flight. Pinned by Task 4 pending-promise test.
- **Tauri event payload shapes**: QueuePanel keeps consuming `download://progress|done|failed|flood` payloads with snake_case fields (`file_unique_id`, `wait_seconds`) unmodified. Pinned by Task 7 listen-mock tests.
- **Dark mode follows the OS**, not a class toggle: no `.dark` class is ever applied; dark tokens apply under `prefers-color-scheme: dark`. Manual check in Task 8 (jsdom cannot test matchMedia).

---

### Task 1: Tailwind v4 + shadcn/ui setup (no component rewrites)

**Files:**
- Modify: `apps/desktop/package.json` (deps)
- Modify: `apps/desktop/vite.config.ts` (plugin + alias)
- Modify: `apps/desktop/tsconfig.json` (paths)
- Create: `apps/desktop/src/index.css`
- Modify: `apps/desktop/src/main.tsx` (import index.css)
- Create: `apps/desktop/components.json` (via CLI)

**Interfaces:**
- Consumes: nothing.
- Produces: `@/<path>` import alias working in `src/**`; shadcn primitives `components/ui/{button,input,label,card,badge,toggle-group,progress}.tsx` available; `src/index.css` holding all theme tokens. Later tasks import exclusively these.

- [ ] **Step 1: Install Tailwind v4 for Vite**

```bash
pnpm --filter desktop add tailwindcss @tailwindcss/vite
```

- [ ] **Step 2: Wire plugin + alias in `vite.config.ts`**

Add `import tailwindcss from "@tailwindcss/vite";` (top) and `import { fileURLToPath } from "node:url";` with `// @ts-expect-error type error without @types/node package` on the line above `import { process }`-style node import (match the existing file's comment style). Add `tailwindcss()` to `plugins` and:

```ts
resolve: {
  alias: {
    "@": fileURLToPath(new URL("./src", import.meta.url)),
  },
},
```

- [ ] **Step 3: Add tsconfig paths**

In `apps/desktop/tsconfig.json` `compilerOptions`, add:

```json
"baseUrl": ".",
"paths": { "@/*": ["./src/*"] }
```

- [ ] **Step 4: Create `apps/desktop/src/index.css` with only** `@import "tailwindcss";` **and import it in `apps/desktop/src/main.tsx`** as the first import (`import "./index.css";` before `import App`).

- [ ] **Step 5: Run shadcn init and add primitives**

Run with cwd `apps/desktop`:

```bash
pnpm dlx shadcn@latest init --yes --base-color neutral
pnpm dlx shadcn@latest add button input label card badge toggle-group progress lucide-react
```

If the CLI prompts for anything (e.g. css file path, alias), pick the detected defaults (`src/index.css`, `@` alias). This creates `components.json` and `src/components/ui/*` writes `tw-animate-css` and token blocks into `src/index.css`.

- [ ] **Step 6: Make dark mode OS-driven**

shadcn's template scopes dark tokens to a `.dark` class. In `src/index.css`:

1. Replace the `.dark { … }` token block's selector with a `:root` block wrapped in `@media (prefers-color-scheme: dark) { … }` (same token values, just scoping).
2. If the template added a `@custom-variant dark (&:is(.dark *))` line, replace it with `@custom-variant dark (&:prefers-color-scheme);`. If it added no custom-variant line, add nothing (Tailwind v4's default `dark:` variant is already the media query).

- [ ] **Step 7: Verify nothing changed yet**

Run: `pnpm --filter desktop test && pnpm --filter desktop build`
Expected: all pass (old components still use `App.css`; `index.css`/Tailwind only add tokens — note `App.css`'s `:root` font/color rules and `index.css` tokens coexist for now).

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/package.json pnpm-lock.yaml apps/desktop/vite.config.ts apps/desktop/tsconfig.json apps/desktop/src/index.css apps/desktop/src/main.tsx apps/desktop/components.json apps/desktop/src/components/ui apps/desktop/src/lib/utils.ts
git commit -m "feat(desktop): set up Tailwind v4 and shadcn/ui foundation"
```

---

### Task 2: Test infrastructure + SearchBar

**Files:**
- Modify: `apps/desktop/package.json`, `apps/desktop/vite.config.ts` (test config)
- Create: `apps/desktop/src/test/setup.ts`
- Modify: `apps/desktop/src/components/SearchBar.tsx`
- Create: `apps/desktop/src/components/SearchBar.test.tsx`

**Interfaces:**
- Consumes: Task 1 primitives (`@/components/ui/input`).
- Produces: vitest jsdom environment + `src/test/setup.ts` (RTL globals + `@testing-library/jest-dom` matchers) used by all later test files; the `vi.mock("../lib/tauri", …)` / `vi.mock("@tauri-apps/api/event", …)` mock-first pattern exemplified in this task's test file.

- [ ] **Step 1: Install test tooling**

```bash
pnpm --filter desktop add -D jsdom @testing-library/react @testing-library/jest-dom @testing-library/user-event
```

- [ ] **Step 2: Point vitest at jsdom + setup file**

In `vite.config.ts` `test` block:

```ts
test: {
  globals: true,
  environment: "jsdom",
  setupFiles: ["./src/test/setup.ts"],
},
```

Create `apps/desktop/src/test/setup.ts`:

```ts
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});
```

- [ ] **Step 3: Write the failing SearchBar tests** (`apps/desktop/src/components/SearchBar.test.tsx`):

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, afterEach } from "vitest";
import SearchBar from "./SearchBar";

afterEach(() => vi.useRealTimers());

test("fires onSearch once, 300ms after typing stops", async () => {
  vi.useFakeTimers();
  const onSearch = vi.fn();
  render(<SearchBar onSearch={onSearch} />);
  await userEvent.type(screen.getByRole("searchbox"), "invoice");
  expect(onSearch).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(300);
  expect(onSearch).toHaveBeenCalledTimes(1);
  expect(onSearch).toHaveBeenCalledWith("invoice");
});

test("keeps value in local state; onSearch gets final value", async () => {
  vi.useFakeTimers();
  const onSearch = vi.fn();
  render(<SearchBar onSearch={onSearch} />);
  const box = screen.getByRole("searchbox");
  await userEvent.type(box, "ab{backspace}");
  await vi.advanceTimersByTimeAsync(300);
  expect(onSearch).toHaveBeenLastCalledWith("a");
});
```

(The first `afterEach` line shown is a comment: write it as a plain `afterEach(() => vi.useRealTimers());`. `searchbox` role comes from `type="search"`.)

- [ ] **Step 4: Run to verify fail**

Run: `pnpm --filter desktop test src/components/SearchBar.test.tsx`
Expected: FAIL — old SearchBar has no regression (it still works) on test 1 semantics... verify instead that the suite runs and both tests pass ONLY if the old component still satisfies them. If old component passes, that's acceptable: proceed — the test is the contract, conversion is the restyle.

- [ ] **Step 5: Convert SearchBar** — keep the entire debounce logic (`useState`, `timer.current = window.setTimeout(…, 300)` semantics, effect body and cleanup) exactly as-is; replace only the returned markup with shadcn `Input`:

```tsx
import { Input } from "@/components/ui/input";
// …
return (
  <Input
    type="search"
    placeholder="Search files and captions…"
    className="w-full max-w-md"
    value={value}
    onChange={(e) => setValue(e.target.value)}
  />
);
```

- [ ] **Step 6: Run tests to verify pass**

Run: `pnpm --filter desktop test`
Expected: all pass (SearchBar tests + existing catalog/format tests now run under jsdom).

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/package.json pnpm-lock.yaml apps/desktop/vite.config.ts apps/desktop/src/test/setup.ts apps/desktop/src/components/SearchBar.tsx apps/desktop/src/components/SearchBar.test.tsx
git commit -m "feat(desktop): convert SearchBar to shadcn Input with component tests"
```

---

### Task 3: MediaTypeFilter

**Files:**
- Modify: `apps/desktop/src/components/MediaTypeFilter.tsx`
- Create: `apps/desktop/src/components/MediaTypeFilter.test.tsx`

**Interfaces:**
- Consumes: `@/components/ui/toggle-group`, `MEDIA_TYPES` from `@tgarchive/shared` (8 values: photo, document, video, audio, voice, video_note, animation, sticker). Props unchanged: `{ active: string | null; onFilter: (type: string | null) => void }`.
- Produces: same component contract.

- [ ] **Step 1: Write failing tests** (`MediaTypeFilter.test.tsx`):

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import MediaTypeFilter from "./MediaTypeFilter";
import { MEDIA_TYPES } from "@tgarchive/shared";

test("renders a toggle for every MEDIA_TYPES value", () => {
  render(<MediaTypeFilter active={null} onFilter={vi.fn()} />);
  for (const type of MEDIA_TYPES) {
    expect(screen.getByRole("radio", { name: type })).toBeDefined();
  }
});

test("clicking an inactive type emits it", async () => {
  const onFilter = vi.fn();
  render(<MediaTypeFilter active={null} onFilter={onFilter} />);
  await userEvent.click(screen.getByRole("radio", { name: "video" }));
  expect(onFilter).toHaveBeenCalledWith("video");
});

test("clicking the active type clears the filter (null)", async () => {
  const onFilter = vi.fn();
  render(<MediaTypeFilter active="video" onFilter={onFilter} />);
  await userEvent.click(screen.getByRole("radio", { name: "video" }));
  expect(onFilter).toHaveBeenCalledWith(null);
});
```

(Radix ToggleGroup items carry `role="radio"`.)

- [ ] **Step 2: Run to verify fail** — `pnpm --filter desktop test src/components/MediaTypeFilter.test.tsx` → FAIL (old markup has no radio roles).

- [ ] **Step 3: Convert** to a single-select ToggleGroup with deselection:

```tsx
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export default function MediaTypeFilter({ active, onFilter }: Props) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      value={active ?? ""}
      onValueChange={(v) => onFilter(v === "" ? null : v)}
    >
      {MEDIA_TYPES.map((type) => (
        <ToggleGroupItem key={type} value={type}>
          {type}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
```

- [ ] **Step 4: Run tests** → all pass.
- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/MediaTypeFilter.tsx apps/desktop/src/components/MediaTypeFilter.test.tsx
git commit -m "feat(desktop): convert MediaTypeFilter to shadcn ToggleGroup"
```

---

### Task 4: SettingsScreen

**Files:**
- Modify: `apps/desktop/src/components/SettingsScreen.tsx`
- Create: `apps/desktop/src/components/SettingsScreen.test.tsx`

**Interfaces:**
- Consumes: `@/components/ui/{card,input,label,button,badge}`; `../lib/tauri` (mocked in tests: `saveSettings`, `getSettingsView`, `testConnection`, `connectEngine` — signatures from `src/lib/tauri.ts:24-33`). Props unchanged: `{ onConfigured: (view) => void; onClose?: () => void }`.
- Produces: same component contract.

- [ ] **Step 1: Write failing tests** (`SettingsScreen.test.tsx`). Mock the Tauri module at top:

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import SettingsScreen from "./SettingsScreen";
import * as tauri from "../lib/tauri";

vi.mock("../lib/tauri", () => ({
  saveSettings: vi.fn(),
  connectEngine: vi.fn(),
  getSettingsView: vi.fn(),
  testConnection: vi.fn(),
}));
const mocked = vi.mocked(tauri);
beforeEach(() => vi.clearAllMocks());
```

Tests:

1. `"renders url and key inputs"` — renders the component with only `onConfigured`; `getByPlaceholderText("https://your-app.vercel.app")` and `getByLabelText(/api key/i)` exist; key input has `type="password"`.
2. `"save writes settings, connects, then reports configured"` — type a URL + key; click the "Save" button; mocked resolutions: `saveSettings → undefined`, `connectEngine → undefined`, `getSettingsView → { configured: true, api_base_url: "https://x" }`. Assert calls in order (`saveSettings` called with `(url, key)`, `connectEngine` called, then `getSettingsView`), and `onConfigured` called with `{ configured: true, api_base_url: "https://x" }`.
3. `"save failure surfaces the error and stops before connect"` — `saveSettings` rejects with "boom"; click Save; assert `connectEngine` not called, `onConfigured` not called, and screen contains "boom".
4. `"test connection success and failure badges"` — (a) `testConnection` resolves: click "Test connection", assert a `✓` appears; (b) new render, `testConnection` rejects "timeout": click, assert screen contains `✗` and "timeout".
5. `"busy state disables all actions"` — `saveSettings` returns an unresolved promise; click Save; assert "Test connection", "Save", "Close" buttons all disabled.

For "Close": render with `onClose={vi.fn()}` and assert calling it via click works and is disabled during busy (case 5). Order assertion: check `mocked.saveSettings.mock.calls.length === 1 && mocked.connectEngine.mock.invocationCallOrder[0] > mocked.saveSettings.mock.invocationCallOrder[0]`.

- [ ] **Step 2: Run to verify fail** — `pnpm --filter desktop test src/components/SettingsScreen.test.tsx` → FAIL (password input has no accessible label today; `getByLabelText` misses).

- [ ] **Step 3: Convert** the markup, keeping all state and handler logic (`onTest`, `onSave`, `busy`, error states) byte-identical:

- Wrap in `<main className="mx-auto max-w-xl flex flex-col gap-4 py-16">` + `Card`/`CardHeader` (title "TG Archive — Settings") /`CardContent`; keep the existing explainer paragraph (add `text-muted-foreground` style class).
- Each field pair: `<Label>API base URL` + `<Input type="text" placeholder="https://your-app.vercel.app" …>`; `<Label>API key` + `<Input type="password" …>` (same ids/names as needed for `getByLabelText` — put `htmlFor`/`id`).
- Actions row: `<Button>Test connection</Button>` (as today: `onClick={() => void onTest()} disabled={busy}`), ok state → `<Badge>✓</Badge>`, fail → `<Badge variant="destructive">✗ {testError}</Badge>`, `<Button>Save</Button>`, `onClose` → `<Button variant="outline">Close</Button>`, `saveError` → `<Badge variant="destructive">{saveError}</Badge>`. All strings identical to today.

- [ ] **Step 4: Run tests** → all pass.
- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/SettingsScreen.tsx apps/desktop/src/components/SettingsScreen.test.tsx
git commit -m "feat(desktop): convert SettingsScreen to shadcn primitives"
```

---

### Task 5: FirstRunGate

**Files:**
- Modify: `apps/desktop/src/components/FirstRunGate.tsx`
- Create: `apps/desktop/src/components/FirstRunGate.test.tsx`

**Interfaces:**
- Consumes: `SettingsScreen` (Task 4 contract), `../lib/tauri` `getSettingsView` (mocked). Props unchanged: `{ children: ReactNode }`.
- Produces: same component contract.

- [ ] **Step 1: Write failing tests** (`FirstRunGate.test.tsx`):

```tsx
import { render, screen } from "@testing-library/react";
import { vi, beforeEach } from "vitest";
import FirstRunGate from "./FirstRunGate";
import { getSettingsView } from "../lib/tauri";

vi.mock("../lib/tauri", () => ({ getSettingsView: vi.fn() }));
const mockedGet = vi.mocked(getSettingsView);
beforeEach(() => vi.clearAllMocks());

test("shows Loading… while getSettingsView is pending", () => {
  mockedGet.mockReturnValue(new Promise(() => {}));
  render(<FirstRunGate><p>MAIN</p></FirstRunGate>);
  expect(screen.getByText("Loading…")).toBeDefined();
  expect(screen.queryByText("MAIN")).toBeNull();
});

test("configured → renders children", async () => {
  mockedGet.mockResolvedValue({ configured: true, api_base_url: "https://x" });
  render(<FirstRunGate><p>MAIN</p></FirstRunGate>);
  expect(await screen.findByText("MAIN")).toBeDefined();
});

test("not configured → renders SettingsScreen instead of children", async () => {
  mockedGet.mockResolvedValue({ configured: false, api_base_url: null });
  render(<FirstRunGate><p>MAIN</p></FirstRunGate>);
  expect(await screen.findByText(/Settings/)).toBeDefined();
  expect(screen.queryByText("MAIN")).toBeNull();
});

test("getSettingsView rejection → SettingsScreen", async () => {
  mockedGet.mockRejectedValue("down");
  render(<FirstRunGate><p>MAIN</p></FirstRunGate>);
  expect(await screen.findByText(/Settings/)).toBeDefined();
});
```

- [ ] **Step 2: Run to verify fail** → `pnpm --filter desktop test src/components/FirstRunGate.test.tsx` → FAIL ("Loading…" text lives in `<p className="muted">` with `main.container` wrapper the old markup still has; old component should actually pass all four — conversion is restyle; proceed to convert).

- [ ] **Step 3: Convert markup** — keep all logic (`configured === null | false | true` branches, the `cancelled` effect pattern) identical; replace only `<main className="container">`/`<p className="muted">` shell of the loading branch with `<main className="mx-auto max-w-xl py-16 text-center"><p className="text-muted-foreground">Loading…</p></main>`. Other branches unchanged in content.

- [ ] **Step 4: Run tests** → all pass.
- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/FirstRunGate.tsx apps/desktop/src/components/FirstRunGate.test.tsx
git commit -m "feat(desktop): convert FirstRunGate loading shell to Tailwind"
```

---

### Task 6: CatalogList

**Files:**
- Modify: `apps/desktop/src/components/CatalogList.tsx`
- Create: `apps/desktop/src/components/CatalogList.test.tsx`

**Interfaces:**
- Consumes: `@/components/ui/{card,button,badge}`; `groupAlbums`, `albumCaption`, types from `../catalog` (unchanged); `../lib/format` (unchanged). Props unchanged: `{ groups: AlbumGroup[]; onDownload: (rows) => void; chosenDir: string | null }`.
- Produces: same component contract.

- [ ] **Step 1: Write failing tests** (`CatalogList.test.tsx`). Build fixtures literally:

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import CatalogList from "./CatalogList";
import { groupAlbums, type CatalogRow } from "../catalog";

// mkRow helper in the test file:
const mkRow = (over: Partial<CatalogRow["row"]>): CatalogRow => {
  const row = {
    id: "id-1", chat_id: 1, message_id: 1, file_unique_id: "fu-1",
    file_name: null, file_size: 1024, sender_name: "dana",
    message_date: "2026-01-02T03:04:05Z", mime_type: null,
    ...over,
  } as CatalogRow["row"];
  return { row, downloaded: false, unavailable: false };
};
```

(Check `apps/desktop/src/catalog.ts` for the exact `CatalogRow["row"]`/`AlbumGroup` shape and adjust `mkRow` to it — keep field names from that file.)

Tests:

1. `"renders name, size, sender, date for a standalone row"` — `rows = [mkRow({ file_name: "notes.pdf", file_size: 2048 })]`, `groups = groupAlbums(rows)`; assert screen contains "notes.pdf", "2.0 KB" (exact `formatBytes(2048)` output), "dana", and `formatDate("2026-01-02T03:04:05Z")`.
2. `"download button is disabled for unavailable rows"` — `rows = [mkRow({ id: "id-2", file_unique_id: "fu-2" }, )]` with `unavailable: true` in the wrapper; assert the row's Download button is disabled.
3. `"clicking Download calls onDownload with the single raw row"` — click "Download"; assert `onDownload` called once with `[[the row object]]` (same reference/values: `[expect.objectContaining({ file_unique_id: "fu-1" })]`).
4. `"album renders caption and Download all N with all rows"` — make enough same-album rows for `groupAlbums` to group them (copy the album-formation rule from `catalog.ts` — e.g. same album id within a short window; reuse a fixture exactly like an existing groupAlbums test in `apps/desktop/src/catalog.test.ts`); assert `albumCaption` text (or fallback) plus "Download all 2" (for 2-row album) appear; click it; assert `onDownload` called with both raw rows.
5. `"downloaded row shows a ✓ badge"` — `downloaded: true` → screen contains "✓".

- [ ] **Step 2: Run to verify fail** → FAIL where the old markup lacks accessible structure (most will pass — old markup satisfies 1/2/3/5; test 4's button text "Download all 2" is also satisfied. If all pass, proceed: tests are the contract).

- [ ] **Step 3: Convert** — keep `RowLine`/album structure, keys, and all handlers byte-identical; restyle: album blocks → `Card` with a header row (`albumCaption(g) ?? `Album of ${g.rows.length}`` + `<Button variant="outline" size="sm">Download all {g.rows.length}</Button>`); `RowLine` → flex row: name `<span className="font-medium truncate">{…}`, meta `<span className="text-muted-foreground text-xs">{…}</span>` (formatBytes · sender ("Anonymous" fallback) · formatDate concatenated exactly as today), `downloaded` → `<Badge>✓</Badge>`, `unavailable` → `<Badge variant="destructive">⊘</Badge>`, Download → `<Button size="sm" disabled={row.unavailable} …>`.

- [ ] **Step 4: Run tests** → all pass.
- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/CatalogList.tsx apps/desktop/src/components/CatalogList.test.tsx
git commit -m "feat(desktop): convert CatalogList to shadcn Card/Button/Badge"
```

---

### Task 7: QueuePanel

**Files:**
- Modify: `apps/desktop/src/components/QueuePanel.tsx`
- Create: `apps/desktop/src/components/QueuePanel.test.tsx`

**Interfaces:**
- Consumes: `@/components/ui/{progress,badge,button}`; `../lib/format` (unchanged); `@tauri-apps/api/event` `listen` (mocked); `../lib/tauri` `pauseDownloads/resumeDownloads/cancelDownload` (mocked). Props unchanged: `{ namesByUniqueId: Map<string, string> | null }`.
- Produces: same component contract.

- [ ] **Step 1: Write failing tests** (`QueuePanel.test.tsx`). Mock the event bus so tests can emit payloads:

```tsx
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import QueuePanel from "./QueuePanel";
import { listen } from "@tauri-apps/api/event";
import * as tauri from "../lib/tauri";

type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler>();
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../lib/tauri", () => ({
  pauseDownloads: vi.fn(), resumeDownloads: vi.fn(),
  cancelDownload: vi.fn(),
}));
const emit = (event: string, payload: unknown) => act(() => handlers.get(event)?.({ payload }));
beforeEach(async () => {
  vi.clearAllMocks(); handlers.clear();
  vi.mocked(listen).mockImplementation(async (event: string, cb: Handler) => {
    handlers.set(event, cb); return vi.fn();
  });
});
const renderPanel = () => render(<QueuePanel namesByUniqueId={new Map([["fu-1", "invoice.pdf"]])} />);
```

Tests:

1. `"empty state"` — render; screen contains "No downloads yet."
2. `"progress event upserts item with resolved name and bytes"` — `renderPanel()`; flush (the listen mocks resolve async: `await act(() => Promise.resolve())` once after render); `emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 })`; assert screen contains "invoice.pdf" and "512 B / 2.0 KB"; assert a `progressbar` element exists (`getByRole("progressbar")`).
3. `"done event flips the badge"` — emit progress, then `emit("download://done", { id: "a1", path: "/x" })`; assert screen contains "✓ done".
4. `"failed event shows the error"` — emit progress then `emit("download://failed", { id: "a1", error: "disk full" })`; assert screen contains "disk full".
5. `"flood event shows the rate-limit banner"` — `emit("download://flood", { wait_seconds: 33 })`; assert screen contains "resuming in 33s".
6. `"Pause/Resume/Cancel call the tauri commands"` — after an item exists, click each button; assert the three mocked commands were each called once (cancelDownload with "a1").
7. `"name falls back to file_unique_id when not in the catalog"` — `render(<QueuePanel namesByUniqueId={null} />)` then progress with unknown id "z9"; assert screen contains "z9".

- [ ] **Step 2: Run to verify fail** → FAIL (old markup has no `progressbar` role: it uses native `<progress>` which jsdom maps to… actually jsdom gives no role for `<progress>`; Radix Progress has `role=progressbar`).

- [ ] **Step 3: Convert** — keep ALL logic byte-identical (upsert, the four `listen` subscriptions with their exact event names and payload fields, flood banner 5s window, SpeedLine, tick re-render); restyle only:

- `<h2>Downloads</h2>` → `<h2 className="text-lg font-semibold">Downloads</h2>`; empty state `<p className="text-muted-foreground">No downloads yet.</p>`.
- Flood banner → `<div className="rounded-md bg-amber-100 px-3 py-1.5 text-sm dark:bg-amber-900/40">Telegram rate limit — resuming in {floodSeconds}s</div>` (same string).
- Item row: name `<span className="font-medium">{…}`, done → `<Badge>✓ done</Badge>`, failed → `<Badge variant="destructive">{item.error}</Badge>`, bytes/total `<span className="text-muted-foreground text-xs">{formatBytes(item.bytes)} / {formatBytes(item.total)}</span>`.
- `<progress value={item.bytes} max={item.total} />` → `<Progress value={(item.bytes / item.total) * 100} />` (same render condition: `item.total > 0 && item.state !== "done"`).
- Pause/Resume/Cancel → `<Button size="sm" variant="ghost" …>` with today's exact handlers.

- [ ] **Step 4: Run tests** → all pass.
- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/QueuePanel.tsx apps/desktop/src/components/QueuePanel.test.tsx
git commit -m "feat(desktop): convert QueuePanel to shadcn Progress/Badge/Button"
```

---

### Task 8: App shell conversion + retire App.css

**Files:**
- Modify: `apps/desktop/src/App.tsx`
- Delete: `apps/desktop/src/App.css`
- Modify: `apps/desktop/src/main.tsx` — **no change needed if `index.css` import already present from Task 1** (verify only)

**Interfaces:**
- Consumes: all six converted components (Tasks 2–7), `@/components/ui/button` for the settings button.
- Produces: final UI — no `App.css` import anywhere.

- [ ] **Step 1: Convert `App.tsx` markup only** — all state, effects, callbacks byte-identical:

- Remove `import "./App.css";`, add `import { Button } from "@/components/ui/button";` and gear icon `import { Settings as SettingsIcon } from "lucide-react";`.
- `<main className="container">` → `<main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">`.
- Toolbar `<div className="toolbar">` → `<div className="flex flex-wrap items-center gap-2">` containing SearchBar, MediaTypeFilter, and the settings control: `<Button variant="ghost" size="sm" onClick={() => setShowSettings(true)}><SettingsIcon className="size-4" /> Settings</Button>`.
- `<div className="catalog">` → `<div className="flex flex-col gap-2">`; the three status `<p className="muted">` → `<p className="text-muted-foreground">` (strings "Loading…", "Connection failed: …", "No files in the catalog yet." unchanged).
- `<div>` → `<div className="flex flex-col gap-4">`.
- `<main>` → `<main className="mx-auto max-w-xl flex flex-col gap-4 py-16">` (SettingsScreen branch's wrapper).

- [ ] **Step 2: Delete `apps/desktop/src/App.css`** (`rm`), then `grep -rn "App.css" apps/desktop/src` → expect no hits.

- [ ] **Step 3: Full verification**

Run: `pnpm --filter desktop test && pnpm --filter desktop build`
Expected: all component tests + catalog/format tests pass; `tsc && vite build` succeeds.

- [ ] **Step 4: Manual smoke pass (user-visible check)** — run `pnpm --filter desktop tauri dev` on the real environment:

1. Dark tokens follow the OS theme toggle (light/dark switch flips background/theme of the window) — this is the Review Focus item jsdom cannot test.
2. First-run gate: unconfigured → Settings screen; save settings with a working server URL+key → catalog renders.
3. Search debounce refetch, media-type filter toggle/un-toggle, download flow reaches queue panel.

- [ ] **Step 5: Commit**

```bash
git rm apps/desktop/src/App.css
git add apps/desktop/src/App.tsx
git commit -m "feat(desktop): convert App shell to shadcn, retire App.css"
```
