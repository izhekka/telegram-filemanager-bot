import type { CatalogRow, SortKey, TableSort } from "../catalog";
import { mediaTypeDotClass } from "../lib/mediaTypeColors";
import { formatBytes, formatDate } from "../lib/format";
import { youtubeId } from "../lib/youtube";
import {
  ACTIONS_WIDTH,
  COLUMNS,
  clampWidth,
  columnWidth,
  type ColumnDef,
  type ColumnWidths,
} from "../lib/tableColumns";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { ChevronDown, ChevronUp, Download, ExternalLink } from "lucide-react";

interface Props {
  /** Already sorted by the caller. */
  rows: CatalogRow[];
  widths: ColumnWidths;
  sort: TableSort | null;
  /** Header click; the caller applies `nextSort`. */
  onSort: (key: SortKey) => void;
  onResize: (key: SortKey, width: number) => void;
  onDownload: (rows: CatalogRow["row"][]) => void;
  /** Link rows only: open the row's URL in the system browser. */
  onOpenLink?: (row: CatalogRow["row"]) => void;
  /** DB record id of the selected row (drives the Preview panel). Links
   *  sharing a URL share file_unique_id, so selection keys on row.id. */
  selectedRowId: string | null;
  onSelect: (row: CatalogRow) => void;
}

// Supabase-table-editor look on shadcn Table primitives: hairline cell grid
// (vertical + horizontal), medium-weight muted header, sticky header and
// right-stuck action column (ui/table.tsx drops the container overflow so
// the main pane stays the sticky scrollport). Fixed layout: column widths
// come from `widths` (resizable); the Actions column is a fixed 2-slot width.
export default function FileTable({
  rows,
  widths,
  sort,
  onSort,
  onResize,
  onDownload,
  onOpenLink,
  selectedRowId,
  onSelect,
}: Props) {
  const startResize = (e: React.MouseEvent, c: ColumnDef) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = columnWidth(widths, c);
    const move = (ev: MouseEvent) =>
      onResize(c.key, clampWidth(c, startW + ev.clientX - startX));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const total =
    COLUMNS.reduce((sum, c) => sum + columnWidth(widths, c), 0) + ACTIONS_WIDTH;

  return (
    <Table className="w-full table-fixed text-xs" style={{ minWidth: total }}>
      <colgroup>
        {COLUMNS.map((c) => (
          <col key={c.key} style={{ width: columnWidth(widths, c) }} />
        ))}
        <col style={{ width: ACTIONS_WIDTH }} />
      </colgroup>
      <TableHeader>
        <TableRow className="border-border hover:bg-transparent">
          {COLUMNS.map((c) => {
            const active = sort?.key === c.key ? sort : null;
            return (
              <TableHead
                key={c.key}
                scope="col"
                aria-sort={
                  active ? (active.dir === "asc" ? "ascending" : "descending") : undefined
                }
                className="relative sticky top-0 z-10 h-auto border-b border-r border-border bg-card px-2 py-1.5 text-left align-middle text-xs font-medium uppercase text-muted-foreground"
              >
                <button
                  type="button"
                  onClick={() => onSort(c.key)}
                  className="flex w-full items-center gap-1 text-left uppercase"
                >
                  <span className="truncate">{c.label}</span>
                  {active &&
                    (active.dir === "asc" ? (
                      <ChevronUp className="size-3 shrink-0" />
                    ) : (
                      <ChevronDown className="size-3 shrink-0" />
                    ))}
                </button>
                <span
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Resize ${c.label}`}
                  onMouseDown={(e) => startResize(e, c)}
                  className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-border"
                />
              </TableHead>
            );
          })}
          <TableHead
            scope="col"
            className="sticky right-0 top-0 z-10 h-auto border-b border-l border-border bg-card px-2 py-1.5 text-left align-middle text-xs font-medium uppercase text-muted-foreground"
          >
            Actions
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="[&_tr:last-child]:border-b">
        {rows.map((r) => {
          const isLink = r.row.media_type === "link";
          const showDownload = isLink ? youtubeId(r.row.file_name ?? "") !== null : true;
          return (
            <TableRow
              key={r.row.id}
              onClick={() => onSelect(r)}
              data-selected-row={
                selectedRowId === r.row.id ? "true" : undefined
              }
              className={`border-b border-border/50 hover:bg-accent/50 ${
                selectedRowId === r.row.id ? "bg-accent" : ""
              }`}
            >
              <TableCell className="px-2 py-1 text-center">
                <span
                  aria-hidden
                  className={`inline-block size-2 rounded-full ${mediaTypeDotClass(r.row.media_type)}`}
                />
              </TableCell>
              <TableCell className="max-w-0 px-2 py-1">
                <span className="block truncate">
                  {r.row.file_name ?? r.row.file_unique_id}
                </span>
              </TableCell>
              <TableCell className="px-2 py-1">
                {isLink ? "-" : formatBytes(r.row.file_size)}
              </TableCell>
              <TableCell className="px-2 py-1">{formatDate(r.row.message_date)}</TableCell>
              <TableCell className="max-w-0 px-2 py-1">
                <span className="block truncate">{r.row.sender_name ?? ""}</span>
              </TableCell>
              <TableCell className="sticky right-0 z-10 border-b border-border/50 bg-card px-1 py-1">
                <div className="flex">
                  <span
                    data-slot-name="open"
                    className="inline-flex size-7 items-center justify-center"
                  >
                    {isLink && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="Open"
                        aria-label="Open"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenLink?.(r.row);
                        }}
                      >
                        <ExternalLink className="size-3.5" />
                      </Button>
                    )}
                  </span>
                  <span
                    data-slot-name="download"
                    className="inline-flex size-7 items-center justify-center"
                  >
                    {showDownload && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="Download"
                        aria-label="Download"
                        disabled={!isLink && r.unavailable}
                        onClick={(e) => {
                          // A download click is not a selection click (row onClick).
                          e.stopPropagation();
                          onDownload([r.row]);
                        }}
                      >
                        <Download className="size-3.5" />
                      </Button>
                    )}
                  </span>
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
