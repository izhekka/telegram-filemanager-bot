import type { CatalogRow } from "../catalog";
import { mediaTypeDotClass } from "../lib/mediaTypeColors";
import { formatBytes, formatDate } from "../lib/format";
import { Button } from "@/components/ui/button";
import { Download } from "lucide-react";

interface Props {
  rows: CatalogRow[];
  onDownload: (rows: CatalogRow["row"][]) => void;
}

// Supabase-table-editor look: hairline cell grid (vertical + horizontal),
// medium-weight muted header, sticky header and right-stuck action column.
export default function FileTable({ rows, onDownload }: Props) {
  return (
    <table className="w-full text-xs">
      <thead>
        <tr>
          {["Type", "File name", "Size", "Created at", "Actions"].map((label, i) => (
            <th
              key={label}
              scope="col"
              className={`sticky top-0 z-10 border-b border-border bg-card px-2 py-1.5 text-left font-medium text-muted-foreground ${
                i === 0 ? "w-10" : ""
              } ${i === 2 ? "text-right" : ""} ${
                i === 4 ? "sticky right-0 z-10 border-l" : "border-r"
              }`}
            >
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.row.id} className="border-b border-border/50 hover:bg-accent/50">
            <td className="w-10 px-2 py-1">
              <span
                aria-hidden
                className={`inline-block size-2 rounded-full ${mediaTypeDotClass(r.row.media_type)}`}
              />
            </td>
            <td className="max-w-0 px-2 py-1">
              <span className="block truncate">
                {r.row.file_name ?? r.row.file_unique_id}
              </span>
            </td>
            <td className="px-2 py-1 text-right whitespace-nowrap">
              {formatBytes(r.row.file_size)}
            </td>
            <td className="px-2 py-1 whitespace-nowrap">
              {formatDate(r.row.message_date)}
            </td>
            <td className="sticky right-0 z-10 border-b border-border/50 bg-card px-2 py-1 text-center">
              <Button
                variant="ghost"
                size="icon-sm"
                title="Download"
                aria-label="Download"
                disabled={r.unavailable}
                onClick={() => onDownload([r.row])}
              >
                <Download className="size-3.5" />
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
