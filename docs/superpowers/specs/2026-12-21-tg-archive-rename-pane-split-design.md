# TG Archive rename + right-pane split — short design

- **Date:** 2026-12-21
- **Status:** approved
- **Branch:** `feature/tg-archive-rename-pane-split`

## Intent

Four owner requests plus one follow-up, all desktop-side:

1. The app is named **TG Archive** — rename the executable with it.
2. The right gutter (downloads aside) width is not remembered; persist it.
3. The preview island is tall and crops the image; split the right gutter
   **50/50 preview/downloads by default**, with the preview's min height
   showing the image plus the filename text below.
4. The border between the two islands is draggable up/down, respecting min
   heights for both.
5. Widening the gutter grows the image — padding left/right/top of the image
   stays equal.

## Decisions (owner-picked)

- Executable (bundle binary) name: **`TG Archive`** (with the space).
- The preview/download split **persists** across restarts, same store as the
  gutter width.
- Live-check fixes (post-review): thumbnails fetch the **largest** variant
  and upscale to fill the island (no natural-size cap); divider drag **down
  grows the preview**; divider gap back to **4px**.

## Design

**Rename.** `tauri.conf.json`: `productName` → `"TG Archive"`, window title →
`"TG Archive"`. The bundle binary follows `productName` (Tauri 2), so the exe
becomes `TG Archive.app` / `TG Archive.exe`. `index.html`: title →
`"TG Archive"` (today: "Tauri + React + Typescript"). The Cargo package name
and the pnpm name stay `desktop` — renaming them breaks `pnpm --filter
desktop` in docs/CI for no user-visible gain; CI uploads the NSIS exe by glob,
so release is unaffected. No new icons in scope.

**Persisted right-pane state.** `src/lib/uiState.ts` gains two validated
fields on the existing `UiState` (localStorage `tgarchive-ui-state-v1`):
`downloadsWidth: number` (default 320, the App.tsx clamp 240–560 applies) and
`previewHeight: number | null` — `null` = 50/50. Load/save wired in `App.tsx`
exactly like `sidebarWidth`.

**50/50 split + drag.** `DownloadsAside` lays the two islands out as
preview (owner height or 50%) / divider / downloads (fills the rest). A
horizontal handle between them reuses the `PaneResizer` pattern — it gains an
orientation option emitting Y deltas (`cursor-row-resize`,
`aria-orientation="horizontal"`), no new dependency. Drag updates
`previewHeight` in px, clamped against both islands' min heights (preview ≈
header + image + text ≈ 380px; downloads: header + one queue row); the clamp
uses the measured pane height, so a small window still honors both minimums.

**Image fills its island (request 5).** The preview island's image box fills
the space between paddings; the thumbnail scales with it (`w/h-full` +
`object-contain`, `max-h-72` removed). The original "grows up to natural
pixel size, then centers" call was overruled at the live check (owner:
AC failed — the ≤640px thumb the old picker chose never filled the island):
the MTProto picker now takes the **largest located variant** (was:
smallest in 200..=640), and the disk-cache key gained a `v2-` prefix
(`thumbs::cache_key`) so old small entries re-fetch instead of masking the
new rule.

**Divider fixes (live check).** The islands keep their pre-split 4px
separation: the h-1 handle is the whole gap (no extra `gap-1`). Drag
direction: the divider is the preview island's bottom edge — dragging
**down grows the preview** (same drag-the-edge-outward model as the
left/right gutters; arrow keys already follow the arrow).

**Icon views share the thumb layout (live check).** Non-previewable rows
(links, audio/voice, unavailable): the type icon centers in the same flex-1
box the image uses, and the name/URL stays pinned at the island's bottom.

**Arrow-key row navigation (live check).** Up/Down moves the row selection
through the visible rows in render order (`visibleRows`: sections skipped
when collapsed, plain chat = whole list) — at a section's end the jump goes
to the next section. The old behavior (arrows scroll the list) is gone:
the handler `preventDefault`s. No selection yet: Down picks the first row,
Up the last; clamped at the ends (no wrap). Focus in an input, textarea,
or on a button/separator keeps its own arrow behavior; the settings and
connect screens are excluded. The selection (preview updates as with a
click) scrolls into view via a `data-selected-row` row marker +
`scrollIntoView({ block: "nearest" })`. My calls, correctable.

**Sidebar rows pinned to item height (live check).** The server dot rows
(no content height when collapsed) get a fixed `h-8` — the same 32px an
expanded item row occupies — so the collapsed icon rail rows match the
expanded list.

**Duplicate links select per record (live check).** The server writes one
row per message but keys link rows by a stable URL hash, so equal links
share `file_unique_id` across records — not a data bug. Selection therefore
keys on the DB record `row.id` (highlight, `data-selected-row`, and the
arrow-nav cursor) instead of `file_unique_id`: only the clicked/navigated
row highlights, and Up/Down moves between duplicate records. Download
state stays keyed by `file_unique_id` (equal links share bytes).

## Goals / Non-goals

- Goals: correct name everywhere visible; remembered gutter width and split;
  no cropped previews; draggable split with both minimums honored.
- Non-goals: new app icons/assets; server or `packages/shared` changes;
  renaming Cargo/pnpm packages; a "reset split" control.

## Risk

Tauri 2's `productName` → binary naming is config-level; verified by a local
`tauri build` bundle name check if needed. macOS dev-mode window still runs
from the cargo binary name — only bundled artifacts show the new name.

## Verification

Vitest: `uiState` roundtrip of the two new fields (defaults on stale/corrupt
data); `DownloadsAside` renders the divider and honors min-height clamps;
`PaneResizer` horizontal mode emits Y deltas. Owner live check: resize gutter
and split, restart, confirm both remembered and the image grows evenly.
