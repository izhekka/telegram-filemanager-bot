import type { SortKey } from "../catalog";

export interface ColumnDef {
  key: SortKey;
  label: string;
  width: number;
  min: number;
}

export const COLUMNS: ColumnDef[] = [
  { key: "type", label: "Type", width: 56, min: 44 },
  { key: "name", label: "File name", width: 360, min: 120 },
  { key: "size", label: "Size", width: 80, min: 56 },
  { key: "date", label: "Created at", width: 100, min: 72 },
  { key: "user", label: "Username", width: 130, min: 72 },
];

/** Two 28px icon slots + padding. */
export const ACTIONS_WIDTH = 72;

export type ColumnWidths = Record<string, number>;

export const clampWidth = (c: ColumnDef, w: number): number =>
  Math.max(c.min, Math.round(w));
export const columnWidth = (widths: ColumnWidths, c: ColumnDef): number =>
  clampWidth(c, widths[c.key] ?? c.width);
