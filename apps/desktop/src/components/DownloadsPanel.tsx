import { useEffect, useState } from "react";
import {
  ExternalLink,
  FolderOpen,
  Pause,
  Play,
  X,
} from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  cancelDownload,
  openFile,
  pauseDownload,
  revealInFolder,
  resumeDownload,
} from "../lib/tauri";
import { formatBytes, speedEta } from "../lib/format";

interface QueueItem {
  id: string;
  fileUniqueId: string;
  name: string;
  bytes: number;
  total: number;
  state: "active" | "failed" | "done";
  error: string | null;
  firstProgressAt: number | null;
  /** Client-side per-item pause toggle (icon flips between Pause and Play). */
  paused: boolean;
  /** Set when the done event arrives; backs the reveal/open actions. */
  path: string | null;
}

interface Props {
  namesByUniqueId: Map<string, string> | null;
  /** Downloads running on the yt-dlp lane: no pause/resume (cancel only). */
  ytIds?: Set<string>;
}

export default function DownloadsPanel({ namesByUniqueId, ytIds }: Props) {
  const [items, setItems] = useState<Map<string, QueueItem>>(new Map());
  const [floodAt, setFloodAt] = useState<number | null>(null);
  const [floodSeconds, setFloodSeconds] = useState(0);
  const [, tick] = useState(0); // force re-render for flood banner timing

  useEffect(() => {
    const unlisteners: Array<() => void> = [];
    const base = (id: string, fileUniqueId: string): QueueItem => ({
      id,
      fileUniqueId,
      name: namesByUniqueId?.get(fileUniqueId) ?? fileUniqueId,
      bytes: 0,
      total: 0,
      state: "active",
      error: null,
      firstProgressAt: null,
      paused: false,
      path: null,
    });

    void listen<{
      id: string;
      file_unique_id: string;
      bytes: number;
      total: number;
    }>("download://progress", (e) => {
      const d = e.payload;
      setItems((prev) => {
        const next = new Map(prev);
        const old = next.get(d.id) ?? base(d.id, d.file_unique_id);
        next.set(d.id, {
          ...old,
          fileUniqueId: d.file_unique_id,
          name: namesByUniqueId?.get(d.file_unique_id) ?? old.name,
          bytes: d.bytes,
          total: d.total,
          state: "active",
          firstProgressAt: old.firstProgressAt ?? Date.now(),
        });
        return next;
      });
      tick((n) => n + 1);
    }).then((un) => unlisteners.push(un));

    void listen<{ wait_seconds: number }>("download://flood", (e) => {
      setFloodAt(Date.now());
      setFloodSeconds(e.payload.wait_seconds);
      tick((n) => n + 1);
    }).then((un) => unlisteners.push(un));

    void listen<{ id: string; path: string }>("download://done", (e) => {
      setItems((prev) => {
        const next = new Map(prev);
        const old = next.get(e.payload.id);
        next.set(
          e.payload.id,
          old
            ? {
                ...old,
                // Name unresolved (a yt-dlp link shows its URL): use the
                // saved file's name, i.e. the video title.
                name:
                  old.name === old.fileUniqueId
                    ? e.payload.path.split(/[\\/]/).pop() || old.name
                    : old.name,
                state: "done",
                path: e.payload.path,
              }
            : // No prior progress (>250ms/1% emission threshold): surface the
              // file anyway, named from the done event's path.
              {
                ...base(e.payload.id, e.payload.id),
                name: e.payload.path.split("/").pop() || e.payload.id,
                state: "done",
                path: e.payload.path,
              },
        );
        return next;
      });
    }).then((un) => unlisteners.push(un));

    void listen<{ id: string; error: string }>("download://failed", (e) => {
      setItems((prev) => {
        const next = new Map(prev);
        const old = next.get(e.payload.id);
        next.set(
          e.payload.id,
          old
            ? { ...old, state: "failed", error: e.payload.error }
            : // Failures can land before the first progress event (no source,
              // no disk space): show them rather than dropping the item.
              { ...base(e.payload.id, e.payload.id), state: "failed", error: e.payload.error },
        );
        return next;
      });
    }).then((un) => unlisteners.push(un));

    return () => {
      unlisteners.forEach((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = [...items.values()];
  const floodRecent = floodAt !== null && Date.now() - floodAt < 5_000;
  return (
    <div className="flex flex-col gap-1 p-2 pt-4">
      {floodRecent && (
        <Alert variant="warning" className="rounded-md px-2 py-1 text-xs">
          Telegram rate limit — resuming in {floodSeconds}s
        </Alert>
      )}
      {list.map((item) => (
        <div className="flex flex-col gap-1 py-0.5" key={item.id}>
          {item.state !== "done" && item.state !== "failed" && (
            // Unknown total (value null) → Base UI renders the indeterminate,
            // striped, animated bar.
            <Progress
              value={item.total > 0 ? (item.bytes / item.total) * 100 : null}
              variant="success"
            />
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-medium text-xs">
                {item.name || item.fileUniqueId || item.id}
              </span>
              {item.state !== "done" && item.state !== "failed" && (
                <span className="text-muted-foreground text-[0.65rem]">
                  {item.total > 0
                    ? `${formatBytes(item.bytes)} / ${formatBytes(item.total)}`
                    : formatBytes(item.bytes)}
                  {item.state === "active" && !item.paused && item.total > 0 && speedText(item)}
                </span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-0">
              {item.state === "done" && (
                <>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="Show in folder"
                    aria-label="Show in folder"
                    onClick={() => void revealInFolder(item.path ?? "")}
                  >
                    <FolderOpen className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="Open"
                    aria-label="Open"
                    onClick={() => void openFile(item.path ?? "")}
                  >
                    <ExternalLink className="size-3.5" />
                  </Button>
                </>
              )}
              {item.state === "active" && !ytIds?.has(item.id) &&
                (item.paused ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="Resume"
                    aria-label="Resume"
                    onClick={() => {
                      setPaused(item.id, false);
                      void resumeDownload(item.id);
                    }}
                  >
                    <Play className="size-3.5" />
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="Pause"
                    aria-label="Pause"
                    onClick={() => {
                      setPaused(item.id, true);
                      void pauseDownload(item.id);
                    }}
                  >
                    <Pause className="size-3.5" />
                  </Button>
                ))}
              <Button
                variant="ghost"
                size="icon-sm"
                title="Cancel"
                aria-label="Cancel"
                onClick={() => void cancelDownload(item.id)}
              >
                <X className="size-3.5" />
              </Button>
            </span>
          </div>
          {item.state === "failed" && (
            <span className="text-destructive text-xs">{item.error}</span>
          )}
        </div>
      ))}
    </div>
  );

  function setPaused(id: string, paused: boolean) {
    setItems((prev) => {
      const next = new Map(prev);
      const item = next.get(id);
      if (item) next.set(id, { ...item, paused });
      return next;
    });
  }
}

/** " · 3.3 MiB/s · ETA 19s" (empty before the first progress event). */
function speedText(item: QueueItem): string {
  if (item.firstProgressAt === null) return "";
  const elapsed = Date.now() - item.firstProgressAt;
  const { bps, etaSec } = speedEta(elapsed, item.bytes, item.total);
  return ` · ${formatBytes(bps)}/s${etaSec !== null ? ` · ETA ${etaSec}s` : ""}`;
}
