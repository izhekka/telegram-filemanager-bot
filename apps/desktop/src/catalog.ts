export interface CatalogRow {
  row: {
    id: string;
    chat_id: number;
    message_id: number;
    message_thread_id: number | null;
    media_type: string;
    file_unique_id: string;
    file_name: string | null;
    mime_type: string | null;
    file_size: number | null;
    media_group_id: string | null;
    sender_user_id: number | null;
    sender_name: string | null;
    caption: string | null;
    message_date: string;
    created_at: string;
    updated_at: string;
  };
  downloaded: boolean;
  unavailable: boolean;
}

export interface AlbumGroup {
  rows: CatalogRow[];
  isAlbum: boolean;
}

/** Group consecutive rows sharing a non-null media_group_id into albums. */
export function groupAlbums(rows: CatalogRow[]): AlbumGroup[] {
  const groups: AlbumGroup[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (
      last !== undefined &&
      last.isAlbum &&
      last.rows[0].row.media_group_id !== null &&
      last.rows[0].row.media_group_id === r.row.media_group_id
    ) {
      last.rows.push(r);
    } else if (r.row.media_group_id !== null) {
      groups.push({ rows: [r], isAlbum: true });
    } else {
      groups.push({ rows: [r], isAlbum: false });
    }
  }
  return groups;
}

export function albumCaption(group: AlbumGroup): string | null {
  for (const r of group.rows) {
    if (r.row.caption !== null) return r.row.caption;
  }
  return null;
}

export type SortKey = "type" | "name" | "size" | "date" | "user";
export interface TableSort {
  key: SortKey;
  dir: "asc" | "desc";
}

const sortValue = (r: CatalogRow, key: SortKey): string | number => {
  switch (key) {
    case "type":
      return r.row.media_type;
    case "name":
      return (r.row.file_name ?? r.row.file_unique_id).toLowerCase();
    // Links show "-" for size: they sort as 0.
    case "size":
      return r.row.media_type === "link" ? 0 : (r.row.file_size ?? 0);
    case "date":
      return r.row.message_date;
    case "user":
      return (r.row.sender_name ?? "").toLowerCase();
  }
};

/** Client-side sort of the loaded rows; null preserves API order. */
export function sortRows(rows: CatalogRow[], sort: TableSort | null): CatalogRow[] {
  if (sort === null) return rows;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((x, y) => {
    const a = sortValue(x, sort.key);
    const b = sortValue(y, sort.key);
    return (
      sign *
      (typeof a === "number" && typeof b === "number"
        ? a - b
        : String(a).localeCompare(String(b)))
    );
  });
}

/** Header click: asc → desc → off; a different key starts at asc. */
export function nextSort(cur: TableSort | null, key: SortKey): TableSort | null {
  if (cur === null || cur.key !== key) return { key, dir: "asc" };
  return cur.dir === "asc" ? { key, dir: "desc" } : null;
}

export interface TopicSection {
  id: string;
  threadId: number | null;
  rows: CatalogRow[];
}

/** Sections by topic: "General" (no thread) first, then by thread id.
 *  null when no row has a thread id → the caller shows one plain table. */
export function groupByTopic(rows: CatalogRow[]): TopicSection[] | null {
  if (!rows.some((r) => r.row.message_thread_id !== null)) return null;
  const byThread = new Map<number | null, CatalogRow[]>();
  for (const r of rows) {
    const k = r.row.message_thread_id;
    byThread.set(k, [...(byThread.get(k) ?? []), r]);
  }
  return [...byThread.entries()]
    .sort(([a], [b]) => (a === null ? -1 : b === null ? 1 : a - b))
    .map(([threadId, rs]) => ({
      id: threadId === null ? "general" : String(threadId),
      threadId,
      rows: rs,
    }));
}

/** Visible rows in render order: sections' rows skipping collapsed ones;
 *  a plain chat (sections null) is the whole list. Keys match
 *  TopicSections' sectionKey ("<chatId>:<id>"). */
export function visibleRows(
  rows: CatalogRow[],
  sections: TopicSection[] | null,
  collapsed: string[],
  chatId: number | null,
): CatalogRow[] {
  if (sections === null) return rows;
  return sections.flatMap((s) =>
    collapsed.includes(`${chatId}:${s.id}`) ? [] : s.rows,
  );
}

/** Section-name precedence (spec 2026-12-20-topic-name-backfill): the MTProto
 *  backfill wins; the server's chats list backs it up. Keys of `fetched` are
 *  stringified thread ids (JSON round-trip). */
export function mergeTopicNames(
  server: Map<number, string>,
  fetched?: Record<string, string>,
): Map<number, string> {
  const m = new Map(server);
  for (const [k, v] of Object.entries(fetched ?? {})) m.set(Number(k), v);
  return m;
}
