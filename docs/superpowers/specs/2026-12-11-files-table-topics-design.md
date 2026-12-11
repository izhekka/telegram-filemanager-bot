# File table: topic sections, resizable/sortable columns — short design

- **Date:** 2026-12-11
- **Status:** awaiting owner approval
- **Branch:** `feature/files-table-topics`

## Intent

Group files by Telegram topic, and make the table columns resizable and
sortable, with a cleaner header and action layout.

## Decisions (owner-picked)

- Header sorting replaces the toolbar **Sort dropdown** (removed).
- Accordion sections start **all open**; collapsed sections, column widths
  and sort are **persisted**; new sections are open by default.

## Design

**Data.** Add `message_thread_id: Option<i64>` to the desktop row (Rust
`types::MediaFileRow`, TS `CatalogRow.row`) — additive, the server already
sends it. Topic names come from the already-loaded chats list
(`parent_id === selected chat id`); a null name shows `Topic <id>`.

**Sections.** If any loaded row has a thread id → accordion, one section
per topic (header: name + file count), several open at once; rows without a
thread id go in `General` (first), then topics by id. Sections with no rows
after search/type filter are hidden. No row has a thread id → the single
table, as today.

**Columns.** Type · File name · Size · Created at · Username
(`sender_name`, between Created at and Actions) · Actions.
- Headers: left-aligned, uppercase.
- Type dot centered horizontally.
- Defaults: File name wide; Size and Created at narrow; Actions fixed
  (two icon slots), not resizable and not sortable.
- Resize: drag handle on every other header; one width set shared by all
  sections so columns line up (hand-built, no new dependency).
- Sort: click header → ascending → descending → off (API order). One sort
  shared by all sections, applied within each. `-` size (links) sorts as 0.
- Actions: two fixed slots — Open, Download. An icon type always sits in
  its own column; a row without that action leaves the slot empty.

**Persistence** (`uiState`, localStorage): `collapsedSections` (keys
`<chatId>:<threadId|general>`), `columnWidths`, `sort`. Corrupt/unknown
values fall back to defaults.

**Cleanup.** Remove `SortMenu` + its test, `SortMode`, old `sortRows`
(replaced by a key/direction sort); add `ui/accordion.tsx` on Base UI.

## Goals / Non-goals

- Goals: all eight requested table changes; settings survive restarts.
- Non-goals: topic rows in the sidebar, drag-reorder columns, per-section
  sort/widths, server changes, a column-visibility menu.

## Verification

Vitest: sort (all columns, `-` as 0, off), grouping/ordering/hiding,
single table without topics, action slots alignment, uiState round-trip +
corrupt input, header labels/alignment. Rust: row deserializes with and
without `message_thread_id`. Owner live check in a forum chat.
