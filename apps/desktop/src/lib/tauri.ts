import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { CatalogRow } from "../catalog";

/** Webview-safe connection view: id + base URL + chat title, never the token. */
export interface ServerInfo {
  id: string;
  api_base_url: string;
  chat_title?: string | null;
}

/** Row of GET /api/chats (mirrors packages/shared ChatRowSchema). */
export interface ChatRow {
  id: number;
  parent_id: number;
  name: string | null;
}

export interface ListParams {
  q?: string;
  media_type?: string;
  /** Comma-separated visibility filter (settings); server maps to `.in`. */
  types?: string;
  chat_id?: number;
  limit?: number;
  offset?: number;
}

export const loadCatalog = (serverId: string, params: ListParams): Promise<CatalogRow[]> =>
  invoke("load_catalog", {
    server_id: serverId,
    params: { ...params, limit: params.limit ?? 50, offset: params.offset ?? 0 },
  });

export const enqueueDownload = (
  serverId: string,
  row: CatalogRow["row"],
  dir: string,
): Promise<string> => invoke("enqueue_download", { server_id: serverId, row, dir });

export const openFolderDialog = (): Promise<string | null> =>
  open({ directory: true, multiple: false });

/** Saved download folder, or the OS Downloads folder when none is saved. */
export const getDownloadDir = (): Promise<string> => invoke("get_download_dir");

export const setDownloadDir = (dir: string): Promise<void> =>
  invoke("set_download_dir", { dir });

export const listServers = (): Promise<ServerInfo[]> => invoke("list_servers");

/** Swap the bot's /login code for an access token; returns the new connection id. */
export const connectChat = (api_base_url: string, code: string): Promise<string> =>
  invoke("connect_chat", { api_base_url, code });

export const deleteServer = (id: string): Promise<void> => invoke("delete_server", { id });

export const fetchChats = (serverId: string): Promise<ChatRow[]> =>
  invoke("fetch_chats", { server_id: serverId });

/** MTProto backfill of topic titles for the file-table sections. */
export const fetchTopicNames = (
  serverId: string,
  chatId: number,
  threadIds: number[],
): Promise<Record<string, string>> =>
  invoke("topic_names", { server_id: serverId, chat_id: chatId, thread_ids: threadIds });

export interface ProbeView {
  id: string;
  ok: boolean;
}

export const probeServers = (): Promise<ProbeView[]> => invoke("probe_servers");

export const getSettingsView = (): Promise<{ configured: boolean }> =>
  invoke("get_settings_view");

/** One row of the persisted downloads history (done or failed). */
export interface HistoryRow {
  kind: "done" | "failed";
  file_unique_id: string;
  name: string | null;
  path: string | null;
  error: string | null;
  at: number;
}

export const listDownloadHistory = (): Promise<HistoryRow[]> =>
  invoke("list_download_history");

export const removeDownloadHistory = (fileUniqueId: string): Promise<void> =>
  invoke("remove_download_history", { file_unique_id: fileUniqueId });

export const pauseDownload = (id: string): Promise<void> => invoke("pause_download", { id });
export const resumeDownload = (id: string): Promise<void> => invoke("resume_download", { id });
export const cancelDownload = (id: string): Promise<void> => invoke("cancel_download", { id });

export const revealInFolder = (path: string): Promise<void> => invoke("reveal_in_folder", { path });
export const openFile = (path: string): Promise<void> => invoke("open_file", { path });
export const openUrl = (url: string): Promise<void> => invoke("open_url", { url });

/** Whether the file is still on disk (missing-file row state in the panel). */
export const fileExists = (path: string): Promise<boolean> => invoke("file_exists", { path });
export const enqueueYouTubeDownload = (
  url: string,
  dir: string,
): Promise<string> => invoke("enqueue_youtube_download", { url, dir });

/** The row fields the thumbnail fetch needs (see the `get_thumbnail` command). */
export type ThumbTarget = Pick<
  CatalogRow["row"],
  "chat_id" | "message_id" | "file_unique_id"
>;

// In-flight dedupe keyed by file_unique_id: concurrent calls for the same
// file (double-click, StrictMode double-effect) share one invoke; the entry
// clears on settle so later calls fetch again — the Rust layer then answers
// from its disk cache / markers / memo, so nothing re-downloads anyway.
const thumbsInflight = new Map<string, Promise<string | null>>();

export function getThumbnail(
  serverId: string,
  t: ThumbTarget,
  url?: string | null,
): Promise<string | null> {
  const pending = thumbsInflight.get(t.file_unique_id);
  if (pending) return pending;
  const p = invoke<string | null>("get_thumbnail", {
    server_id: serverId,
    chat_id: t.chat_id,
    message_id: t.message_id,
    file_unique_id: t.file_unique_id,
    url: url ?? null,
  }).finally(() => thumbsInflight.delete(t.file_unique_id));
  thumbsInflight.set(t.file_unique_id, p);
  return p;
}
