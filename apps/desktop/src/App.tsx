import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import AppSidebar from "./components/AppSidebar";
import DownloadsAside from "./components/DownloadsAside";
import DownloadsPanel from "./components/DownloadsPanel";
import FileTable from "./components/FileTable";
import FilterBar from "./components/FilterBar";
import FirstRunGate from "./components/FirstRunGate";
import PaneResizer from "./components/PaneResizer";
import SearchBar from "./components/SearchBar";
import SettingsScreen from "./components/SettingsScreen";
import { sortRows, type CatalogRow, type SortMode } from "./catalog";
import { enqueueDownload, loadCatalog, openFolderDialog } from "./lib/tauri";

function Main() {
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [q, setQ] = useState("");
  const [mediaType, setMediaType] = useState<string | null>(null);
  const [chosenDir, setChosenDir] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [downloadsOpen, setDownloadsOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(160);
  const [downloadsWidth, setDownloadsWidth] = useState(320);
  const [resizing, setResizing] = useState<"left" | "right" | null>(null);
  const clamp = (v: number, lo: number, hi: number) =>
    Math.min(hi, Math.max(lo, v));
  const [sortMode, setSortMode] = useState<SortMode>("default");
  const SORT_LABELS: Record<SortMode, string> = {
    default: "Sort",
    name: "Name",
    size: "Size",
    date: "Date",
  };
  const sortedRows = useMemo(() => sortRows(rows, sortMode), [rows, sortMode]);
  const chosenDirRef = useRef(chosenDir);
  chosenDirRef.current = chosenDir;

  const refresh = useCallback(async (q: string, mediaType: string | null) => {
    setLoading(true);
    try {
      setRows(await loadCatalog({ q: q || undefined, media_type: mediaType ?? undefined }));
      // An error here is not "empty archive": surface it distinctly so key
      // rotation or server outages are visible instead of looking stale.
      setCatalogError(null);
    } catch (e) {
      setRows([]);
      setCatalogError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // On mount, on q/mediaType change (SearchBar already debounces), on window
  // focus, and on a 60s interval while visible (spec §Goals).
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    void refreshRef.current(q, mediaType);
  }, [q, mediaType, refresh]);

  useEffect(() => {
    const onFocus = () => void refreshRef.current(q, mediaType);
    window.addEventListener("focus", onFocus);
    const id = window.setInterval(() => {
      if (!document.hidden) void refreshRef.current(q, mediaType);
    }, 60_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(id);
    };
  }, [q, mediaType]);

  const onDownload = useCallback(async (chosen: CatalogRow["row"][]) => {
    let dir = chosenDirRef.current;
    if (dir === null) {
      dir = await openFolderDialog();
      if (dir === null) return; // user cancelled
      setChosenDir(dir);
    }
    for (const row of chosen) {
      await enqueueDownload(row, dir);
    }
  }, []);

  const namesByUniqueId = new Map(
    rows
      .filter((r) => r.row.file_name !== null)
      .map((r) => [r.row.file_unique_id, r.row.file_name as string]),
  );

  if (showSettings) {
    return (
      <SettingsScreen
        onConfigured={() => {
          setShowSettings(false);
          void refresh("", mediaType);
        }}
        onClose={() => setShowSettings(false)}
      />
    );
  }

  return (
    <div className="flex h-screen w-screen bg-neutral-800 p-1">
      <AppSidebar
        collapsed={!sidebarOpen}
        width={sidebarWidth}
        sliding={resizing === "left"}
        onOpenSettings={() => setShowSettings(true)}
      />
      {sidebarOpen && (
        <PaneResizer
          label="Resize sidebar"
          onDelta={(d) => setSidebarWidth((w) => clamp(w + d, 120, 400))}
          onDragStart={() => setResizing("left")}
          onDragEnd={() => setResizing(null)}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] bg-card">
        <header className="flex h-11 shrink-0 items-center border-b border-border/50 px-3">
          <FilterBar
            active={mediaType}
            onFilter={setMediaType}
            onToggleSidebar={() => setSidebarOpen((o) => !o)}
            onToggleDownloads={() => setDownloadsOpen((o) => !o)}
          />
        </header>
        <main className="flex min-h-0 flex-1 flex-col overflow-auto p-3">
          <div className="mb-3 flex h-9 items-center gap-2 rounded-md bg-muted/40 px-2">
            <SearchBar onSearch={setQ} />
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              title={`Sort: ${SORT_LABELS[sortMode]}`}
              aria-label={`Sort: ${SORT_LABELS[sortMode]}`}
              onClick={() =>
                setSortMode((m) =>
                  m === "default" ? "name" : m === "name" ? "size" : m === "size" ? "date" : "default",
                )
              }
            >
              <ArrowUpDown className="size-3.5" />
              {sortMode === "default" ? "Sort" : SORT_LABELS[sortMode]}
            </Button>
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
              {!loading && !catalogError && rows.length === 0 && (
                <p className="text-muted-foreground">No files in the catalog yet.</p>
              )}
              <FileTable rows={sortedRows} onDownload={(r) => void onDownload(r)} />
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
      <DownloadsAside open={downloadsOpen} width={downloadsWidth} sliding={resizing === "right"}>
        <DownloadsPanel namesByUniqueId={namesByUniqueId} />
      </DownloadsAside>
    </div>
  );
}

/** First-run gate: not configured => only the Settings screen renders. */
export default function App() {
  return (
    <FirstRunGate>
      <Main />
    </FirstRunGate>
  );
}
