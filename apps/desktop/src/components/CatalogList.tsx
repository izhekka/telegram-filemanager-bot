import type { AlbumGroup, CatalogRow } from "../catalog";
import { albumCaption } from "../catalog";
import { formatBytes, formatDate } from "../lib/format";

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
    <div className="row-line">
      <span className="name">{row.row.file_name ?? row.row.file_unique_id}</span>
      <span className="meta">
        {formatBytes(row.row.file_size)} · {row.row.sender_name ?? "Anonymous"} ·{" "}
        {formatDate(row.row.message_date)}
      </span>
      {row.downloaded && <span className="badge ok">✓</span>}
      {row.unavailable && <span className="badge unavail">⊘</span>}
      <button
        disabled={row.unavailable}
        onClick={() => {
          void onDownload([row.row]);
          void chosenDir;
        }}
      >
        Download
      </button>
    </div>
  );
}

export default function CatalogList({ groups, onDownload, chosenDir }: Props) {
  return (
    <div className="catalog-list">
      {groups.map((g, i) =>
        g.isAlbum ? (
          <div className="album-card" key={`album-${i}`}>
            <div className="album-title">
              {albumCaption(g) ?? `Album of ${g.rows.length}`}
              <button onClick={() => onDownload(g.rows.map((r) => r.row))}>
                Download all {g.rows.length}
              </button>
            </div>
            {g.rows.map((r) => (
              <RowLine key={r.row.id} row={r} onDownload={onDownload} chosenDir={chosenDir} />
            ))}
          </div>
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
