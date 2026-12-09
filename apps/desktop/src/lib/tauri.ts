import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { CatalogRow } from "../catalog";

export interface ListParams {
  q?: string;
  media_type?: string;
  chat_id?: number;
  limit?: number;
  offset?: number;
}

export const loadCatalog = (params: ListParams): Promise<CatalogRow[]> =>
  invoke("load_catalog", {
    params: { ...params, limit: params.limit ?? 50, offset: params.offset ?? 0 },
  });

export const enqueueDownload = (row: CatalogRow["row"], dir: string): Promise<string> =>
  invoke("enqueue_download", { row, dir });

export const openFolderDialog = (): Promise<string | null> =>
  open({ directory: true, multiple: false });

export const saveSettings = (api_base_url: string, bearer_key: string): Promise<void> =>
  invoke("save_settings", { api_base_url, bearer_key });

export const getSettingsView = (): Promise<{ configured: boolean; api_base_url: string | null }> =>
  invoke("get_settings_view");

export const testConnection = (api_base_url: string, bearer_key: string): Promise<void> =>
  invoke("test_connection", { api_base_url, bearer_key });

export const connectEngine = (): Promise<void> => invoke("connect_engine");

export const pauseDownload = (id: string): Promise<void> => invoke("pause_download", { id });
export const resumeDownload = (id: string): Promise<void> => invoke("resume_download", { id });
export const cancelDownload = (id: string): Promise<void> => invoke("cancel_download", { id });

export const revealInFolder = (path: string): Promise<void> => invoke("reveal_in_folder", { path });
export const openFile = (path: string): Promise<void> => invoke("open_file", { path });
