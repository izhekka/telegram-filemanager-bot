import type { AlbumGroup, CatalogRow } from "../catalog";
import { albumCaption } from "../catalog";
import { formatBytes, formatDate } from "../lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";

interface Props {
  groups: AlbumGroup[];
  onDownload: (rows: CatalogRow["row"][]) => void;
  chosenDir: string | null;
}

function RowLine({
  row,
  onDownload,
  chosenDir,
}: {
  row: CatalogRow;
  onDownload: (rows: CatalogRow["row"][]) => void;
  chosenDir: string | null;
}) {
  return (
    <div className="flex items-center gap-2 py-0.5">
      <span className="font-medium truncate">{row.row.file_name ?? row.row.file_unique_id}</span>
      <span className="text-muted-foreground text-xs">
        {formatBytes(row.row.file_size)} · {row.row.sender_name ?? "Anonymous"} ·{" "}
        {formatDate(row.row.message_date)}
      </span>
      {row.downloaded && <Badge>✓</Badge>}
      {row.unavailable && <Badge variant="destructive">⊘</Badge>}
      <Button
        variant="outline"
        size="sm"
        disabled={row.unavailable}
        onClick={() => {
          void onDownload([row.row]);
          void chosenDir;
        }}
      >
        Download
      </Button>
    </div>
  );
}

export default function CatalogList({ groups, onDownload, chosenDir }: Props) {
  return (
    <div className="flex flex-col gap-2">
      {groups.map((g, i) =>
        g.isAlbum ? (
          <Card key={`album-${i}`}>
            <CardHeader className="flex flex-row items-center justify-between">
              <span className="font-medium">{albumCaption(g) ?? `Album of ${g.rows.length}`}</span>
              <Button variant="outline" size="sm" onClick={() => onDownload(g.rows.map((r) => r.row))}>
                Download all {g.rows.length}
              </Button>
            </CardHeader>
            {g.rows.map((r) => (
              <div className="px-6" key={r.row.id}>
                <RowLine row={r} onDownload={onDownload} chosenDir={chosenDir} />
              </div>
            ))}
          </Card>
        ) : (
          <RowLine
            key={g.rows[0].row.id}
            row={g.rows[0]}
            onDownload={onDownload}
            chosenDir={chosenDir}
          />
        ),
      )}
    </div>
  );
}
