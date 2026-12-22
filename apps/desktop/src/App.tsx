import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { Loader2 } from "lucide-react";
import AppSidebar, { type ChatsState } from "./components/AppSidebar";
import DownloadsAside from "./components/DownloadsAside";
import DownloadsPanel from "./components/DownloadsPanel";
import FileTable from "./components/FileTable";
import FilterBar from "./components/FilterBar";
import FirstRunGate from "./components/FirstRunGate";
import PaneResizer from "./components/PaneResizer";
import PreviewPanel from "./components/PreviewPanel";
import SearchBar from "./components/SearchBar";
import ConnectChatScreen from "./components/ConnectChatScreen";
import SettingsScreen from "./components/SettingsScreen";
import TopicSections from "./components/TopicSections";
import { MEDIA_TYPES } from "@tgarchive/shared";
import {
  groupByTopic,
  mergeTopicNames,
  nextSort,
  sortRows,
  visibleRows,
  type CatalogRow,
  type SortKey,
  type TableSort,
} from "./catalog";
import type { ColumnWidths } from "./lib/tableColumns";
import {
  deleteServer,
  enqueueDownload,
  enqueueYouTubeDownload,
  fetchChats,
  fetchTopicNames,
  getDownloadDir,
  listServers,
  loadCatalog,
  openUrl,
  probeServers,
  setDownloadDir as setDownloadDirSetting,
  type ChatRow,
  type ServerInfo,
} from "./lib/tauri";
import { youtubeId } from "./lib/youtube";
import { loadUiState, saveUiState } from "./lib/uiState";

function Main() {
  // --- left panel state (requirements 2-8) ---
  const [servers, setServers] = useState<ServerInfo[]>([]);
  const [statusById, setStatusById] = useState<Record<string, boolean | undefined>>({});
  const [chatsByServer, setChatsByServer] = useState<ChatsState>({});
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [selectedChatId, setSelectedChatId] = useState<number | null>(null);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [showConnect, setShowConnect] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // --- catalog state ---
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [selectedRow, setSelectedRow] = useState<CatalogRow | null>(null);
  const [q, setQ] = useState("");
  const [mediaType, setMediaType] = useState<string | null>(null);
  // File types visible in the filter panel; undefined = all (settings).
  const [visibleTypes, setVisibleTypes] = useState<string[] | undefined>(undefined);
  // Download destination folder (settings); null until loaded / on failure.
  const [downloadDir, setDownloadDir] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [downloadsOpen, setDownloadsOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(160);
  const [downloadsWidth, setDownloadsWidth] = useState(320);
  // Preview island height in the right gutter; null = 50/50 with Downloads.
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);
  const [resizing, setResizing] = useState<"left" | "right" | null>(null);
  const clamp = (v: number, lo: number, hi: number) =>
    Math.min(hi, Math.max(lo, v));
  // Table layout (persisted): header sort, resized columns, closed sections.
  const [sort, setSort] = useState<TableSort | null>(null);
  const [columnWidths, setColumnWidths] = useState<ColumnWidths>({});
  const [collapsedSections, setCollapsedSections] = useState<string[]>([]);
  // Sort first so it holds inside every topic section.
  const sortedRows = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const sections = useMemo(() => groupByTopic(sortedRows), [sortedRows]);
  // Topic names of the selected group: the server's chats list, overlaid
  // by the MTProto backfill (spec 2026-12-20-topic-name-backfill).
  const [mtprotoNames, setMtprotoNames] = useState<Record<string, Record<string, string>>>({});
  const topicNames = useMemo(() => {
    const list = selectedServerId === null ? undefined : chatsByServer[selectedServerId];
    const m = new Map<number, string>();
    if (Array.isArray(list)) {
      for (const c of list) {
        if (c.parent_id === selectedChatId && c.name) m.set(c.id, c.name);
      }
    }
    return mergeTopicNames(
      m,
      selectedServerId === null || selectedChatId === null
        ? undefined
        : mtprotoNames[`${selectedServerId}:${selectedChatId}`],
    );
  }, [chatsByServer, mtprotoNames, selectedServerId, selectedChatId]);
  // Ids of downloads running on the yt-dlp lane (no pause/resume there).
  const [ytIds, setYtIds] = useState<Set<string>>(new Set());
  const downloadDirRef = useRef(downloadDir);
  downloadDirRef.current = downloadDir;
  const selectionRef = useRef({ serverId: selectedServerId, chatId: selectedChatId });
  selectionRef.current = { serverId: selectedServerId, chatId: selectedChatId };
  // Monotonic id of the newest catalog request (response-ordering guard).
  const latestReqRef = useRef(0);

  const probe = useCallback(() => {
    void probeServers()
      .then((probes) =>
        setStatusById(Object.fromEntries(probes.map((p) => [p.id, p.ok]))),
      )
      .catch(() => {
        // Keep the last known statuses; the next probe retries.
      });
  }, []);

  // Load servers + restore the persisted UI state (requirement 7), then probe.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    void listServers()
      .then((ss) => {
        setServers(ss);
        const restored = loadUiState(ss.map((s) => s.id));
        setSelectedServerId(restored.selectedServerId);
        setSelectedChatId(restored.selectedChatId);
        setExpandedIds(restored.expandedServerIds);
        setSidebarWidth(restored.sidebarWidth);
        setDownloadsWidth(restored.downloadsWidth);
        setPreviewHeight(restored.previewHeight);
        setVisibleTypes(restored.visibleTypes);
        setSort(restored.sort);
        setColumnWidths(restored.columnWidths);
        setCollapsedSections(restored.collapsedSections);
        setHydrated(true);
      })
      .catch(() => {
        setServers([]);
        setHydrated(true);
      });
    probe();
  }, [probe]);

  // Probe every 60s while visible (same cadence as the catalog refresh).
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!document.hidden) probe();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [probe]);

  // Download destination folder: saved value or the OS Downloads default.
  useEffect(() => {
    void getDownloadDir().then(setDownloadDir).catch(() => {});
  }, []);

  // Persist the UI state on every change — but only after the initial restore,
  // or the first render would wipe the stored state with defaults.
  useEffect(() => {
    if (!hydrated) return;
    saveUiState({
      selectedServerId,
      selectedChatId,
      expandedServerIds: expandedIds,
      sidebarWidth,
      downloadsWidth,
      previewHeight,
      visibleTypes,
      collapsedSections,
      columnWidths,
      sort,
    });
  }, [
    hydrated,
    selectedServerId,
    selectedChatId,
    expandedIds,
    sidebarWidth,
    downloadsWidth,
    previewHeight,
    visibleTypes,
    collapsedSections,
    columnWidths,
    sort,
  ]);

  // Arrow-key row navigation (owner AC): Up/Down moves the selection through
  // the visible rows — across topic sections, clamped at the ends — instead
  // of scrolling the list (preventDefault). Inputs and buttons keep their own
  // arrow behavior; the scroll follows the selection via the rows'
  // data-selected-row marker (jsdom has no scrollIntoView → optional call).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable ||
          // Optional: the target may be window (no .closest).
          t.closest?.('button, [role="button"], [role="separator"]'))
      )
        return;
      if (settingsOpen || showConnect) return;
      const list = visibleRows(sortedRows, sections, collapsedSections, selectedChatId);
      if (list.length === 0) return;
      // Per-record identity: duplicate links share file_unique_id, so the
      // cursor keys on row.id (owner fix request).
      const cur = selectedRow
        ? list.findIndex((r) => r.row.id === selectedRow.row.id)
        : -1;
      const target =
        cur === -1
          ? list[e.key === "ArrowDown" ? 0 : list.length - 1]
          : list[
              e.key === "ArrowDown"
                ? Math.min(cur + 1, list.length - 1)
                : Math.max(cur - 1, 0)
            ];
      e.preventDefault();
      setSelectedRow(target);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sortedRows, sections, collapsedSections, selectedChatId, selectedRow, settingsOpen, showConnect]);

  // Keep the keyboard-driven selection visible: minimal scroll to the row.
  useEffect(() => {
    const el = document.querySelector('[data-selected-row="true"]');
    el?.scrollIntoView?.({ block: "nearest" });
  }, [selectedRow]);

  // Fetch groups when a server is newly expanded (refetch on every expand).
  const prevExpandedRef = useRef<string[]>([]);
  useEffect(() => {
    const prev = prevExpandedRef.current;
    prevExpandedRef.current = expandedIds;
    for (const id of expandedIds) {
      if (prev.includes(id) && chatsByServer[id] !== undefined) continue;
      setChatsByServer((m) => ({ ...m, [id]: "loading" }));
      void fetchChats(id)
        .then((chats: ChatRow[]) => setChatsByServer((m) => ({ ...m, [id]: chats })))
        .catch(() => setChatsByServer((m) => ({ ...m, [id]: "failed" })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedIds]);

  // A restored selection on a collapsed server still needs its chats list
  // (topic names for the file sections).
  useEffect(() => {
    const id = selectedServerId;
    if (id === null || chatsByServer[id] !== undefined) return;
    setChatsByServer((m) => ({ ...m, [id]: "loading" }));
    void fetchChats(id)
      .then((chats: ChatRow[]) => setChatsByServer((m) => ({ ...m, [id]: chats })))
      .catch(() => setChatsByServer((m) => ({ ...m, [id]: "failed" })));
  }, [selectedServerId, chatsByServer]);

  const refresh = useCallback(
    async (
      sid: string | null,
      chatId: number | null,
      q: string,
      mediaType: string | null,
      visibleTypes: string[] | undefined,
    ) => {
      // Response-ordering guard: only the LATEST request may touch the panel.
      // Overlapping loads (fast server/chat switches, the 60 s interval racing
      // a selection change) would otherwise let a slow response populate the
      // panel with another server's rows — or wipe it with a stale failure.
      const reqId = ++latestReqRef.current;
      if (sid === null) {
        setRows([]);
        return;
      }
      // Everything hidden in settings: an empty catalog, not a 400 from an
      // empty `types` list.
      if (mediaType === null && visibleTypes !== undefined && visibleTypes.length === 0) {
        setRows([]);
        setSelectedRow(null);
        setCatalogError(null);
        return;
      }
      setLoading(true);
      const superseded = () => reqId !== latestReqRef.current;
      try {
        const types =
          mediaType === null && visibleTypes !== undefined && visibleTypes.length < MEDIA_TYPES.length
            ? visibleTypes.join(",")
            : undefined;
        const loaded = await loadCatalog(sid, {
          q: q || undefined,
          media_type: mediaType ?? undefined,
          types,
          chat_id: chatId ?? undefined,
        });
        if (superseded()) return;
        setRows(loaded);
        // Backfill current topic titles over MTProto, in memory per
        // server:chat (re-fetched every load, so renames show). Only for a
        // selected chat: a server-wide load mixes chats, no single peer.
        const threadIds = [
          ...new Set(
            loaded.map((r) => r.row.message_thread_id).filter((t): t is number => t !== null),
          ),
        ];
        if (chatId !== null && threadIds.length > 0) {
          void fetchTopicNames(sid, chatId, threadIds)
            .then((names) => setMtprotoNames((m) => ({ ...m, [`${sid}:${chatId}`]: names })))
            .catch(() => {
              // MTProto failed: keep server/placeholder names.
            });
        }
        // Selection survives a refresh only while the file is still listed.
        setSelectedRow((cur) =>
          cur && loaded.some((r) => r.row.file_unique_id === cur.row.file_unique_id)
            ? cur
            : null,
        );
        // An error here is not "empty archive": surface it distinctly so key
        // rotation or server outages are visible instead of looking stale.
        setCatalogError(null);
      } catch (e) {
        // Requirement 8: an unavailable server/chat leaves the panel empty.
        if (superseded()) return;
        setRows([]);
        setSelectedRow(null);
        setCatalogError(String(e));
      } finally {
        // A superseded request must not clear the newer request's spinner.
        if (!superseded()) setLoading(false);
      }
    },
    [],
  );

  // On selection/q/mediaType change, on window focus, and on a 60s interval
  // while visible (spec §Goals).
  // A type hidden in settings must never keep filtering invisibly.
  useEffect(() => {
    if (mediaType !== null && visibleTypes !== undefined && !visibleTypes.includes(mediaType)) {
      setMediaType(null);
    }
  }, [visibleTypes, mediaType]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    void refreshRef.current(selectedServerId, selectedChatId, q, mediaType, visibleTypes);
  }, [selectedServerId, selectedChatId, q, mediaType, visibleTypes, refresh]);

  useEffect(() => {
    const onFocus = () => {
      const { serverId, chatId } = selectionRef.current;
      void refreshRef.current(serverId, chatId, q, mediaType, visibleTypes);
    };
    window.addEventListener("focus", onFocus);
    const id = window.setInterval(() => {
      if (!document.hidden) onFocus();
    }, 60_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(id);
    };
  }, [q, mediaType, visibleTypes]);

  // --- left panel callbacks ---

  // ZCode-projects interaction: a server row click ONLY toggles expansion.
  // Server rows carry no selection — the selected chat implies its server
  // (owner ruling: "clicking collapses or expands it, but the pill never stays").
  const onServerRowClick = useCallback((id: string) => {
    setExpandedIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    );
  }, []);

  // Chat selection is sticky: re-clicking the active chat keeps it; only
  // picking another chat (or deleting its server) changes it.
  const onSelectChat = useCallback((serverId: string, chatId: number) => {
    setSelectedServerId(serverId);
    setSelectedChatId(chatId);
    // The old row's chat_id/message_id mean a different message on another
    // server (or another chat): the preview must never fetch it there.
    setSelectedRow(null);
  }, []);

  const onOpenAddServer = useCallback(() => setShowConnect(true), []);

  const onDeleteServer = useCallback(
    (id: string) => {
      void (async () => {
        const yes = await ask("Remove this chat from the list?", {
          title: "Remove chat",
          kind: "warning",
        });
        if (!yes) return;
        await deleteServer(id);
        setServers((ss) => ss.filter((s) => s.id !== id));
        setExpandedIds((ids) => ids.filter((x) => x !== id));
        setChatsByServer((m) => {
          const { [id]: _drop, ...rest } = m;
          return rest;
        });
        if (selectionRef.current.serverId === id) {
          setSelectedServerId(null);
          setSelectedChatId(null);
        }
        probe();
      })();
    },
    [probe],
  );

  // After connect: refresh the list, select the saved server, re-probe.
  const onFormSaved = useCallback(
    (id: string) => {
      setShowConnect(false);
      void listServers()
        .then((ss) => {
          setServers(ss);
          setSelectedServerId(id);
          setSelectedChatId(null);
          setExpandedIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
        })
        .catch(() => probe());
      probe();
    },
    [probe],
  );

  const onDownload = useCallback(async (chosen: CatalogRow["row"][]) => {
    const sid = selectionRef.current.serverId;
    if (sid === null) return;
    const dir = downloadDirRef.current;
    if (dir === null) return; // folder not resolvable — same as a cancelled dialog
    for (const row of chosen) {
      // YouTube link rows go through the yt-dlp lane (no MTProto involved);
      // the url doubles as the file_unique_id so the panel can name the item.
      if (row.media_type === "link" && youtubeId(row.file_name ?? "") !== null) {
        const id = await enqueueYouTubeDownload(row.file_name ?? "", dir);
        setYtIds((prev) => new Set(prev).add(id));
      } else {
        await enqueueDownload(sid, row, dir);
      }
    }
  }, []);

  const onOpenLink = useCallback((row: CatalogRow["row"]) => {
    if (row.file_name !== null) void openUrl(row.file_name);
  }, []);

  const namesByUniqueId = new Map(
    rows
      .filter((r) => r.row.file_name !== null)
      .map((r) => [r.row.file_unique_id, r.row.file_name as string]),
  );

  const tableProps = {
    widths: columnWidths,
    sort,
    onSort: (k: SortKey) => setSort((s) => nextSort(s, k)),
    onResize: (k: SortKey, w: number) => setColumnWidths((m) => ({ ...m, [k]: w })),
    onDownload: (r: CatalogRow["row"][]) => void onDownload(r),
    onOpenLink,
    selectedRowId: selectedRow?.row.id ?? null,
    onSelect: setSelectedRow,
  };

  if (settingsOpen) {
    return (
      <SettingsScreen
        visibleTypes={visibleTypes}
        onToggleType={(type) =>
          setVisibleTypes((cur) => {
            const base = cur ?? [...MEDIA_TYPES];
            return base.includes(type) ? base.filter((t) => t !== type) : [...base, type];
          })
        }
        downloadDir={downloadDir}
        onDownloadDirChange={(dir) => {
          setDownloadDir(dir);
          void setDownloadDirSetting(dir);
        }}
        onClose={() => setSettingsOpen(false)}
      />
    );
  }

  if (showConnect) {
    return <ConnectChatScreen onSaved={onFormSaved} onClose={() => setShowConnect(false)} />;
  }

  return (
    <div className="flex h-screen w-screen bg-shell p-1">
      <AppSidebar
        collapsed={!sidebarOpen}
        width={sidebarWidth}
        sliding={resizing === "left"}
        servers={servers}
        statusById={statusById}
        chatsByServer={chatsByServer}
        selectedServerId={selectedServerId}
        selectedChatId={selectedChatId}
        expandedIds={expandedIds}
        onServerRowClick={onServerRowClick}
        onSelectChat={onSelectChat}
        onDeleteServer={onDeleteServer}
        onOpenAddServer={onOpenAddServer}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      {sidebarOpen && (
        <PaneResizer
          label="Resize sidebar"
          onDelta={(d) => setSidebarWidth((w) => clamp(w + d, 120, 400))}
          onDragStart={() => setResizing("left")}
          onDragEnd={() => setResizing(null)}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg bg-card">
        <header className="flex h-11 shrink-0 items-center border-b border-border/50 px-3">
          <FilterBar
            active={mediaType}
            onFilter={setMediaType}
            visibleTypes={visibleTypes}
            onToggleSidebar={() => setSidebarOpen((o) => !o)}
            onToggleDownloads={() => setDownloadsOpen((o) => !o)}
          />
        </header>
        <main className="flex min-h-0 flex-1 flex-col overflow-auto p-3">
          <div className="mb-3 flex h-9 items-center gap-2 rounded-md bg-muted/40 px-2">
            <SearchBar onSearch={setQ} />
          </div>
          {loading && rows.length === 0 ? (
            // First load: centered spinner instead of an empty table.
            <div className="flex min-h-0 flex-1 items-center justify-center">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {catalogError && (
                <p className="text-muted-foreground">Connection failed: {catalogError}</p>
              )}
              {selectedServerId === null && !catalogError && (
                <p className="text-muted-foreground">Select a chat on the left.</p>
              )}
              {sections === null ? (
                <FileTable rows={sortedRows} {...tableProps} />
              ) : (
                <TopicSections
                  chatId={selectedChatId}
                  sections={sections}
                  topicNames={topicNames}
                  collapsed={collapsedSections}
                  onCollapsedChange={setCollapsedSections}
                  table={tableProps}
                />
              )}
            </div>
          )}
        </main>
      </div>
      {downloadsOpen && (
        <PaneResizer
          label="Resize downloads"
          onDelta={(d) => setDownloadsWidth((w) => clamp(w - d, 240, 560))}
          onDragStart={() => setResizing("right")}
          onDragEnd={() => setResizing(null)}
        />
      )}
      <DownloadsAside
        open={downloadsOpen}
        width={downloadsWidth}
        sliding={resizing === "right"}
        previewHeight={previewHeight}
        onPreviewHeightChange={setPreviewHeight}
        preview={<PreviewPanel serverId={selectedServerId} selected={selectedRow} />}
        downloads={<DownloadsPanel namesByUniqueId={namesByUniqueId} ytIds={ytIds} />}
      />
    </div>
  );
}

/** First-run gate: no server configured => only the add-server form renders. */
export default function App() {
  return (
    <FirstRunGate>
      <Main />
    </FirstRunGate>
  );
}
