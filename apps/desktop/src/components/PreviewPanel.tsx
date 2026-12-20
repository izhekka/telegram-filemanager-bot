import { useEffect, useRef, useState } from "react";
import {
  Clapperboard,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Mic,
  Music,
  Sticker,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { CatalogRow } from "../catalog";
import { getThumbnail } from "../lib/tauri";

/** Media types Telegram never generates thumbnails for. */
const NO_THUMB_TYPES = new Set(["audio", "voice"]);

const TYPE_ICONS: Record<string, LucideIcon> = {
  photo: ImageIcon,
  video: Film,
  video_note: Video,
  animation: Clapperboard,
  sticker: Sticker,
  document: FileText,
  audio: Music,
  voice: Mic,
  link: Link2,
};

type ViewState =
  | { kind: "hint" }
  | { kind: "icon" }
  | { kind: "loading" }
  | { kind: "thumb"; url: string }
  | { kind: "error"; message: string };

interface Props {
  serverId: string | null;
  /** Currently selected catalog row (row click in the file table). */
  selected: CatalogRow | null;
}

/**
 * The Preview half of the right panel: the selected file's Telegram
 * thumbnail, fetched through `get_thumbnail` (disk cache → none marker →
 * memo → MTProto). Audio/voice and unavailable rows never fetch — they have
 * no thumbnail by construction (spec §Goals).
 */
export default function PreviewPanel({ serverId, selected }: Props) {
  const [view, setView] = useState<ViewState>({ kind: "hint" });
  // Stale-response guard: only the latest selection may touch state.
  const reqRef = useRef(0);

  useEffect(() => {
    const req = ++reqRef.current;
    if (!selected || !serverId) {
      setView({ kind: "hint" });
      return;
    }
    if (selected.unavailable || NO_THUMB_TYPES.has(selected.row.media_type)) {
      setView({ kind: "icon" });
      return;
    }
    setView({ kind: "loading" });
    getThumbnail(
      serverId,
      selected.row,
      selected.row.media_type === "link" ? selected.row.file_name : undefined,
    )
      .then((url) => {
        if (req !== reqRef.current) return;
        setView(url ? { kind: "thumb", url } : { kind: "icon" });
      })
      .catch((e) => {
        if (req !== reqRef.current) return;
        setView({ kind: "error", message: String(e) });
      });
  }, [selected, serverId]);

  const name = selected?.row.file_name ?? selected?.row.file_unique_id;
  const Icon = selected ? TYPE_ICONS[selected.row.media_type] : undefined;
  return (
    <div className="flex h-full flex-col items-center gap-1.5 p-3">
      {view.kind === "hint" && (
        <span className="text-muted-foreground text-xs">
          Select a file to preview
        </span>
      )}
      {view.kind === "loading" && (
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      )}
      {view.kind === "thumb" && name && (
        <>
          {/* Fills the preview island (spec request 5): the thumb scales
              with the gutter/split up to its natural size, centered, so the
              space left/right/top of it stays even. */}
          <div className="flex min-h-0 w-full flex-1 items-center justify-center">
            <img
              src={view.url}
              alt={name}
              className="h-full w-full rounded-md object-contain"
            />
          </div>
          <span className="max-w-full truncate text-muted-foreground text-xs">
            {name}
          </span>
        </>
      )}
      {view.kind === "icon" && name && (
        <>
          {/* Same layout as the thumb view: the icon centers in the flex-1
              box, the name stays pinned at the island's bottom (owner AC). */}
          <div className="flex min-h-0 w-full flex-1 items-center justify-center">
            {Icon && <Icon aria-hidden className="size-12 text-muted-foreground" />}
          </div>
          <span className="max-w-full truncate text-muted-foreground text-xs">
            {name}
          </span>
        </>
      )}
      {view.kind === "error" && (
        <span className="text-destructive text-xs">{view.message}</span>
      )}
    </div>
  );
}
