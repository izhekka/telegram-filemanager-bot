# TG Archive rename + right-pane split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the desktop app/executable to "TG Archive", persist the right-gutter width, and make the right pane a 50/50 preview/downloads split with a draggable divider, min heights, and an image that fills its island.

**Architecture:** Config-level rename in Tauri; two new validated fields on the existing localStorage `UiState`; `PaneResizer` gains an orientation option; `DownloadsAside` lays out height-driven preview / divider / flex downloads; `PreviewPanel` drops the `max-h-72` cap and fills its box.

**Tech Stack:** Tauri 2 config, React 19 + TypeScript, Tailwind v4, vitest + React Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-21-tg-archive-rename-pane-split-design.md`

## Global Constraints

- `productName` is exactly `"TG Archive"` (owner-picked, with the space).
- Cargo package name and pnpm name stay `desktop`; `packages/shared` and `apps/server` untouched.
- Tokens-only styling; no raw colors outside `src/index.css`; never touch the `-webkit-user-select` block in `index.css`; Base UI only.
- All work on `feature/tg-archive-rename-pane-split`; conventional commits, one commit per task.

## Review Focus

1. Dragging the divider hard up/down must clamp at the islands' min heights (420px preview / 100px downloads) — pinned by the drag-clamp test in Task 4.
2. Corrupt/non-numeric persisted `downloadsWidth`/`previewHeight` must fall back to 320/null — pinned in Task 2.
3. A pre-split v1 saved state (no new fields) must restore to defaults 320/null = 50/50 — pinned in Task 2's defaults tests.
4. A window shorter than the two minimums: flexbox shrinks both islands; no testable behavior in jsdom — flagged for the owner's live check in Task 5 verification.
5. Hint state (no selection) with the new split must still render — existing PreviewPanel/DownloadsAside tests keep passing.

---

### Task 1: Rename the app to TG Archive

**Files:**
- Modify: `apps/desktop/src-tauri/tauri.conf.json`
- Modify: `apps/desktop/index.html`

**Interfaces:**
- Consumes: nothing.
- Produces: bundled app/exe named `TG Archive` (window title matches). No code interface.

- [ ] **Step 1: Edit `tauri.conf.json`**

`"productName": "desktop"` → `"productName": "TG Archive"`; the window entry `"title": "desktop"` → `"title": "TG Archive"`. Nothing else in the file changes (identifier `com.tgarchive.desktop` already correct).

- [ ] **Step 2: Edit `index.html` title**

`<title>Tauri + React + Typescript</title>` → `<title>TG Archive</title>`.

- [ ] **Step 3: Verify**

Run: `grep -n "TG Archive" apps/desktop/src-tauri/tauri.conf.json apps/desktop/index.html`
Expected: 2 matches in tauri.conf.json (productName + title), 1 in index.html. `grep -n '"desktop"' apps/desktop/src-tauri/tauri.conf.json` returns nothing.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/tauri.conf.json apps/desktop/index.html
git commit -m "feat(desktop): rename app to TG Archive"
```

---

### Task 2: Persist downloads width and preview split in ui state

**Files:**
- Modify: `apps/desktop/src/lib/uiState.ts`
- Test: `apps/desktop/src/lib/uiState.test.ts`

**Interfaces:**
- Consumes: existing `UiState` interface, `rawLoad`, `DEFAULTS`.
- Produces: `UiState.downloadsWidth: number` (default `320`), `UiState.previewHeight: number | null` (`null` = 50/50). Validation: finite number → keep; anything else → default (`320`) / `null`.

- [ ] **Step 1: Write the failing tests**

In `uiState.test.ts`: extend the `LAYOUT` helper's three "defaults" expectations (`missing key`, `corrupt JSON`, and add `downloadsWidth: 320, previewHeight: null` wherever defaults are compared with `toEqual`); add `downloadsWidth: 480, previewHeight: 420` to the round-trip test's saved state and expectation; add:

```ts
test("downloadsWidth/previewHeight non-numeric → defaults", () => {
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({ downloadsWidth: "wide", previewHeight: "tall" }),
  );
  const s = loadUiState([]);
  expect(s.downloadsWidth).toBe(320);
  expect(s.previewHeight).toBeNull();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter desktop test src/lib/uiState.test.ts`
Expected: FAIL — defaults mismatch (`downloadsWidth` undefined vs 320).

- [ ] **Step 3: Implement in `uiState.ts`**

Add the two fields to `UiState`, `DEFAULTS` (`downloadsWidth: 320`, `previewHeight: null`), the `rawLoad` return, and validation mirroring `sidebarWidth`: `typeof o.downloadsWidth === "number" && Number.isFinite(o.downloadsWidth)` → value else `DEFAULTS.downloadsWidth`; `previewHeight`: finite number → value else `null`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter desktop test src/lib/uiState.test.ts`
Expected: PASS (all tests in the file).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/uiState.ts apps/desktop/src/lib/uiState.test.ts
git commit -m "feat(desktop): persist downloads width and preview split in ui state"
```

---

### Task 3: Horizontal pane resizer

**Files:**
- Modify: `apps/desktop/src/components/PaneResizer.tsx`
- Test: `apps/desktop/src/components/PaneResizer.test.tsx`

**Interfaces:**
- Consumes: existing `PaneResizer` props (`onDelta`, `onDragStart`, `onDragEnd`, `label`).
- Produces: new optional prop `orientation?: "vertical" | "horizontal"` (default `"vertical"`, existing callers unchanged). Horizontal mode emits `onDelta(deltaY)` from `pointermove` `clientY`, renders `aria-orientation="horizontal"` and `h-1 w-auto cursor-row-resize` instead of `w-1 cursor-col-resize`. Arrow keys unchanged (Up/Right +8, Down/Left −8) — callers map sign to their layout.

- [ ] **Step 1: Write the failing test**

```ts
test("horizontal mode emits Y deltas with horizontal separator semantics", () => {
  const onDelta = vi.fn();
  render(<PaneResizer orientation="horizontal" label="Resize split" onDelta={onDelta} />);
  const handle = screen.getByRole("separator", { name: "Resize split" });
  expect(handle).toHaveAttribute("aria-orientation", "horizontal");
  fireEvent.pointerDown(handle, { clientY: 100, button: 0 });
  fireEvent.pointerMove(window, { clientY: 115 });
  expect(onDelta).toHaveBeenLastCalledWith(15);
  fireEvent.pointerMove(window, { clientY: 92 });
  expect(onDelta).toHaveBeenLastCalledWith(-23);
  fireEvent.pointerUp(window);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter desktop test src/components/PaneResizer.test.tsx`
Expected: FAIL — `aria-orientation` is "vertical", onDelta never called (Y ignored).

- [ ] **Step 3: Implement in `PaneResizer.tsx`**

Add `orientation` to `Props` with default `"vertical"`. Track `lastY` alongside `lastX`; `move` handler emits the delta for the active orientation (`clientX - lastX` vertical / `clientY - lastY` horizontal); `pointerDown` seeds both refs. Separator: `aria-orientation={orientation}`, className picks `w-1 cursor-col-resize` (vertical) vs `h-1 w-auto cursor-row-resize` (horizontal), sharing `shrink-0 bg-transparent hover/focus/dragging` classes.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter desktop test src/components/PaneResizer.test.tsx`
Expected: PASS (existing vertical tests unchanged and green).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/PaneResizer.tsx apps/desktop/src/components/PaneResizer.test.tsx
git commit -m "feat(desktop): horizontal pane resizer"
```

---

### Task 4: 50/50 preview/downloads split with draggable divider

**Files:**
- Modify: `apps/desktop/src/components/DownloadsAside.tsx`
- Test: `apps/desktop/src/components/DownloadsAside.test.tsx`
- Modify: `apps/desktop/src/App.tsx` (state ~line 68, restore ~line 126, save ~line 152, render ~line 511)

**Interfaces:**
- Consumes: `UiState.downloadsWidth`/`previewHeight` (Task 2); `PaneResizer orientation="horizontal"` emitting Y deltas (Task 3).
- Produces: `DownloadsAside` new required props `previewHeight: number | null` and `onPreviewHeightChange: (px: number) => void`. Constants `PREVIEW_MIN_HEIGHT = 420`, `DOWNLOADS_MIN_HEIGHT = 100`, `DIVIDER_SPACE = 12` (gap-1 above + h-1 handle + gap-1 below). Divider clamp: `base = previewHeight ?? paneHeight / 2`; `max = max(PREVIEW_MIN_HEIGHT, paneHeight − DOWNLOADS_MIN_HEIGHT − DIVIDER_SPACE)`; emit `clamp(base − dy, PREVIEW_MIN_HEIGHT, max)`. App owns `previewHeight` state, restores/saves it like `sidebarWidth`, passes `setPreviewHeight`.

- [ ] **Step 1: Write the failing tests**

Update both existing tests to pass `previewHeight={null}` and `onPreviewHeightChange={vi.fn()}` (required props). Add:

```ts
test("preview island height: 50% default, persisted px otherwise", () => {
  const { rerender } = render(
    <DownloadsAside open width={320} previewHeight={null} onPreviewHeightChange={vi.fn()}
      preview={<span>p</span>} downloads={<span>d</span>} />,
  );
  const previewIsland = screen.getByText("p").closest("section")!;
  expect(previewIsland.style.height).toBe("50%");
  rerender(
    <DownloadsAside open width={320} previewHeight={420} onPreviewHeightChange={vi.fn()}
      preview={<span>p</span>} downloads={<span>d</span>} />,
  );
  expect(screen.getByText("p").closest("section")!.style.height).toBe("420px");
});

test("divider drag clamps to the preview minimum", () => {
  const onPreviewHeightChange = vi.fn();
  render(
    <DownloadsAside open width={320} previewHeight={null} onPreviewHeightChange={onPreviewHeightChange}
      preview={<span>p</span>} downloads={<span>d</span>} />,
  );
  const divider = screen.getByRole("separator", { name: "Resize preview split" });
  fireEvent.pointerDown(divider, { clientY: 0, button: 0 });
  // jsdom reports clientHeight 0 → max clamps to PREVIEW_MIN_HEIGHT (420).
  fireEvent.pointerMove(window, { clientY: 500 });
  expect(onPreviewHeightChange).toHaveBeenLastCalledWith(420);
  fireEvent.pointerUp(window);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter desktop test src/components/DownloadsAside.test.tsx`
Expected: FAIL — required props missing (TS/test error), no separator named "Resize preview split".

- [ ] **Step 3: Implement `DownloadsAside.tsx`**

Props add `previewHeight` / `onPreviewHeightChange`. Add `const ref = useRef<HTMLElement>(null)` on the `<aside>`. Layout: preview `<section>` gets `style={{ height: previewHeight ?? "50%", minHeight: PREVIEW_MIN_HEIGHT }}` (drop nothing else); between the sections render `<PaneResizer orientation="horizontal" label="Resize preview split" onDelta={handleDividerDelta} />` with the clamp above; downloads `<section>` keeps `flex-1` and gets `minHeight: DOWNLOADS_MIN_HEIGHT` in its style (replace its `min-h-0` class). The divider sits inside the existing `gap-1` flex column, so islands stay separate.

- [ ] **Step 4: Wire `App.tsx`**

`const [previewHeight, setPreviewHeight] = useState<number | null>(null);` next to `downloadsWidth`; in the restore `.then`: `setDownloadsWidth(restored.downloadsWidth); setPreviewHeight(restored.previewHeight);`; add `downloadsWidth, previewHeight` to the `saveUiState` payload and its dependency array; on `<DownloadsAside>` add `previewHeight={previewHeight}` and `onPreviewHeightChange={setPreviewHeight}`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter desktop test src/components/DownloadsAside.test.tsx src/components/PaneResizer.test.tsx src/lib/uiState.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/components/DownloadsAside.tsx apps/desktop/src/components/DownloadsAside.test.tsx apps/desktop/src/App.tsx
git commit -m "feat(desktop): resizable preview/downloads split in right pane"
```

---

### Task 5: Preview image fills its island

**Files:**
- Modify: `apps/desktop/src/components/PreviewPanel.tsx`
- Test: `apps/desktop/src/components/PreviewPanel.test.tsx`

**Interfaces:**
- Consumes: Task 4's preview island giving `PreviewPanel` a bounded box (`flex-1` content area).
- Produces: no interface change; the thumb view centers in the box and the image scales to it (natural-size cap via `object-contain`).

- [ ] **Step 1: Write the failing test**

Extend "a resolved thumb renders as the image with the name below":

```ts
expect(img.className).toContain("object-contain");
expect(img.className).not.toContain("max-h-72");
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter desktop test src/components/PreviewPanel.test.tsx`
Expected: FAIL — `max-h-72` still present.

- [ ] **Step 3: Implement in `PreviewPanel.tsx`**

Root div: add `h-full` (`flex h-full flex-col items-center gap-1.5 p-3`). Thumb view: wrap the `<img>` in `<div className="flex min-h-0 w-full flex-1 items-center justify-center">`; the img becomes `max-h-full max-w-full rounded-md object-contain` (`max-h-72` removed). Hint/loading/icon/error views keep their markup (root `h-full` changes nothing for them).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter desktop test && pnpm --filter desktop exec tsc --noEmit`
Expected: full vitest run PASS; typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/PreviewPanel.tsx apps/desktop/src/components/PreviewPanel.test.tsx
git commit -m "feat(desktop): preview image fills the preview island"
```

- [ ] **Step 6: Owner live check (after merge or on the branch)**

`pnpm --filter desktop tauri dev`: widen the right gutter and drag the split — image grows evenly (equal left/right/top padding), both islands keep their min heights; restart — gutter width and split remembered. Bundled name check when convenient: `pnpm --filter desktop tauri build` produces `TG Archive.app`.
