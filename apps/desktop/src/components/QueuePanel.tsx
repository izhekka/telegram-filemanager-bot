import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  cancelDownload,
  pauseDownloads,
  resumeDownloads,
} from "../lib/tauri";
import { formatBytes, speedEta } from "../lib/format";

interface QueueItem {
  id: string;
  fileUniqueId: string;
  name: string;
  bytes: number;
  total: number;
  state: "active" | "flood" | "failed" | "done";
  error: string | null;
  firstProgressAt: number | null;
}

interface Props {
  namesByUniqueId: Map<string, string> | null;
}

export default function QueuePanel({ namesByUniqueId }: Props) {
  const [items, setItems] = useState<Map<string, QueueItem>>(new Map());
  const [floodAt, setFloodAt] = useState<number | null>(null);
  const [floodSeconds, setFloodSeconds] = useState(0);
  const [, tick] = useState(0); // force re-render for flood banner timing
  const itemsRef = useRef(items);
  itemsRef.current = new Map(items);

  useEffect(() => {
    const unlisteners: Array<() => void> = [];
    const upsert = (id: string, patch: Partial<QueueItem> & { fileUniqueId?: string }) => {
      setItems((prev) => {
        const next = new Map(prev);
        const item = next.get(id) ?? {
          id,
          fileUniqueId: patch.fileUniqueId ?? "",
          name: "",
          bytes: 0,
          total: 0,
          state: "active" as const,
          error: null,
          firstProgressAt: null,
        };
        next.set(id, {
          ...item,
          ...patch,
          name: patch.name ?? (namesByUniqueId?.get(item.fileUniqueId) ?? item.name),
        });
        return next;
      });
    };

    void listen<{
      id: string;
      file_unique_id: string;
      bytes: number;
      total: number;
    }>("download://progress", (e) => {
      const d = e.payload;
      setItems((prev) => {
        const next = new Map(prev);
        const item = next.get(d.id) ?? {
          id: d.id,
          fileUniqueId: d.file_unique_id,
          name: namesByUniqueId?.get(d.file_unique_id) ?? d.file_unique_id,
          bytes: 0,
          total: 0,
          state: "active" as const,
          error: null,
          firstProgressAt: null,
        };
        next.set(d.id, {
          ...item,
          fileUniqueId: d.file_unique_id,
          name: namesByUniqueId?.get(d.file_unique_id) ?? item.name,
          bytes: d.bytes,
          total: d.total,
          state: "active",
          firstProgressAt: item.firstProgressAt ?? Date.now(),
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
        const item = next.get(e.payload.id);
        if (item) next.set(e.payload.id, { ...item, state: "done" });
        return next;
      });
    }).then((un) => unlisteners.push(un));

    void listen<{ id: string; error: string }>("download://failed", (e) => {
      upsert(e.payload.id, { state: "failed", error: e.payload.error });
    }).then((un) => unlisteners.push(un));

    return () => {
      unlisteners.forEach((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = [...items.values()];
  const floodRecent = floodAt !== null && Date.now() - floodAt < 5_000;
  return (
    <div className="flex flex-col gap-1.5">
      <h2 className="text-lg font-semibold">Downloads</h2>
      {floodRecent && (
        <div className="rounded-md bg-amber-100 px-3 py-1.5 text-sm dark:bg-amber-900/40">
          Telegram rate limit — resuming in {floodSeconds}s
        </div>
      )}
      {list.length === 0 && <p className="text-muted-foreground">No downloads yet.</p>}
      {list.map((item) => (
        <div className="flex flex-col gap-1 py-0.5" key={item.id}>
          <div className="flex items-center gap-2">
            <span className="font-medium">{item.name || item.fileUniqueId || item.id}</span>
            {item.state === "done" && <Badge>✓ done</Badge>}
            {item.state === "failed" && (
              <Badge variant="destructive">{item.error}</Badge>
            )}
            {item.state !== "failed" && item.total > 0 && (
              <span className="text-muted-foreground text-xs">
                {formatBytes(item.bytes)} / {formatBytes(item.total)}
              </span>
            )}
            <Button variant="ghost" size="sm" onClick={() => void pauseDownloads()}>Pause</Button>
            <Button variant="ghost" size="sm" onClick={() => void resumeDownloads()}>Resume</Button>
            <Button variant="ghost" size="sm" onClick={() => void cancelDownload(item.id)}>Cancel</Button>
          </div>
          {item.total > 0 && item.state !== "done" && (
            <Progress value={(item.bytes / item.total) * 100} />
          )}
          {item.state === "active" && item.firstProgressAt !== null && item.total > 0 && (
            <SpeedLine item={item} />
          )}
        </div>
      ))}
    </div>
  );
}

function SpeedLine({ item }: { item: QueueItem }) {
  if (item.firstProgressAt === null) return null;
  const elapsed = Date.now() - item.firstProgressAt;
  const { bps, etaSec } = speedEta(elapsed, item.bytes, item.total);
  return (
    <span className="text-muted-foreground text-xs">
      {formatBytes(bps)}/s{etaSec !== null ? ` · ETA ${etaSec}s` : ""}
    </span>
  );
}
