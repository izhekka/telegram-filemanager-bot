import { MEDIA_TYPES } from "@tgarchive/shared";
import type { SortKey, TableSort } from "../catalog";
import type { ColumnWidths } from "./tableColumns";

/**
 * Persisted left-panel UI state (requirement 7): what servers are
 * expanded/collapsed and what server/chat is selected. Stored in the webview's
 * localStorage; corrupt or stale entries degrade to defaults.
 */

export interface UiState {
  selectedServerId: string | null;
  selectedChatId: number | null;
  expandedServerIds: string[];
  /** Left gutter (sidebar) width in px, persisted across restarts. */
  sidebarWidth: number;
  /** Right gutter (downloads aside) width in px, persisted across restarts. */
  downloadsWidth: number;
  /** Preview island height in px inside the right gutter; null = 50/50. */
  previewHeight: number | null;
  /** File types shown in the filter panel/catalog; undefined = all. */
  visibleTypes?: string[];
  /** Closed topic sections ("<chatId>:<id>"); absent = open, so new ones open. */
  collapsedSections: string[];
  /** Resized column widths by column key; absent = default. */
  columnWidths: ColumnWidths;
  /** Active header sort; null = API order. */
  sort: TableSort | null;
}

const SORT_KEYS = ["type", "name", "size", "date", "user"];

const KEY = "tgarchive-ui-state-v1";

const DEFAULTS: UiState = {
  selectedServerId: null,
  selectedChatId: null,
  expandedServerIds: [],
  sidebarWidth: 160,
  downloadsWidth: 320,
  previewHeight: null,
  collapsedSections: [],
  columnWidths: {},
  sort: null,
};

/**
 * Restore the UI state, dropping ids that no longer exist (a server deleted
 * elsewhere, or an older format). `serverIds` is the current server list.
 */
export function loadUiState(serverIds: string[]): UiState {
  return withVisibleTypes(rawLoad(serverIds));
}

function rawLoad(serverIds: string[]): UiState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return { ...DEFAULTS };
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return { ...DEFAULTS };
    const o = v as Record<string, unknown>;
    const selectedServerId =
      typeof o.selectedServerId === "string" && serverIds.includes(o.selectedServerId)
        ? o.selectedServerId
        : null;
    // A chat is only meaningful together with its server.
    const selectedChatId =
      selectedServerId !== null && typeof o.selectedChatId === "number"
        ? o.selectedChatId
        : null;
    const expandedServerIds = Array.isArray(o.expandedServerIds)
      ? o.expandedServerIds.filter(
          (x): x is string => typeof x === "string" && serverIds.includes(x),
        )
      : [];
    const sidebarWidth =
      typeof o.sidebarWidth === "number" && Number.isFinite(o.sidebarWidth)
        ? o.sidebarWidth
        : DEFAULTS.sidebarWidth;
    const downloadsWidth =
      typeof o.downloadsWidth === "number" && Number.isFinite(o.downloadsWidth)
        ? o.downloadsWidth
        : DEFAULTS.downloadsWidth;
    const previewHeight =
      typeof o.previewHeight === "number" && Number.isFinite(o.previewHeight)
        ? o.previewHeight
        : null;
    const visibleTypes = Array.isArray(o.visibleTypes)
      ? o.visibleTypes.filter((x): x is string => typeof x === "string")
      : undefined;
    const collapsedSections = Array.isArray(o.collapsedSections)
      ? o.collapsedSections.filter((x): x is string => typeof x === "string")
      : [];
    const columnWidths: ColumnWidths = {};
    if (typeof o.columnWidths === "object" && o.columnWidths !== null) {
      for (const [k, v] of Object.entries(o.columnWidths)) {
        if (typeof v === "number" && Number.isFinite(v)) columnWidths[k] = v;
      }
    }
    const sv = o.sort as { key?: unknown; dir?: unknown } | null | undefined;
    const sort: TableSort | null =
      sv && SORT_KEYS.includes(sv.key as string) && (sv.dir === "asc" || sv.dir === "desc")
        ? { key: sv.key as SortKey, dir: sv.dir }
        : null;
    return {
      selectedServerId,
      selectedChatId,
      expandedServerIds,
      sidebarWidth,
      downloadsWidth,
      previewHeight,
      visibleTypes,
      collapsedSections,
      columnWidths,
      sort,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Drop unknown/absent type values; undefined stays undefined (= all). */
function withVisibleTypes(state: UiState): UiState {
  if (state.visibleTypes === undefined) return state;
  const known = new Set<string>(MEDIA_TYPES);
  state.visibleTypes = [
    ...new Set(state.visibleTypes.filter((t): t is string => known.has(t))),
  ];
  return state;
}

export function saveUiState(state: UiState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Quota/private-mode storage: UI state persistence is best-effort.
  }
}
