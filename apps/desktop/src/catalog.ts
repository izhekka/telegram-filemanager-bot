export interface CatalogRow {
  row: {
    id: string;
    chat_id: number;
    message_id: number;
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

export type SortMode = "default" | "name" | "size" | "date";

/** Client-side sort of the loaded rows; "default" preserves API order. */
export function sortRows(rows: CatalogRow[], mode: SortMode): CatalogRow[] {
  if (mode === "default") return rows;
  const sorted = [...rows];
  const displayName = (r: CatalogRow) => r.row.file_name ?? r.row.file_unique_id;
  switch (mode) {
    case "name":
      sorted.sort((x, y) => displayName(x).localeCompare(displayName(y)));
      break;
    case "size":
      sorted.sort((x, y) => (y.row.file_size ?? 0) - (x.row.file_size ?? 0));
      break;
    case "date":
      sorted.sort((x, y) => y.row.message_date.localeCompare(x.row.message_date));
      break;
  }
  return sorted;
}
