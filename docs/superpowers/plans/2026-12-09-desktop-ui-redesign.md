# Desktop UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reshape the desktop app from a centered card column into a windowed layout: fixed-height filter bar at top, collapsible left sidebar (Settings at the bottom), a scrollable file table as the main space, and a collapsible right downloads panel with per-item progress/history actions.

**Architecture:** App.tsx becomes a 3-region flex layout under a fixed top bar. New components: `AppSidebar` (left), `FileTable` (main), plus a QueuePanel refactor into a right-hand panel. Filters keep their state logic in App. New Rust commands: per-item pause/resume, reveal-in-folder, open-file (all thin wrappers over existing Queue / `tauri-plugin-opener`).

**Tech Stack:** React 19 + shadcn/ui (radix) + Tailwind v4 + lucide-react; Tauri 2 Rust backend (vitest + testing-library, `cargo test`).

**Spec:** User request from chat, 2026-12-09 (reproduced below so it travels with the plan):

> 1. Introduce the collapsible sidebar on the left. For now, it contains only the settings at the bottom.
> 2. Organize the filter bar as a panel stuck to the window top with fixed height.
> 3. Make the media type filters with different colors, designed for the dark app theme. The items might be the same gray color with a colored dot/circle on the left, per the screenshot example. Include the All option at the beginning.
> 4. The main space of the screen is the scrollable table with columns: type (reflects the circle with the media type color); file name; file size; created at; actions — stuck to the right.
> 5. The actions are download only for now.
> 6. Also the download progress/history panel: a collapsible sidebar on the right. If the file is downloaded: file name with buttons on the right [show in the folder] and [open]. If in progress: green progress bar with the file name under it and buttons on the right [pause/resume], [cancel]. All buttons are icons only.

## Design decisions (locked by this plan)

- **Album grouping leaves the main view.** The flat table lists one row per file. `groupAlbums`/`albumCaption` stay in `catalog.ts` (still covered by `catalog.test.ts`) for possible future reuse; `CatalogList.tsx` and its test are deleted.
- **"Created at" column shows `formatDate(row.message_date)`** — the Telegram message date, matching what the current UI shows (created_at is DB-insert time, less useful).
- Per-item pause/resume is a real Rust change. Pause applies to active and queued items via a new `paused_items` set on `Queue`; existing global `pause_all`/`resume_all` stay (tests + command compat).
- Reveal/open go through two new Rust commands wrapping `tauri_plugin_opener::{reveal_item_in_dir, open_path}` — avoids JS-side opener ACL/scope issues with user-chosen directories, and matches the codebase's command-wrapper pattern. No capability JSON change needed.
- Buttons are icon-only: `Download`, `Pause`, `Play`, `X`, `FolderOpen`, `ExternalLink` from lucide-react, `variant="ghost" size="icon"` with a `title`; `aria-label` mirrors `title`. Download history is in-memory only (done items remain listed until app restart), same as today.

## Global Constraints

- Dark theme is driven by `prefers-color-scheme` only — `index.css` uses no `.dark` class; do not introduce one.
- All styling via Tailwind v4 utility classes and existing shadcn tokens (`--color-*`); no new CSS file, no `App.css` (deleted in the previous migration).
- All Tauri interaction goes through `src/lib/tauri.ts` wrappers (components never call `invoke` directly).
- Icons: lucide-react only.
- Tests: vitest (`cd apps/desktop && pnpm test`), Rust: `export PATH="$HOME/.cargo/bin:$PATH" && cargo test` in `apps/desktop/src-tauri`.
- `tsc && vite build` must stay green; 34 existing tests must remain green.

## Review Focus

1. **Row with `file_name: null`** — Type/Name columns and downloads panel must show `file_unique_id` instead; nothing crashes. (Pinned: FileTable test, DownloadsPanel test.)
2. **`unavailable` rows** — download icon disabled, no `enqueue_download` call; row still renders normally. (Pinned: FileTable test.)
3. **Active download before size probe (`total === 0`)** — no progress bar, no NaN; pause/cancel icons still callable; bar appears on first progress event. (Pinned: DownloadsPanel test.)
4. **Done item with `total === 0`** — item switches to done row state (no bar) when the done event carries a path. (Pinned: DownloadsPanel test.)
5. **Reveal/open on a deleted file** — Rust command returns `Err` string; UI button click does not throw. (Pinned: Rust unit test.)
6. **Long file names** — truncate in table cells and in the panel (`truncate` + `min-w-0` chain); table keeps horizontal scroll. (Pinned: FileTable test.)

---

### Task 1: Media type colors + filter pills with All option

**Files:**
- Create: `apps/desktop/src/lib/mediaTypeColors.ts`
- Modify: `apps/desktop/src/components/MediaTypeFilter.tsx`
- Test: `apps/desktop/src/components/MediaTypeFilter.test.tsx`
- Test: `apps/desktop/src/lib/mediaTypeColors.test.ts`

**Interfaces:**
- Consumes: `MEDIA_TYPES` from `@tgarchive/shared`.
- Produces: `mediaTypeDotClass(type: string): string` — one of the static Tailwind literals in `MEDIA_TYPE_DOTS` (used by Task 1 UI and Task 3 table); a `Record<typeof MEDIA_TYPES[number], string>`.

- [ ] **Step 1: Write the failing test for the color map** — `mediaTypeColors.test.ts`: every entry of `MEDIA_TYPES` has a non-empty dot class, and the class strings are among the literals defined in the map (e.g. expect `"bg-emerald-400"` for `photo`; assert `MEDIA_TYPES.every((t) => MEDIA_TYPE_DOTS[t].startsWith("bg-"))`).
- [ ] **Step 2: Run test to verify it fails** — `cd apps/desktop && pnpm test -- mediaTypeColors` → FAIL (module not found).
- [ ] **Step 3: Implement `mediaTypeColors.ts`** — export `MEDIA_TYPE_DOTS` map (full literal strings so Tailwind v4 detects them) and `mediaTypeDotClass(type)` that falls back to `"bg-neutral-400"` for unknown types. Colors, dark-theme visible: photo `bg-emerald-400`, document `bg-blue-400`, video `bg-violet-400`, audio `bg-sky-400`, voice `bg-amber-400`, video_note `bg-orange-400`, animation `bg-pink-400`, sticker `bg-yellow-400`.
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Write failing UI tests** in `MediaTypeFilter.test.tsx` — extend the existing file: (a) first toggle item is `All` and activating it calls `onFilter(null)`; (b) each media-type item renders a dot element whose class comes from `mediaTypeDotClass(type)` (assert dot span classes for one representative type, e.g. `photo`); (c) selecting `video` calls `onFilter("video")`.
- [ ] **Step 6: Run tests to verify they fail.**
- [ ] **Step 7: Implement the filter redesign** — keep `ToggleGroup`/`ToggleGroupItem` (props unchanged: `active: string | null`, `onFilter`). Add `All` as `<ToggleGroupItem value="">All</ToggleGroupItem>` first. Render each type item as: `<span aria-hidden className={`size-2 rounded-full ${mediaTypeDotClass(type)}`}/><span>{type}</span>` inside the item; text stays `text-muted-foreground` gray (inherit existing variant styling — no per-item value-based coloring). Item shape: pill (`rounded-full`) matching the screenshot (gray text + leading dot).
- [ ] **Step 8: Run tests to verify they pass** — `pnpm test -- MediaTypeFilter mediaTypeColors`.
- [ ] **Step 9: Commit** — `git add apps/desktop/src/lib/mediaTypeColors* apps/desktop/src/components/MediaTypeFilter* && git commit -m "feat(desktop): colored-dot media type filters with All option"`

### Task 2: Layout shell — fixed filter bar, collapsible left sidebar

**Files:**
- Create: `apps/desktop/src/components/AppSidebar.tsx` + `AppSidebar.test.tsx`
- Create: `apps/desktop/src/components/FilterBar.tsx` + `FilterBar.test.tsx`
- Modify: `apps/desktop/src/App.tsx`

**Interfaces:**
- Consumes: existing `SearchBar` (`onSearch`), redesigned `MediaTypeFilter`, `SettingsScreen` props (`onConfigured`, `onClose`).
- Produces: — `AppSidebar({ onOpenSettings }: { onOpenSettings: () => void })`; internal `collapsed: boolean` state, no props for it. — `FilterBar` renders `SearchBar` + `MediaTypeFilter` only (App keeps owning their state, passing children? No — App passes value callbacks: `<FilterBar onSearch={setQ} active={mediaType} onFilter={setMediaType} onToggleDownloads={...}/>`; `onToggleDownloads` prop is added in Task 6 and may be absent (optional) until then).
- Layout contract (Task 3 & 6 build inside it): App renders `<div className="flex h-screen flex-col"> <header className="h-14 shrink-0 border-b px-4 flex items-center gap-2"> <FilterBar/> </header> <div className="flex min-h-0 flex-1"> <AppSidebar/> <main className="min-w-0 flex-1 overflow-auto">{children: rows + FileTable}</main> (Task 6 appends the right panel here) </div> </div>`. Scrolling regions must use `min-h-0`/`min-w-0` so they clip instead of growing.

- [ ] **Step 1: Write failing AppSidebar tests** — renders a Settings button labelled "Settings" (title on the icon button in collapsed mode, visible text in expanded mode); clicking it calls `onOpenSettings`; clicking the collapse toggle (chevron) switches between expanded (w-48, text label) and collapsed (icon-only rail) — assert by re-querying the Settings element (text vs icon-only).
- [ ] **Step 2: Run tests to verify they fail.**
- [ ] **Step 3: Implement `AppSidebar.tsx`** — `<aside>` fixed width `w-48` expanded / `w-12` collapsed (own state, default expanded), full height, `shrink-0 border-r flex flex-col justify-between`; top: a collapse toggle button (`ChevronLeft`/`ChevronRight` ghost icon); bottom: Settings button (`Settings` icon + text in expanded mode, icon-only with `title="Settings"` collapsed) → `onOpenSettings`.
- [ ] **Step 4: Run tests to verify they pass.**
- [ ] **Step 5: Write failing FilterBar test** — renders the search input placeholder and the `All` + type toggles; calls back on search input (reuse the pattern of `SearchBar.test.tsx`).
- [ ] **Step 6: Run tests to verify they fail.**
- [ ] **Step 7: Implement `FilterBar.tsx`** — passive composition: `<div className="flex w-full items-center gap-2"> <SearchBar onSearch={onSearch}/> <MediaTypeFilter active={active} onFilter={onFilter}/></div>` (+ `onToggleDownloads` icon button placeholder slot on the right, wired in Task 6; omit until Task 6 if it keeps Task 2 testable — the layout header just renders FilterBar).
- [ ] **Step 8: Run tests to verify they pass.**
- [ ] **Step 9: Restructure App.tsx** — replace the `<main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">` root with the layout contract above; keep `showSettings` → `SettingsScreen` full-window replacement as-is; keep the toolbar's old inline Settings button removed (now opened from the sidebar); temp-park the current `CatalogList` render inside `<main>` unchanged (replaced next task); move `<QueuePanel>` under `<main>` unchanged for now (Task 6 relocates it).
- [ ] **Step 10: Run the desktop suite** — `pnpm test` → all pass (App isn't unit-tested; suite covers moved components).
- [ ] **Step 11: Commit** — `git commit -m "feat(desktop): window layout shell — fixed filter bar, collapsible left sidebar"`

### Task 3: FileTable — scrollable main table

**Files:**
- Create: `apps/desktop/src/components/FileTable.tsx` + `FileTable.test.tsx`
- Modify: `apps/desktop/src/App.tsx`
- Delete: `apps/desktop/src/components/CatalogList.tsx`, `apps/desktop/src/components/CatalogList.test.tsx`

**Interfaces:**
- Consumes: `CatalogRow` from `catalog.ts`; `mediaTypeDotClass` from Task 1; `formatBytes`/`formatDate` from `lib/format.ts`; existing `onDownload([row])` protocol.
- Produces: `FileTable({ rows, onDownload }: { rows: CatalogRow[]; onDownload: (rows: CatalogRow["row"][]) => void })` — flat, in given order (App keeps passing `groupAlbums(rows)`? No: **App passes `rows` directly**; album usage of `groupAlbums` ends here, helpers stay in `catalog.ts` for their unit tests).

- [ ] **Step 1: Write failing tests** — `FileTable.test.tsx`: (a) header cells are `Type, File name, Size, Created at, Actions`; (b) a row for a `photo` row with name shows a leading dot with `mediaTypeDotClass("photo")` and the name; (c) size renders via `formatBytes(file_size)`; (d) date renders via `formatDate(message_date)`; (e) a download icon button per row calls `onDownload([row])` once; (f) `unavailable` row's download button is disabled and click does not call `onDownload` (Review Focus 2); (g) `file_name: null` row shows `file_unique_id` (Review Focus 1); (h) long-name row renders truncated (element has class `truncate`).
- [ ] **Step 2: Run tests to verify they fail.**
- [ ] **Step 3: Implement `FileTable.tsx`** — semantic `<table className="w-full text-sm">`; thead `sticky top-0 z-10 bg-background` (`th` gray uppercase-free, `text-muted-foreground text-xs`); columns: Type (`w-10` — dot only, `<span className={mediaTypeDotClass(row.row.media_type)} aria-hidden>` as a small circle `size-2.5 rounded-full`), File name (`max-w-0` + `truncate`), Size (`formatBytes(file_size)`, `whitespace-nowrap text-right`), Created at (`formatDate(message_date)`, `whitespace-nowrap`), Actions (`sticky right-0 bg-background border-l z-10` on both `th`/`td`). Row hover `hover:bg-accent/50`, `border-b`. Action cell: single Download icon button (`ghost size-icon` + `title="Download"`, `disabled={row.unavailable}`), calls `onDownload([row.row])`. Rows are plain `CatalogRow` values, no album cards.
- [ ] **Step 4: Run tests to verify they pass.**
- [ ] **Step 5: Swap into App** — delete `CatalogList` and its test; remove `groupAlbums`/album imports from App; render `<FileTable rows={rows} onDownload={(r) => void onDownload(r)}/>` inside `<main>`; keep loading/error/empty paragraphs above the table.
- [ ] **Step 6: Run suite** — `pnpm test` → 34−2 (CatalogList tests deleted) + new tests pass; `pnpm build` (tsc) green.
- [ ] **Step 7: Commit** — `git commit -m "feat(desktop): scrollable FileTable with type-dot, size, date, right-stuck download column"`

### Task 4: Rust — per-item pause/resume

**Files:**
- Modify: `apps/desktop/src-tauri/src/downloader.rs` (Queue struct ~line 80: `paused: AtomicBool`, `cancelled: Mutex<HashSet<String>>`)
- Modify: `apps/desktop/src-tauri/src/commands.rs` (~line 212: `pause_downloads`, `resume_downloads`, `cancel_download` — the new commands join them)
- Modify: `apps/desktop/src-tauri/src/lib.rs` (`generate_handler!` list ~line 82)
- Test: in-module tests in `downloader.rs` (existing flood/pause tests live there)

**Interfaces:**
- Consumes: existing `Queue { paused: AtomicBool, cancelled: Mutex<HashSet<String>> }` with `pause_all`/`resume_all`/`cancel`.
- Produces: `Queue::pause_item(&self, id: &str)`, `Queue::resume_item(&self, id: &str)`; Tauri commands `pause_download(id: String)`, `resume_download(id: String)`; `tauri.ts` exports `pauseDownload`, `resumeDownload` (added in Task 4 or Task 6 — add here).
- Semantics: `paused_items: Mutex<HashSet<String>>` alongside the existing global flag. Worker's wait conditions become `paused_flag || paused_items.contains(&id)` in **both** places global `paused` is consulted today: the pre-take wait in `run()` (blocks that queued item until resumed; later items queue behind it) and the mid-stream/flood wait inside `process()`. Global `pause_all`/`resume_all` keep their exact current behavior.

- [ ] **Step 1: Write the failing Rust test** (pattern: the existing `flood_pauses_queue_then_resumes_from_boundary` test): enqueue item 1 then item 2 against the fake source/sink; call `pause_item(id1)` before `run()`; run; assert **no** `Done` event arrives within the drive-tick budget for item 1 while item 1 stays paused (fake sleeper, no progress events); then `resume_item(id1)`; assert `Done` for item 1 then item 2 in order.
- [ ] **Step 2: Run test to verify it fails** — `export PATH="$HOME/.cargo/bin:$PATH" && cargo test pause_item -- --nocapture` in `apps/desktop/src-tauri` → FAIL (no method).
- [ ] **Step 3: Implement** — add the set + two methods; thread the joint-paused predicate through both wait sites listed above; do not change flood logic.
- [ ] **Step 4: Run full Rust suite** — `cargo test` (new test passes, existing flood/pause/cancel tests still pass).
- [ ] **Step 5: Add commands + registration** — `pause_download`/`resume_download` in `commands.rs` mirroring `pause_downloads`; register in `lib.rs` `generate_handler!`.
- [ ] **Step 6: Add `tauri.ts` wrappers** — `export const pauseDownload = (id: string): Promise<void> => invoke("pause_download", { id });` and `resumeDownload` same shape.
- [ ] **Step 7: Commit** — `git commit -m "feat(desktop-tauri): per-item pause/resume download commands"`

### Task 5: Rust — reveal-in-folder and open-file commands

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs` (handler list)
- Create: `apps/desktop/src-tauri/src/reveal.rs` (extractable unit, so it has tests without a Tauri session)

**Interfaces:**
- Consumes: crate dep `tauri-plugin-opener = "2"` (already in `Cargo.toml`, initialized in `lib.rs:16`).
- Produces: `reveal_in_folder(path: String)`, `open_file(path: String)` Tauri commands (return `Result<(), String>`); `revealer::reveal(path) / open(path)` pure functions; `tauri.ts` exports `revealInFolder(path: string): Promise<void>` and `openFile(path: string): Promise<void>`.

- [ ] **Step 1: Write the failing Rust test** in `reveal.rs` — against a temp-dir file that exists, `reveal(path)` returns `Ok(())` (plugin calls resolve to spawn+ignore semantics); against a path that does not exist, returns `Err` containing the path (Review Focus 5) — if the plugin's API cannot signal missing-file, normalize first: check `Path::exists()` in the pure function and return the Err yourself before delegating.
- [ ] **Step 2: Run test to verify it fails** — `cargo test reveal`.
- [ ] **Step 3: Implement `reveal.rs`** — `pub fn reveal(path: &str) -> Result<(), String>` and `pub fn open(path: &str) -> Result<(), String>`: verify existence (reveal: the file; open: the file), then call `tauri_plugin_opener::reveal_item_in_dir` / `tauri_plugin_opener::open_path`; map errors to `format!("{e}")` strings with the path prefix. Commands are `Result<(), String>` passthroughs (command-style mirroring `test_connection`).
- [ ] **Step 4: Run tests, register commands, add tauri.ts wrappers** — `cargo test` green; add both to `generate_handler!`; add the two `invoke` wrappers to `tauri.ts` (Task 4's commit adds `pauseDownload`/`resumeDownload`; this commit adds these two).
- [ ] **Step 5: Commit** — `git commit -m "feat(desktop-tauri): reveal-in-folder and open-file commands via opener plugin"`

### Task 6: Downloads panel — right sidebar, per-item icon actions

**Files:**
- Modify: `apps/desktop/src/components/QueuePanel.tsx` (rename to `DownloadsPanel.tsx` + `DownloadsPanel.test.tsx`; remove old files)
- Modify: `apps/desktop/src/App.tsx` (mount in layout)

**Interfaces:**
- Consumes: `listen("download://done")` event `{ id, path }` (payload's `path` starts being stored); `pauseDownload(id)`/`resumeDownload(id)`/`cancelDownload(id)`/`revealInFolder(path)`/`openFile(path)` from `tauri.ts`; `Progress`/`Badge`/`Button` shadcn; `mediaTypeDotClass` (optional leading dot per item, same map as filters).
- Produces: `DownloadsPanel({ namesByUniqueId }: { namesByUniqueId: Map<string, string> | null })` — same name-resolution idea as the current QueuePanel.
- App wiring: `<main>` row gains a right sibling; App owns `downloadsOpen: boolean` state (default `true`), passes `onToggleDownloads={() => setDownloadsOpen(!downloadsOpen)}` into FilterBar's right-side button (`PanelRight` icon), and renders either `<DownloadsPanel/>` in a `w-80 shrink-0 border-l flex flex-col overflow-auto` aside or nothing when collapsed.

- [ ] **Step 1: Write failing tests** (rename file from `QueuePanel.test.tsx`, keep its existing passing cases: progress upserts, done/failed state changes — they pin the event plumbing): (a) done item renders the file name and `FolderOpen` + `ExternalLink` icon buttons that call `revealInFolder(path)` / `openFile(path)` with the done event's path (mock `@tauri-apps/api/core` invoke as the existing tests do); (b) active item with `total > 0` renders a `Progress` bar (assert progress element present) with value scaled `bytes/total`, file name under/beside it, and `Pause` + `X` icon buttons calling `pauseDownload(id)` / `cancelDownload(id)`; (c) paused item (test via a paused-looking state if the panel tracks it, else: clicking Pause then emitting no further events asserts the pause call) — minimum: the `Play` icon appears after pause is clicked (panel keeps per-item `paused` client state toggled onClick); (d) `total === 0` active item: no bar rendered, pause/cancel still present (Review Focus 3); (e) done transition after previous active state with total: bar disappears and open/reveal buttons appear (Review Focus 4); (f) failed item shows the error text and only cancel (Review Focus on failed rows); (g) name falls back to `file_unique_id` when `namesByUniqueId` lacks the id (Review Focus 1).
- [ ] **Step 2: Run tests to verify they fail.**
- [ ] **Step 3: Implement the panel** — per item row: active → `<Progress value={(bytes/total)*100}/>` (indicator green: `className="[&>div]:bg-emerald-500"` on Progress) then name; done → name left, folder/open icon buttons right; buttons all `variant="ghost" size="icon"` + `title`; header row `Downloads` + collapse affordance not duplicated here (App's FilterBar button owns collapsing — the panel itself doesn't need internal collapse state). Keep flood banner (restyled to `bg-amber-950/40 text-amber-200` since dark by default) and SpeedLine. Remove the global pause/resume buttons this panel previously rendered — per-item only now.
- [ ] **Step 4: Run tests to verify they pass** — `pnpm test -- DownloadsPanel`.
- [ ] **Step 5: Wire into App** — add `downloadsOpen` state, `onToggleDownloads` prop through `FilterBar` (Task 2 reserved the prop), mount the aside per the layout contract in Task 2; `FileTable` `<main>` and the panel sit side-by-side with the left sidebar.
- [ ] **Step 6: Full verification** — `pnpm test` all green, `pnpm build` (tsc+vite) green, `cargo test` green; run `pnpm tauri dev` manually: settings from left sidebar opens SettingsScreen, filters change results, download runs with green bar, done item reveals/opens, pause/resume/cancel work, both sidebars collapse.
- [ ] **Step 7: Commit** — `git commit -m "feat(desktop): right collapsible downloads panel with per-item icon actions and history"`
