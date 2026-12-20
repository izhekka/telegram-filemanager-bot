import { loadUiState, saveUiState, type UiState } from "./uiState";

beforeEach(() => localStorage.clear());

// Table-layout defaults (collapsed sections, widths, sort).
const LAYOUT = { collapsedSections: [], columnWidths: {}, sort: null };
// Right-pane defaults (gutter width; preview split height, null = 50/50).
const PANE = { downloadsWidth: 320, previewHeight: null };

test("round-trips the ui state", () => {
  const state: UiState = {
    selectedServerId: "srv-1",
    selectedChatId: -100111,
    expandedServerIds: ["srv-1", "srv-2"],
    sidebarWidth: 220,
    downloadsWidth: 480,
    previewHeight: 420,
    ...LAYOUT,
  };
  saveUiState(state);
  expect(loadUiState(["srv-1", "srv-2"])).toEqual(state);
});

test("missing key → defaults", () => {
  expect(loadUiState(["srv-1"])).toEqual({
    selectedServerId: null,
    selectedChatId: null,
    expandedServerIds: [],
    sidebarWidth: 160,
    ...PANE,
    ...LAYOUT,
  });
});

test("corrupt JSON → defaults", () => {
  localStorage.setItem("tgarchive-ui-state-v1", "{oops");
  expect(loadUiState(["srv-1"])).toEqual({
    selectedServerId: null,
    selectedChatId: null,
    expandedServerIds: [],
    sidebarWidth: 160,
    ...PANE,
    ...LAYOUT,
  });
});

test("non-object JSON → defaults", () => {
  localStorage.setItem("tgarchive-ui-state-v1", "42");
  expect(loadUiState(["srv-1"]).selectedServerId).toBeNull();
});

test("dangling server ids are dropped on restore — and the chat with them", () => {
  saveUiState({
    selectedServerId: "gone",
    selectedChatId: -100111,
    expandedServerIds: ["gone", "srv-1"],
    sidebarWidth: 160,
    ...PANE,
    ...LAYOUT,
  });
  expect(loadUiState(["srv-1"])).toEqual({
    selectedServerId: null,
    selectedChatId: null,
    expandedServerIds: ["srv-1"],
    sidebarWidth: 160,
    ...PANE,
    ...LAYOUT,
  });
});

test("non-string expansion entries are dropped", () => {
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({ selectedServerId: "srv-1", expandedServerIds: [1, "srv-1"] }),
  );
  expect(loadUiState(["srv-1"]).expandedServerIds).toEqual(["srv-1"]);
});

test("visibleTypes round-trips and invalid entries are dropped", () => {
  saveUiState({
    selectedServerId: null,
    selectedChatId: null,
    expandedServerIds: [],
    sidebarWidth: 160,
    ...PANE,
    ...LAYOUT,
    visibleTypes: ["photo", "link", "blob", 42 as unknown as string],
  });
  expect(loadUiState([]).visibleTypes).toEqual(["photo", "link"]);
});

test("visibleTypes absent stays undefined (all types visible)", () => {
  expect(loadUiState([]).visibleTypes).toBeUndefined();
});

test("visibleTypes empty array means hide everything", () => {
  saveUiState({
    selectedServerId: null,
    selectedChatId: null,
    expandedServerIds: [],
    sidebarWidth: 160,
    ...PANE,
    ...LAYOUT,
    visibleTypes: [],
  });
  expect(loadUiState([]).visibleTypes).toEqual([]);
});

test("table layout round-trips; bad values fall back to defaults", () => {
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({
      collapsedSections: ["1:2", 5],
      columnWidths: { name: 300, size: "x" },
      sort: { key: "size", dir: "desc" },
    }),
  );
  const s = loadUiState([]);
  expect(s.collapsedSections).toEqual(["1:2"]);
  expect(s.columnWidths).toEqual({ name: 300 });
  expect(s.sort).toEqual({ key: "size", dir: "desc" });
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({ sort: { key: "nope", dir: "asc" } }),
  );
  expect(loadUiState([]).sort).toBeNull();
});

test("downloadsWidth/previewHeight non-numeric → defaults", () => {
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({ downloadsWidth: "wide", previewHeight: "tall" }),
  );
  const s = loadUiState([]);
  expect(s.downloadsWidth).toBe(320);
  expect(s.previewHeight).toBeNull();
});
