import type { CatalogRow } from "../catalog";

/**
 * Dev-only mock runtime: installs a `window.__TAURI_INTERNALS__` shim so the
 * full UI runs in a plain browser at `?mock=1` (see `main.tsx`). Inert in
 * Tauri builds — the search param never matches there.
 *
 * invoke routing follows the installed @tauri-apps/api 2.13: core.js routes
 * `invoke` through `window.__TAURI_INTERNALS__.invoke`, and `listen`
 * registers handlers via `invoke('plugin:event|listen', { handler:
 * transformCallback(handler) })`, so emitting = calling stored callbacks with
 * the `{ event, id, payload }` envelope.
 */

const THUMB_DATA_URL =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

interface MockRowSpec {
  media_type: CatalogRow["row"]["media_type"];
  file_name: string | null;
  mime_type: string;
  file_size: number;
  message_date: string;
  caption?: string | null;
}

const SPECS: MockRowSpec[] = [
  { media_type: "photo", file_name: "beach-sunset.jpg", mime_type: "image/jpeg", file_size: 3_452_912, message_date: "2026-11-30T18:22:05Z", caption: "Last swim of the season" },
  { media_type: "document", file_name: "q3-report.pdf", mime_type: "application/pdf", file_size: 1_884_233, message_date: "2026-10-14T09:05:41Z" },
  { media_type: "video", file_name: "product-demo.mp4", mime_type: "video/mp4", file_size: 128_450_000, message_date: "2026-09-02T14:30:00Z" },
  { media_type: "audio", file_name: "interview-raw.mp3", mime_type: "audio/mpeg", file_size: 52_734_000, message_date: "2026-08-19T11:12:47Z" },
  { media_type: "voice", file_name: null, mime_type: "audio/ogg", file_size: 842_000, message_date: "2026-07-28T20:44:10Z", caption: null },
  { media_type: "video_note", file_name: null, mime_type: "video/mp4", file_size: 4_120_000, message_date: "2026-06-15T08:02:33Z" },
  { media_type: "animation", file_name: "cat-wave.gif", mime_type: "image/gif", file_size: 2_764_100, message_date: "2026-05-21T16:58:12Z" },
  { media_type: "sticker", file_name: "thumbs-up.webp", mime_type: "image/webp", file_size: 64_800, message_date: "2026-04-09T12:35:29Z" },
  { media_type: "photo", file_name: "mountain-hike.jpg", mime_type: "image/jpeg", file_size: 5_908_321, message_date: "2025-12-24T10:15:00Z", caption: "Ridge before the fog rolled in" },
  { media_type: "document", file_name: "lease-agreement.docx", mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", file_size: 38_400, message_date: "2025-10-03T13:47:55Z" },
  { media_type: "video", file_name: "birthday-clip.mov", mime_type: "video/quicktime", file_size: 512_000_000, message_date: "2025-08-30T19:21:18Z" },
  { media_type: "photo", file_name: "screenshot-bug.png", mime_type: "image/png", file_size: 918_774, message_date: "2025-06-11T07:55:02Z", caption: "the login page again" },
  { media_type: "link", file_name: "https://youtu.be/dQw4w9WgXcQ", mime_type: "text/uri-list", file_size: 0, message_date: "2026-12-01T12:00:00Z", caption: "demo video" },
  { media_type: "link", file_name: "https://example.com/archives", mime_type: "text/uri-list", file_size: 0, message_date: "2026-11-20T08:30:00Z" },
];

const MOCK_CATALOG: CatalogRow[] = SPECS.map((s, i) => ({
  row: {
    id: `00000000-0000-4000-8000-00000000000${(i + 1).toString().padStart(2, "0")}`,
    chat_id: i < 6 ? -100111 : -100222,
    message_id: 1000 + i,
    // Design Team (first 6 rows) is a forum: General + topics 42 and 43.
    message_thread_id: i < 2 ? null : i < 4 ? 42 : i < 6 ? 43 : null,
    media_type: s.media_type,
    file_unique_id: `mock-uniq-${i + 1}`,
    file_name: s.file_name,
    mime_type: s.mime_type,
    file_size: s.file_size,
    media_group_id: null,
    sender_user_id: 7,
    sender_name: ["Demo Sender", "Ann Lee", "Max Rowe"][i % 3],
    caption: s.caption ?? null,
    message_date: s.message_date,
    created_at: s.message_date,
    updated_at: s.message_date,
  },
  downloaded: false,
  unavailable: false,
}));

// --- fake servers (two: one green, one red) -------------------------------

interface MockServer {
  id: string;
  api_base_url: string;
  ok: boolean;
}

const servers: MockServer[] = [
  { id: "srv-1", api_base_url: "https://alpha.local", ok: true },
  { id: "srv-2", api_base_url: "https://beta.local", ok: false },
];
let nextServerNum = 3;

// GET /api/chats shape: group rows (parent_id = 0) + topic rows. The topic row
// lets the UI prove groups-only filtering in the sidebar.
const CHATS: Record<
  string,
  { id: number; parent_id: number; name: string | null }[]
> = {
  "srv-1": [
    { id: -100111, parent_id: 0, name: "Design Team" },
    { id: -100222, parent_id: 0, name: "Releases" },
    { id: 42, parent_id: -100111, name: "Design Reviews" },
    { id: 43, parent_id: -100111, name: null },
  ],
  "srv-2": [{ id: -100333, parent_id: 0, name: "Beta Group" }],
};

function filterCatalog(params: {
  q?: string;
  media_type?: string;
  types?: string;
  chat_id?: number;
}): CatalogRow[] {
  const q = params.q?.toLowerCase();
  const typesSet = params.types ? new Set(params.types.split(",")) : null;
  return MOCK_CATALOG.filter((r) => {
    if (params.chat_id !== undefined && r.row.chat_id !== params.chat_id) return false;
    if (params.media_type && r.row.media_type !== params.media_type) return false;
    if (typesSet && !typesSet.has(r.row.media_type)) return false;
    if (q) {
      const hay = `${r.row.file_name ?? ""} ${r.row.file_unique_id}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

// --- event plumbing -------------------------------------------------------

let nextCallbackId = 1;
const callbacks = new Map<number, (raw: unknown) => void>();
const listeners = new Map<string, Set<number>>();
// listen id -> { event, callback id }: _unlisten(event, eventId) must drop
// exactly this listener, not the event's whole listener set.
const listenRegistrations = new Map<number, { event: string; cbId: number }>();

function dispatch(event: string, payload: unknown): void {
  for (const id of listeners.get(event) ?? []) {
    callbacks.get(id)?.({ event, id, payload });
  }
}

// --- fake download runs ---------------------------------------------------

let nextQueueId = 1;
const activeRuns = new Map<string, number[]>(); // queue id -> timer ids

function startFakeDownload(
  queueId: string,
  row: CatalogRow["row"], // enqueue_download receives the inner row
): void {
  const total = row.file_size ?? 10_000_000;
  const timers: number[] = [];
  for (let step = 1; step <= 10; step++) {
    timers.push(
      window.setTimeout(() => {
        dispatch("download://progress", {
          id: queueId,
          file_unique_id: row.file_unique_id,
          bytes: Math.round((total * step) / 10),
          total,
        });
        if (step === 10) {
          activeRuns.delete(queueId);
          const name = row.file_name ?? "download.bin";
          dispatch("download://done", {
            id: queueId,
            path: `/Users/demo/Downloads/${name}`,
          });
        }
      }, 300 * step),
    );
  }
  activeRuns.set(queueId, timers);
}

// --- the shim -------------------------------------------------------------

let installed = false;

export function installMockRuntime(): void {
  if (installed) return;
  installed = true;

  (window as any).__TAURI_INTERNALS__ = {
    transformCallback(cb: (raw: unknown) => void, once?: boolean): number {
      const id = nextCallbackId++;
      const wrapped = (raw: unknown) => {
        cb(raw);
        if (once) callbacks.delete(id);
      };
      callbacks.set(id, wrapped);
      return id;
    },
    unregisterCallback(id: number): void {
      callbacks.delete(id);
    },
    convertFileSrc(path: string): string {
      return path;
    },
    invoke(cmd: string, args: any): Promise<unknown> {
      switch (cmd) {
        case "plugin:event|listen": {
          const cbId = args.handler as number;
          const set = listeners.get(args.event) ?? new Set();
          set.add(cbId);
          listeners.set(args.event, set);
          const listenId = nextCallbackId++;
          listenRegistrations.set(listenId, { event: args.event, cbId });
          return Promise.resolve(listenId);
        }
        case "plugin:event|unlisten":
          // JS-side cleanup already happened in unregisterListener.
          return Promise.resolve();
        case "plugin:dialog|open":
          return Promise.resolve("/Users/demo/Downloads");
        case "load_catalog": {
          if (args?.server_id !== "srv-1") {
            // The red server simulates requirement 8: unreachable => rejection
            // => the file panel stays empty.
            return Promise.reject(new Error("network error: mock red server"));
          }
          return Promise.resolve(filterCatalog(args?.params ?? {}));
        }
        case "list_servers":
          return Promise.resolve(
            servers.map(({ id, api_base_url }) => ({ id, api_base_url })),
          );
        case "add_server": {
          const id = `srv-${nextServerNum++}`;
          servers.push({ id, api_base_url: args.api_base_url, ok: true });
          return Promise.resolve({ id });
        }
        case "update_server": {
          const s = servers.find((x) => x.id === args.id);
          if (!s) return Promise.reject(new Error("unknown server"));
          if (args.api_base_url) s.api_base_url = args.api_base_url;
          return Promise.resolve();
        }
        case "delete_server": {
          const i = servers.findIndex((x) => x.id === args.id);
          if (i >= 0) servers.splice(i, 1);
          return Promise.resolve();
        }
        case "fetch_chats": {
          const chats = CHATS[args.server_id as string];
          if (!chats) return Promise.reject(new Error("unknown server"));
          return Promise.resolve(chats);
        }
        case "probe_servers":
          return Promise.resolve(
            servers.map(({ id, ok }) => ({ id, ok })),
          );
        case "get_settings_view":
          return Promise.resolve({ configured: true });
        case "get_thumbnail": {
          // Mirror the real command's answer shape: thumbable media types
          // yield a tiny JPEG data URL; audio/voice yield null (negative);
          // link rows yield the thumb only for YouTube urls.
          const uid = args?.file_unique_id as string;
          const row = MOCK_CATALOG.find((r) => r.row.file_unique_id === uid);
          const thumbable = [
            "photo",
            "video",
            "animation",
            "video_note",
            "sticker",
            "document",
          ];
          if (row?.row.media_type === "link") {
            const youtube = /youtu\.?be/.test(row.row.file_name ?? "");
            return Promise.resolve(youtube ? THUMB_DATA_URL : null);
          }
          if (row && thumbable.includes(row.row.media_type)) {
            return Promise.resolve(THUMB_DATA_URL);
          }
          return Promise.resolve(null);
        }
        case "enqueue_download": {
          const queueId = `mock-${nextQueueId++}`;
          startFakeDownload(queueId, args.row as CatalogRow["row"]);
          return Promise.resolve(queueId);
        }
        case "enqueue_youtube_download": {
          const queueId = `mock-yt-${nextQueueId++}`;
          const fakeRow: CatalogRow["row"] = {
            ...MOCK_CATALOG[0].row,
            file_unique_id: String(args?.url ?? "https://youtu.be/mock"),
            file_size: 10_000_000,
          };
          startFakeDownload(queueId, fakeRow);
          return Promise.resolve(queueId);
        }
        case "cancel_download": {
          for (const t of activeRuns.get(args.id) ?? []) window.clearTimeout(t);
          activeRuns.delete(args.id);
          return Promise.resolve();
        }
        case "test_connection":
        case "pause_download":
        case "resume_download":
        case "reveal_in_folder":
        case "open_file":
        case "open_url":
          return Promise.resolve();
        default:
          return Promise.reject(new Error(`mock runtime: unhandled command ${cmd}`));
      }
    },
  };

  // The event plugin's JS-side listener bookkeeping (used by `_unlisten`
  // before it invokes plugin:event|unlisten; see @tauri-apps/api 2.13
  // event.js `_unlisten`).
  (window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener(event: string, eventId: number): void {
      const reg = listenRegistrations.get(eventId);
      if (reg && reg.event === event) {
        listeners.get(event)?.delete(reg.cbId);
        listenRegistrations.delete(eventId);
      }
    },
  };

  // Console/demo access for visual checks (e.g. triggering the flood banner).
  (window as any).__mockEmit = (event: string, payload: unknown) => dispatch(event, payload);
}

/** Deliver a fake backend event to every registered listener. */
export function mockEmit(event: string, payload: unknown): void {
  dispatch(event, payload);
}
