import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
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
    <div className="queue-panel">
      <h2>Downloads</h2>
      {floodRecent && (
        <div className="flood-banner">
          Telegram rate limit — resuming in {floodSeconds}s
        </div>
      )}
      {list.length === 0 && <p className="muted">No downloads yet.</p>}
      {list.map((item) => (
        <div className={`queue-item ${item.state}`} key={item.id}>
          <div className="row-line">
            <span className="name">{item.name || item.fileUniqueId || item.id}</span>
            {item.state === "done" && <span className="badge ok">✓ done</span>}
            {item.state === "failed" && (
              <span className="badge unavail">{item.error}</span>
            )}
            {item.state !== "failed" && item.total > 0 && (
              <span className="meta">
                {formatBytes(item.bytes)} / {formatBytes(item.total)}
              </span>
            )}
            <button onClick={() => void pauseDownloads()}>Pause</button>
            <button onClick={() => void resumeDownloads()}>Resume</button>
            <button onClick={() => void cancelDownload(item.id)}>Cancel</button>
          </div>
          {item.total > 0 && item.state !== "done" && (
            <progress value={item.bytes} max={item.total} />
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
    <span className="meta">
      {formatBytes(bps)}/s{etaSec !== null ? ` · ETA ${etaSec}s` : ""}
    </span>
  );
}
