import type { CatalogRow } from "../catalog";

export function makeRow(
  overrides: Partial<CatalogRow["row"]> = {},
  flags: { unavailable?: boolean; downloaded?: boolean } = {},
): CatalogRow {
  return {
    row: {
      id: "00000000-0000-0000-0000-000000000001",
      chat_id: 1,
      message_id: 1,
      message_thread_id: null,
      media_type: "photo",
      file_unique_id: "uniq1",
      file_name: "holiday.jpg",
      mime_type: "image/jpeg",
      file_size: 2 * 1024 * 1024,
      media_group_id: null,
      sender_user_id: null,
      sender_name: "Ann",
      caption: null,
      message_date: "2026-01-02T03:04:05Z",
      created_at: "2026-01-02T03:04:09Z",
      updated_at: "2026-01-02T03:04:09Z",
      ...overrides,
    },
    downloaded: false,
    unavailable: false,
    ...flags,
  };
}
