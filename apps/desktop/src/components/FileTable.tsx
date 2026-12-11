import type { CatalogRow } from "../catalog";
import { mediaTypeDotClass } from "../lib/mediaTypeColors";
import { formatBytes, formatDate } from "../lib/format";
import { youtubeId } from "../lib/youtube";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Download, ExternalLink } from "lucide-react";

interface Props {
  rows: CatalogRow[];
  onDownload: (rows: CatalogRow["row"][]) => void;
  /** Link rows only: open the row's URL in the system browser. */
  onOpenLink?: (row: CatalogRow["row"]) => void;
  /** file_unique_id of the selected row (drives the Preview panel). */
  selectedUniqueId: string | null;
  onSelect: (row: CatalogRow) => void;
}

// Supabase-table-editor look on shadcn Table primitives: hairline cell grid
// (vertical + horizontal), medium-weight muted header, sticky header and
// right-stuck action column (ui/table.tsx drops the container overflow so
// the main pane stays the sticky scrollport).
export default function FileTable({
  rows,
  onDownload,
  onOpenLink,
  selectedUniqueId,
  onSelect,
}: Props) {
  return (
    <Table className="w-full text-xs">
      <TableHeader>
        <TableRow className="border-border hover:bg-transparent">
          {["Type", "File name", "Size", "Created at", "Actions"].map(
            (label, i) => (
              <TableHead
                key={label}
                scope="col"
                className={`sticky top-0 z-10 border-b border-border bg-card px-2 py-1.5 text-left align-middle font-medium text-muted-foreground h-auto ${
                  i === 0 ? "w-10" : ""
                } ${i === 2 ? "text-right" : ""} ${
                  i === 4 ? "sticky right-0 z-10 border-l" : "border-r"
                }`}
              >
                {label}
              </TableHead>
            ),
          )}
        </TableRow>
      </TableHeader>
      <TableBody className="[&_tr:last-child]:border-b">
        {rows.map((r) => (
          <TableRow
            key={r.row.id}
            onClick={() => onSelect(r)}
            className={`border-b border-border/50 hover:bg-accent/50 ${
              selectedUniqueId === r.row.file_unique_id ? "bg-accent" : ""
            }`}
          >
            <TableCell className="w-10 px-2 py-1">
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
            <TableCell className="px-2 py-1 text-right">
              {r.row.media_type === "link" ? "-" : formatBytes(r.row.file_size)}
            </TableCell>
            <TableCell className="px-2 py-1">
              {formatDate(r.row.message_date)}
            </TableCell>
            <TableCell className="sticky right-0 z-10 border-b border-border/50 bg-card px-2 py-1 text-center">
              {r.row.media_type === "link" ? (
                <>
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
                  {youtubeId(r.row.file_name ?? "") !== null && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title="Download"
                      aria-label="Download"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDownload([r.row]);
                      }}
                    >
                      <Download className="size-3.5" />
                    </Button>
                  )}
                </>
              ) : (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="Download"
                  aria-label="Download"
                  disabled={r.unavailable}
                  onClick={(e) => {
                    // A download click is not a selection click (row onClick).
                    e.stopPropagation();
                    onDownload([r.row]);
                  }}
                >
                  <Download className="size-3.5" />
                </Button>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
