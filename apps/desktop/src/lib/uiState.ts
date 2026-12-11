import { MEDIA_TYPES } from "@tgarchive/shared";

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
  /** File types shown in the filter panel/catalog; undefined = all. */
  visibleTypes?: string[];
}

const KEY = "tgarchive-ui-state-v1";

const DEFAULTS: UiState = {
  selectedServerId: null,
  selectedChatId: null,
  expandedServerIds: [],
  sidebarWidth: 160,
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
    const visibleTypes = Array.isArray(o.visibleTypes)
      ? o.visibleTypes.filter((x): x is string => typeof x === "string")
      : undefined;
    return { selectedServerId, selectedChatId, expandedServerIds, sidebarWidth, visibleTypes };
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
