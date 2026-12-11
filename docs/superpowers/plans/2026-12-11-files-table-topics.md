# File table: topic sections, resizable/sortable columns — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Group files by Telegram topic in an accordion; make table columns resizable and sortable; new header/actions layout and a Username column; persist layout.

**Architecture:** Pure logic (sort, grouping, column config) lives in `catalog.ts` / `lib/tableColumns.ts`, persisted state in `lib/uiState.ts`. `FileTable` becomes a controlled table (widths, sort, callbacks as props). A new `TopicSections` wraps one `FileTable` per topic in a Base UI accordion; `App.tsx` owns state.

**Tech Stack:** React 19, TypeScript, Base UI accordion (`@base-ui/react/accordion`), Tailwind v4, vitest + RTL, Rust (serde) for the row type.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-12-11-files-table-topics-design.md`.
- Wire contract additive-only: only ADD `message_thread_id`.
- Base UI only, no Radix; raw colors only in `src/index.css`; tokens-only theming.
- No new dependencies; column resize is hand-built.
- Headers left-aligned + uppercase; Actions column fixed, not resizable, not sortable.
- Sort cycle: ascending → descending → off (API order); `-` size sorts as 0.
- Closed sections persisted (not open ones) so new sections start open.
- Conventional commits, one commit per task, end each with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

Working dir for commands: `apps/desktop`. Tests: `pnpm test`, types: `pnpm exec tsc --noEmit`, Rust: `cd src-tauri && cargo test`.

## File Structure

- Modify `src-tauri/src/types.rs` — `message_thread_id` on the row.
- Modify `src/catalog.ts` — row type, `SortKey`, `TableSort`, `sortRows`, `nextSort`, `groupByTopic`.
- Create `src/lib/tableColumns.ts` — column config + `clampWidth`.
- Modify `src/lib/uiState.ts` — `collapsedSections`, `columnWidths`, `sort`.
- Modify `src/components/FileTable.tsx` — controlled columns, sort headers, resize handles, action slots, username.
- Create `src/components/ui/accordion.tsx` — Base UI accordion wrapper.
- Create `src/components/TopicSections.tsx` — accordion of tables.
- Modify `src/App.tsx` — state, wiring, remove SortMenu.
- Delete `src/components/SortMenu.tsx` + `SortMenu.test.tsx`.
- Modify `src/mocks/mockRuntime.ts` — add username/thread data for the mock UI.

---

### Task 1: Row carries `message_thread_id`

**Files:**
- Modify: `src-tauri/src/types.rs`, `src/catalog.ts`
- Test: `src-tauri/src/types.rs` (tests module), existing TS tests via typecheck

**Interfaces:**
- Produces: Rust `MediaFileRow.message_thread_id: Option<i64>`; TS `CatalogRow["row"].message_thread_id: number | null`.

- [ ] **Step 1: Failing Rust test** — append to `src-tauri/src/types.rs`:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = r#"{"id":"1","chat_id":1,"message_id":1,"media_type":"photo","file_unique_id":"u","message_date":"d","created_at":"d","updated_at":"d""#;

    #[test]
    fn row_reads_message_thread_id_and_defaults_to_none() {
        let with: MediaFileRow =
            serde_json::from_str(&format!("{BASE},\"message_thread_id\":42}}")).unwrap();
        assert_eq!(with.message_thread_id, Some(42));
        let without: MediaFileRow = serde_json::from_str(&format!("{BASE}}}")).unwrap();
        assert_eq!(without.message_thread_id, None);
    }
}
```

- [ ] **Step 2:** `cd src-tauri && cargo test row_reads_message_thread_id` → FAIL (no field).
- [ ] **Step 3:** In `MediaFileRow` add after `message_id`:

```rust
    #[serde(default)]
    pub message_thread_id: Option<i64>,
```

Fix any struct literals that fail to compile (`downloader.rs:~702` test fixture): add `message_thread_id: None,`.

- [ ] **Step 4:** In `src/catalog.ts` `CatalogRow.row` add `message_thread_id: number | null;` after `message_id`. Run `pnpm exec tsc --noEmit`; add `message_thread_id: null,` to every fixture it flags (`FileTable.test.tsx` `makeRow`, `catalog.test.ts`, `App.test.tsx`, `PreviewPanel.test.tsx`, `mocks/mockRuntime.ts`).
- [ ] **Step 5:** `cargo test` + `pnpm test` + tsc all green. Commit: `feat(desktop): carry message_thread_id on catalog rows`.

---

### Task 2: Sort + grouping logic

**Files:**
- Modify: `src/catalog.ts`; Test: `src/catalog.test.ts`

**Interfaces:**
- Produces:

```ts
export type SortKey = "type" | "name" | "size" | "date" | "user";
export interface TableSort { key: SortKey; dir: "asc" | "desc" }
export function sortRows(rows: CatalogRow[], sort: TableSort | null): CatalogRow[];
export function nextSort(cur: TableSort | null, key: SortKey): TableSort | null;
export interface TopicSection { id: string; threadId: number | null; rows: CatalogRow[] }
/** null when no row has a thread id (single table). */
export function groupByTopic(rows: CatalogRow[]): TopicSection[] | null;
```

- [ ] **Step 1: Failing tests** — add to `catalog.test.ts` (use the file's existing row factory or build rows with `{ row: {...}, downloaded: false, unavailable: false }`; define `r(over)` helper there if absent):

```ts
test("sortRows: asc/desc per key, null keeps order, link size counts as 0", () => {
  const a = r({ file_name: "b", file_size: 20, media_type: "photo", sender_name: "Zed", message_date: "2026-01-02" });
  const b = r({ file_name: "a", file_size: null, media_type: "link", sender_name: "Amy", message_date: "2026-01-03" });
  const rows = [a, b];
  expect(sortRows(rows, null)).toBe(rows);
  expect(sortRows(rows, { key: "name", dir: "asc" })).toEqual([b, a]);
  expect(sortRows(rows, { key: "size", dir: "asc" })).toEqual([b, a]);
  expect(sortRows(rows, { key: "size", dir: "desc" })).toEqual([a, b]);
  expect(sortRows(rows, { key: "date", dir: "desc" })).toEqual([b, a]);
  expect(sortRows(rows, { key: "user", dir: "asc" })).toEqual([b, a]);
  expect(sortRows(rows, { key: "type", dir: "asc" })).toEqual([b, a]);
});

test("nextSort cycles asc → desc → off and restarts on a new key", () => {
  expect(nextSort(null, "name")).toEqual({ key: "name", dir: "asc" });
  expect(nextSort({ key: "name", dir: "asc" }, "name")).toEqual({ key: "name", dir: "desc" });
  expect(nextSort({ key: "name", dir: "desc" }, "name")).toBeNull();
  expect(nextSort({ key: "name", dir: "desc" }, "size")).toEqual({ key: "size", dir: "asc" });
});

test("groupByTopic: null without topics; General first, then by thread id", () => {
  expect(groupByTopic([r({ message_thread_id: null })])).toBeNull();
  const g = r({ message_thread_id: null });
  const t9 = r({ message_thread_id: 9 });
  const t2 = r({ message_thread_id: 2 });
  const s = groupByTopic([t9, g, t2])!;
  expect(s.map((x) => x.id)).toEqual(["general", "2", "9"]);
  expect(s[0].rows).toEqual([g]);
  expect(s[1].threadId).toBe(2);
});
```

- [ ] **Step 2:** `pnpm test catalog` → FAIL.
- [ ] **Step 3: Implement** — in `catalog.ts` replace `SortMode` and the old `sortRows` with:

```ts
export type SortKey = "type" | "name" | "size" | "date" | "user";
export interface TableSort { key: SortKey; dir: "asc" | "desc" }

const sortValue = (r: CatalogRow, key: SortKey): string | number => {
  switch (key) {
    case "type": return r.row.media_type;
    case "name": return (r.row.file_name ?? r.row.file_unique_id).toLowerCase();
    // Links show "-" for size: they sort as 0.
    case "size": return r.row.media_type === "link" ? 0 : (r.row.file_size ?? 0);
    case "date": return r.row.message_date;
    case "user": return (r.row.sender_name ?? "").toLowerCase();
  }
};

/** Client-side sort of the loaded rows; null preserves API order. */
export function sortRows(rows: CatalogRow[], sort: TableSort | null): CatalogRow[] {
  if (sort === null) return rows;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((x, y) => {
    const a = sortValue(x, sort.key);
    const b = sortValue(y, sort.key);
    return sign * (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)));
  });
}

/** Header click: asc → desc → off; a different key starts at asc. */
export function nextSort(cur: TableSort | null, key: SortKey): TableSort | null {
  if (cur === null || cur.key !== key) return { key, dir: "asc" };
  return cur.dir === "asc" ? { key, dir: "desc" } : null;
}

export interface TopicSection { id: string; threadId: number | null; rows: CatalogRow[] }

/** Sections by topic: "General" (no thread) first, then by thread id.
 *  null when no row has a thread id → the caller shows one plain table. */
export function groupByTopic(rows: CatalogRow[]): TopicSection[] | null {
  if (!rows.some((r) => r.row.message_thread_id !== null)) return null;
  const byThread = new Map<number | null, CatalogRow[]>();
  for (const r of rows) {
    const k = r.row.message_thread_id;
    byThread.set(k, [...(byThread.get(k) ?? []), r]);
  }
  return [...byThread.entries()]
    .sort(([a], [b]) => (a === null ? -1 : b === null ? 1 : a - b))
    .map(([threadId, rs]) => ({ id: threadId === null ? "general" : String(threadId), threadId, rows: rs }));
}
```

- [ ] **Step 4:** tests green (App tests that used `SortMode` are fixed in Task 6). Commit: `feat(desktop): table sort and topic grouping logic`.

---

### Task 3: Column config + persisted layout

**Files:**
- Create: `src/lib/tableColumns.ts`, `src/lib/tableColumns.test.ts`
- Modify: `src/lib/uiState.ts`, `src/lib/uiState.test.ts`

**Interfaces:**
- Produces:

```ts
export interface ColumnDef { key: SortKey; label: string; width: number; min: number }
export const COLUMNS: ColumnDef[];       // type, name, size, date, user
export const ACTIONS_WIDTH = 72;
export type ColumnWidths = Record<string, number>;
export function columnWidth(widths: ColumnWidths, c: ColumnDef): number; // saved or default, ≥ min
export function clampWidth(c: ColumnDef, w: number): number;             // max(min, round(w))
// UiState gains: collapsedSections: string[]; columnWidths: ColumnWidths; sort: TableSort | null
```

- [ ] **Step 1: Failing tests.** `tableColumns.test.ts`:

```ts
import { COLUMNS, clampWidth, columnWidth } from "./tableColumns";

test("defaults: name widest; size and date narrow", () => {
  const w = (k: string) => COLUMNS.find((c) => c.key === k)!.width;
  expect(w("name")).toBeGreaterThan(w("user"));
  expect(w("name")).toBeGreaterThan(w("size"));
  expect(w("size")).toBeLessThanOrEqual(90);
  expect(w("date")).toBeLessThanOrEqual(110);
});

test("clampWidth enforces the minimum; columnWidth falls back to default", () => {
  const c = COLUMNS[2];
  expect(clampWidth(c, 1)).toBe(c.min);
  expect(clampWidth(c, 123.4)).toBe(123);
  expect(columnWidth({}, c)).toBe(c.width);
  expect(columnWidth({ [c.key]: 5 }, c)).toBe(c.min);
});
```

Add to `uiState.test.ts`:

```ts
test("table layout round-trips; bad values fall back to defaults", () => {
  localStorage.setItem("tgarchive-ui-state-v1", JSON.stringify({
    collapsedSections: ["1:2", 5], columnWidths: { name: 300, size: "x" },
    sort: { key: "size", dir: "desc" },
  }));
  const s = loadUiState([]);
  expect(s.collapsedSections).toEqual(["1:2"]);
  expect(s.columnWidths).toEqual({ name: 300 });
  expect(s.sort).toEqual({ key: "size", dir: "desc" });
  localStorage.setItem("tgarchive-ui-state-v1", JSON.stringify({ sort: { key: "nope", dir: "asc" } }));
  expect(loadUiState([]).sort).toBeNull();
});
```

- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** `tableColumns.ts`:

```ts
import type { SortKey } from "../catalog";

export interface ColumnDef { key: SortKey; label: string; width: number; min: number }

export const COLUMNS: ColumnDef[] = [
  { key: "type", label: "Type", width: 56, min: 44 },
  { key: "name", label: "File name", width: 360, min: 120 },
  { key: "size", label: "Size", width: 80, min: 56 },
  { key: "date", label: "Created at", width: 100, min: 72 },
  { key: "user", label: "Username", width: 130, min: 72 },
];

/** Two 28px icon slots + padding. */
export const ACTIONS_WIDTH = 72;

export type ColumnWidths = Record<string, number>;

export const clampWidth = (c: ColumnDef, w: number): number => Math.max(c.min, Math.round(w));
export const columnWidth = (widths: ColumnWidths, c: ColumnDef): number =>
  clampWidth(c, widths[c.key] ?? c.width);
```

In `uiState.ts`: import `TableSort`, `SortKey` types from `../catalog` and `ColumnWidths`; add to `UiState`:
`collapsedSections: string[]; columnWidths: ColumnWidths; sort: TableSort | null;` (DEFAULTS: `[]`, `{}`, `null`). In `rawLoad` parse:

```ts
const SORT_KEYS = ["type", "name", "size", "date", "user"];
const collapsedSections = Array.isArray(o.collapsedSections)
  ? o.collapsedSections.filter((x): x is string => typeof x === "string") : [];
const columnWidths: ColumnWidths = {};
if (typeof o.columnWidths === "object" && o.columnWidths !== null) {
  for (const [k, v] of Object.entries(o.columnWidths)) {
    if (typeof v === "number" && Number.isFinite(v)) columnWidths[k] = v;
  }
}
const s = o.sort as { key?: unknown; dir?: unknown } | null | undefined;
const sort: TableSort | null =
  s && SORT_KEYS.includes(s.key as string) && (s.dir === "asc" || s.dir === "desc")
    ? { key: s.key as SortKey, dir: s.dir } : null;
```

and include the three fields in the returned object. Update existing `uiState` tests/`App.tsx` `saveUiState` call sites that construct a full `UiState` (fixed in Task 6; tsc will flag them).

- [ ] **Step 4:** tests green (excluding App wiring). Commit: `feat(desktop): table column config and persisted layout state`.

---

### Task 4: FileTable — headers, resize, sort, action slots, username

**Files:**
- Modify: `src/components/FileTable.tsx`, `src/components/FileTable.test.tsx`

**Interfaces:**
- Consumes: `COLUMNS`, `ACTIONS_WIDTH`, `columnWidth`, `clampWidth`, `ColumnWidths` (Task 3); `TableSort`, `SortKey`, `nextSort` (Task 2).
- Produces:

```ts
interface Props {
  rows: CatalogRow[];                       // already sorted by the caller
  widths: ColumnWidths;
  sort: TableSort | null;
  onSort: (key: SortKey) => void;           // caller applies nextSort
  onResize: (key: SortKey, width: number) => void;
  onDownload; onOpenLink?; selectedUniqueId; onSelect;   // unchanged
}
```

- [ ] **Step 1: Failing tests** — extend `FileTable.test.tsx`. Add `widths={{}} sort={null} onSort={vi.fn()} onResize={vi.fn()}` to every existing `render(<FileTable .../>)`, update the "five columns" test to the six labels (`"Type","File name","Size","Created at","Username","Actions"`, matching case-insensitively is not needed — labels stay title-case in the DOM; uppercase is CSS), then add:

```tsx
const base = { widths: {}, sort: null, onSort: vi.fn(), onResize: vi.fn(), onDownload: vi.fn(), selectedUniqueId: null, onSelect: vi.fn() };

test("headers are left-aligned and uppercase", () => {
  render(<FileTable rows={[makeRow()]} {...base} />);
  const th = screen.getByText("File name").closest("th")!;
  expect(th.className).toContain("text-left");
  expect(th.className).toContain("uppercase");
});

test("username column shows sender_name", () => {
  render(<FileTable rows={[makeRow({ sender_name: "Ann" })]} {...base} />);
  expect(screen.getByText("Ann")).toBeInTheDocument();
});

test("clicking a sortable header calls onSort; Actions is not sortable", async () => {
  const user = userEvent.setup();
  const onSort = vi.fn();
  render(<FileTable rows={[makeRow()]} {...base} onSort={onSort} />);
  await user.click(screen.getByRole("button", { name: /^size/i }));
  expect(onSort).toHaveBeenCalledWith("size");
  expect(screen.queryByRole("button", { name: /^actions/i })).not.toBeInTheDocument();
});

test("active sort is shown via aria-sort", () => {
  render(<FileTable rows={[makeRow()]} {...base} sort={{ key: "size", dir: "desc" }} />);
  expect(screen.getByText("Size").closest("th")).toHaveAttribute("aria-sort", "descending");
});

test("dragging a resize handle reports the new clamped width", () => {
  const onResize = vi.fn();
  render(<FileTable rows={[makeRow()]} {...base} widths={{ size: 80 }} onResize={onResize} />);
  const handle = screen.getByRole("separator", { name: "Resize Size" });
  fireEvent.mouseDown(handle, { clientX: 100 });
  fireEvent.mouseMove(window, { clientX: 140 });
  fireEvent.mouseUp(window);
  expect(onResize).toHaveBeenLastCalledWith("size", 120);
  expect(screen.queryByRole("separator", { name: "Resize Actions" })).not.toBeInTheDocument();
});

test("type dot is centered", () => {
  render(<FileTable rows={[makeRow()]} {...base} />);
  expect(screen.getByText("holiday.jpg").closest("tr")!.querySelector("td")!.className).toContain("text-center");
});

test("action slots: Open and Download each keep their own column", () => {
  const link = makeRow({ media_type: "link", file_name: "https://example.com", file_unique_id: "l1" });
  const file = makeRow({ file_unique_id: "f1" });
  render(<FileTable rows={[link, file]} {...base} onOpenLink={vi.fn()} />);
  const [linkTr, fileTr] = screen.getAllByRole("row").slice(1);
  const slots = (tr: HTMLElement) => [...tr.querySelectorAll("[data-slot-name]")].map((s) => s.getAttribute("data-slot-name") + ":" + (s.children.length > 0));
  expect(slots(linkTr)).toEqual(["open:true", "download:false"]); // non-YouTube link: no download
  expect(slots(fileTr)).toEqual(["open:false", "download:true"]);
});
```

(Add `fireEvent` to the RTL import.)

- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** `FileTable.tsx`. Key points (write the full component):
  - `<Table className="w-full table-fixed text-xs" style={{ minWidth: sum of widths + ACTIONS_WIDTH }}>` with a `<colgroup>`: one `<col style={{ width: columnWidth(widths, c) }} />` per column, then `<col style={{ width: ACTIONS_WIDTH }} />`.
  - Header cell per `COLUMNS` entry: `<TableHead scope="col" aria-sort={ariaSort} className="relative sticky top-0 z-10 h-auto border-b border-r border-border bg-card px-2 py-1.5 text-left align-middle text-xs font-medium uppercase text-muted-foreground">` containing `<button type="button" onClick={() => onSort(c.key)} className="flex w-full items-center gap-1 text-left uppercase">{c.label}{arrow}</button>` where arrow is `ChevronUp`/`ChevronDown` (lucide, `size-3`) only for the active key; `ariaSort = sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined`.
  - Resize handle inside each non-Actions header: `<span role="separator" aria-orientation="vertical" aria-label={"Resize " + c.label} onMouseDown={(e) => startResize(e, c)} className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-border" />` with

```tsx
const startResize = (e: React.MouseEvent, c: ColumnDef) => {
  e.preventDefault();
  e.stopPropagation();
  const startX = e.clientX;
  const startW = columnWidth(widths, c);
  const move = (ev: MouseEvent) => onResize(c.key, clampWidth(c, startW + ev.clientX - startX));
  const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
};
```

  - Actions header: plain `<TableHead className="… sticky right-0 border-l …">Actions</TableHead>` — no button, no handle.
  - Body cells: Type `<TableCell className="px-2 py-1 text-center">` with the dot; Name truncating; Size `text-left` (headers left-aligned → keep cells left too); Date; Username `<span className="block truncate">{r.row.sender_name ?? ""}</span>`.
  - Actions cell: two fixed slots in a flex row: `<span data-slot-name="open" className="inline-flex size-7 items-center justify-center">{isLink && <OpenButton/>}</span><span data-slot-name="download" className="inline-flex size-7 items-center justify-center">{showDownload && <DownloadButton/>}</span>` where `isLink = media_type === "link"`, `showDownload = isLink ? youtubeId(file_name ?? "") !== null : true` (non-link download keeps `disabled={r.unavailable}`). Keep the existing `stopPropagation` handlers, titles and aria-labels.
- [ ] **Step 4:** `pnpm test FileTable` green. Commit: `feat(desktop): resizable sortable file table with username and aligned actions`.

---

### Task 5: Accordion + TopicSections

**Files:**
- Create: `src/components/ui/accordion.tsx`, `src/components/TopicSections.tsx`, `src/components/TopicSections.test.tsx`

**Interfaces:**
- Consumes: `TopicSection` (Task 2), `FileTable` props (Task 4).
- Produces:

```ts
interface Props {
  chatId: number | null;
  sections: TopicSection[];
  topicNames: Map<number, string>;            // thread id → name
  collapsed: string[];                        // section keys "<chatId>:<id>"
  onCollapsedChange: (collapsed: string[]) => void;
  table: Omit<React.ComponentProps<typeof FileTable>, "rows">;
}
export const sectionKey = (chatId: number | null, id: string) => `${chatId}:${id}`;
```

- [ ] **Step 1: Failing tests** `TopicSections.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import TopicSections, { sectionKey } from "./TopicSections";
// row factory: copy makeRow from FileTable.test.tsx (export it there as `makeRow` and import).

const table = { widths: {}, sort: null, onSort: vi.fn(), onResize: vi.fn(), onDownload: vi.fn(), selectedUniqueId: null, onSelect: vi.fn() };
const sections = [
  { id: "general", threadId: null, rows: [makeRow({ file_name: "g.jpg", file_unique_id: "g" })] },
  { id: "7", threadId: 7, rows: [makeRow({ file_name: "t.jpg", file_unique_id: "t" })] },
  { id: "9", threadId: 9, rows: [makeRow({ file_name: "u.jpg", file_unique_id: "u" })] },
];
const render_ = (collapsed: string[] = [], onCollapsedChange = vi.fn()) =>
  render(<TopicSections chatId={1} sections={sections} topicNames={new Map([[7, "Releases"]])}
    collapsed={collapsed} onCollapsedChange={onCollapsedChange} table={table} />);

test("sections are named General / topic name / Topic <id>, all open by default", () => {
  render_();
  for (const n of ["General", "Releases", "Topic 9"]) expect(screen.getByText(n)).toBeInTheDocument();
  for (const f of ["g.jpg", "t.jpg", "u.jpg"]) expect(screen.getByText(f)).toBeVisible();
});

test("a collapsed section hides its table; other sections stay open", () => {
  render_([sectionKey(1, "7")]);
  expect(screen.queryByText("t.jpg")).not.toBeInTheDocument(); // see note below
  expect(screen.getByText("g.jpg")).toBeVisible();
});

test("toggling a section reports the new collapsed list", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render_([], onChange);
  await user.click(screen.getByRole("button", { name: /Releases/ }));
  expect(onChange).toHaveBeenLastCalledWith([sectionKey(1, "7")]);
});
```

(Replace the second test body with `expect(screen.queryByText("t.jpg")).not.toBeInTheDocument()` if Base UI unmounts closed panels, or `.not.toBeVisible()` if it hides them — run it and keep whichever the library does; assert one, not both.)

- [ ] **Step 2:** run → FAIL (module missing).
- [ ] **Step 3: Implement.** `ui/accordion.tsx` (same style as other `ui/` wrappers):

```tsx
"use client"
import { Accordion as A } from "@base-ui/react/accordion"
import { ChevronDown } from "lucide-react"
import { cn } from "cn"

const Accordion = (p: A.Root.Props) => <A.Root data-slot="accordion" {...p} />
const AccordionItem = ({ className, ...p }: A.Item.Props) => (
  <A.Item data-slot="accordion-item" className={cn("border-b border-border/50", className)} {...p} />
)
const AccordionTrigger = ({ className, children, ...p }: A.Trigger.Props) => (
  <A.Header className="flex">
    <A.Trigger data-slot="accordion-trigger"
      className={cn("group flex flex-1 items-center gap-2 px-2 py-2 text-left text-sm font-medium hover:bg-accent/50", className)} {...p}>
      <ChevronDown className="size-3.5 transition-transform group-aria-expanded:rotate-0 -rotate-90" />
      {children}
    </A.Trigger>
  </A.Header>
)
const AccordionPanel = ({ className, ...p }: A.Panel.Props) => (
  <A.Panel data-slot="accordion-panel" className={cn("overflow-hidden", className)} {...p} />
)
export { Accordion, AccordionItem, AccordionTrigger, AccordionPanel }
```

`TopicSections.tsx`: controlled accordion where **open = all section ids minus collapsed**:

```tsx
export const sectionKey = (chatId: number | null, id: string) => `${chatId}:${id}`;

export default function TopicSections({ chatId, sections, topicNames, collapsed, onCollapsedChange, table }: Props) {
  const open = sections.map((s) => s.id).filter((id) => !collapsed.includes(sectionKey(chatId, id)));
  const title = (s: TopicSection) =>
    s.threadId === null ? "General" : (topicNames.get(s.threadId) ?? `Topic ${s.threadId}`);
  return (
    <Accordion multiple value={open} onValueChange={(v: string[]) => {
      const ids = new Set(v);
      // Keep collapsed keys of other chats/sections not currently shown.
      const shown = new Set(sections.map((s) => sectionKey(chatId, s.id)));
      onCollapsedChange([
        ...collapsed.filter((k) => !shown.has(k)),
        ...sections.filter((s) => !ids.has(s.id)).map((s) => sectionKey(chatId, s.id)),
      ]);
    }}>
      {sections.map((s) => (
        <AccordionItem key={s.id} value={s.id}>
          <AccordionTrigger>{title(s)} <span className="text-xs font-normal text-muted-foreground">{s.rows.length}</span></AccordionTrigger>
          <AccordionPanel><FileTable rows={s.rows} {...table} /></AccordionPanel>
        </AccordionItem>
      ))}
    </Accordion>
  );
}
```

If tsc complains about `onValueChange`'s value type (`AccordionValue`), type the param as `unknown[]` and map `String`.
- [ ] **Step 4:** `pnpm test TopicSections` green + tsc. Commit: `feat(desktop): topic accordion sections`.

---

### Task 6: Wire into App, drop SortMenu, persist

**Files:**
- Modify: `src/App.tsx`, `src/App.test.tsx`, `src/mocks/mockRuntime.ts`
- Delete: `src/components/SortMenu.tsx`, `src/components/SortMenu.test.tsx`

**Interfaces:**
- Consumes: everything above; `chatsByServer` (existing) for topic names.

- [ ] **Step 1: Failing App tests** — in `App.test.tsx` (follow the file's existing setup for mocked `listFiles`/`fetchChats` and a selected chat):

```tsx
test("a forum chat renders topic sections; a plain chat renders one table", async () => {
  // rows: two with message_thread_id 7, one null; chats: group + topic {id: 7, parent_id: GROUP, name: "Releases"}
  // expect headings "General" and "Releases" visible
  // second case: all thread ids null → no "General" heading, a single table with the rows
});

test("clicking a header sorts and the choice is saved", async () => {
  // click "Size" header button → localStorage "tgarchive-ui-state-v1" JSON has sort {key:"size",dir:"asc"}
});
```

Write them against the existing helpers in that file (do not invent new harness code).

- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement in `App.tsx`:**
  - Remove `SortMenu` import/usage (the toolbar keeps `SearchBar`), remove `sortMode`/`SortMode`.
  - State: `const [sort, setSort] = useState<TableSort | null>(null)`, `const [columnWidths, setColumnWidths] = useState<ColumnWidths>({})`, `const [collapsedSections, setCollapsedSections] = useState<string[]>([])`; restore from `loadUiState` in the hydrate effect; add the three to the `saveUiState` object and its dependency list.
  - `const sortedRows = useMemo(() => sortRows(rows, sort), [rows, sort])`; `const sections = useMemo(() => groupByTopic(sortedRows), [sortedRows])` (sort is applied before grouping so it holds inside each section).
  - Topic names: `const topicNames = useMemo(() => { const list = selectedServerId ? chatsByServer[selectedServerId] : undefined; const m = new Map<number, string>(); if (Array.isArray(list)) for (const c of list) if (c.parent_id === selectedChatId && c.name) m.set(c.id, c.name); return m; }, [chatsByServer, selectedServerId, selectedChatId])`.
  - Table props object: `const tableProps = { widths: columnWidths, sort, onSort: (k: SortKey) => setSort((s) => nextSort(s, k)), onResize: (k: SortKey, w: number) => setColumnWidths((m) => ({ ...m, [k]: w })), onDownload: …, onOpenLink, selectedUniqueId: …, onSelect: setSelectedRow }`.
  - Render: `sections === null ? <FileTable rows={sortedRows} {...tableProps} /> : <TopicSections chatId={selectedChatId} sections={sections} topicNames={topicNames} collapsed={collapsedSections} onCollapsedChange={setCollapsedSections} table={tableProps} />`.
  - Mock runtime: give a few mock rows `sender_name` values and, for one chat, `message_thread_id` values so `?mock=1` shows sections.
  - `git rm src/components/SortMenu.tsx src/components/SortMenu.test.tsx`.
- [ ] **Step 4:** `pnpm exec tsc --noEmit`, `pnpm test`, `cd src-tauri && cargo test` all green; `pnpm exec vite build` succeeds. Commit: `feat(desktop): topic sections, header sorting and saved layout in the file list`.

---

### Task 7: Final check

- [ ] Full suites green (vitest, tsc, cargo); `git status` clean.
- [ ] Owner live check in a forum chat (resize → sort → collapse a section → quit → relaunch → layout restored). Report evidence; do not merge or push without explicit approval.

## Self-Review (spec coverage)

1 topic accordion, several open → T2/T5/T6. 2 no topics → single table → T2 (`null`) / T6. 3 headers left + uppercase → T4. 4 resizable + sortable, `-` = 0 → T2/T3/T4. 5 centered dot → T4. 6 widths + fixed Actions → T3/T4. 7 action slots → T4. 8 Username column → T4. Dropdown removal → T6. Persistence (collapsed, widths, sort; new sections open) → T3/T6. Types: `SortKey`, `TableSort`, `TopicSection`, `ColumnWidths`, `sectionKey` consistent across tasks.
