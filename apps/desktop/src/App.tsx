import { useCallback, useEffect, useRef, useState } from "react";
import { Settings as SettingsIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import CatalogList from "./components/CatalogList";
import FirstRunGate from "./components/FirstRunGate";
import MediaTypeFilter from "./components/MediaTypeFilter";
import QueuePanel from "./components/QueuePanel";
import SearchBar from "./components/SearchBar";
import SettingsScreen from "./components/SettingsScreen";
import { groupAlbums, type CatalogRow } from "./catalog";
import { enqueueDownload, loadCatalog, openFolderDialog } from "./lib/tauri";

function Main() {
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [q, setQ] = useState("");
  const [mediaType, setMediaType] = useState<string | null>(null);
  const [chosenDir, setChosenDir] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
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
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBar onSearch={setQ} />
        <MediaTypeFilter active={mediaType} onFilter={setMediaType} />
        <Button variant="ghost" size="sm" onClick={() => setShowSettings(true)}>
          <SettingsIcon className="size-4" /> Settings
        </Button>
      </div>
      <div className="flex flex-col gap-4">
        {loading && <p className="text-muted-foreground">Loading…</p>}
        {catalogError && (
          <p className="text-muted-foreground">Connection failed: {catalogError}</p>
        )}
        {!loading && !catalogError && rows.length === 0 && (
          <p className="text-muted-foreground">No files in the catalog yet.</p>
        )}
        <CatalogList groups={groupAlbums(rows)} onDownload={(r) => void onDownload(r)} chosenDir={chosenDir} />
      </div>
      <QueuePanel namesByUniqueId={namesByUniqueId} />
    </main>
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
