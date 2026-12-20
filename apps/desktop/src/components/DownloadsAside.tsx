import { useRef, type ReactNode } from "react";
import PaneResizer from "./PaneResizer";

// Split minimums (spec 2026-12-21-tg-archive-rename-pane-split): the preview
// island must show the image + header + name text; downloads keeps a header
// + one queue row. DIVIDER_SPACE = the h-1 handle only — the islands keep
// the same 4px separation they had before the split (owner fix request).
const PREVIEW_MIN_HEIGHT = 420;
const DOWNLOADS_MIN_HEIGHT = 100;
const DIVIDER_SPACE = 4;

interface Props {
  open: boolean;
  /** Width in px when expanded (driven by the pane resizer). */
  width: number;
  /** While the drag handle is active the width follows the pointer directly. */
  sliding?: boolean;
  /** Preview island height in px; null = 50/50 split with Downloads. */
  previewHeight: number | null;
  /** Called with the clamped px height while the divider drags. */
  onPreviewHeightChange: (px: number) => void;
  /** Top section: the selected file's thumbnail (PreviewPanel). */
  preview: ReactNode;
  /** Bottom section: the download queue (DownloadsPanel). */
  downloads: ReactNode;
}

/**
 * The right panel: Preview above Downloads, split 50/50 by default with a
 * draggable divider between them (owner spec 2026-12-21). One toggle hides
 * the whole aside — both sections slide out together (owner pick C).
 */
export default function DownloadsAside({
  open,
  width,
  sliding = false,
  previewHeight,
  onPreviewHeightChange,
  preview,
  downloads,
}: Props) {
  const paneRef = useRef<HTMLElement>(null);

  // Divider drag: the divider is the preview island's bottom edge, so
  // dragging down grows the preview (owner fix request — matches the left/
  // right gutters' drag-the-edge-outward model); clamped so both islands
  // keep their minimums.
  const handleDividerDelta = (dy: number) => {
    const pane = paneRef.current?.clientHeight ?? 0;
    const base = previewHeight ?? pane / 2;
    const max = Math.max(PREVIEW_MIN_HEIGHT, pane - DOWNLOADS_MIN_HEIGHT - DIVIDER_SPACE);
    onPreviewHeightChange(Math.min(max, Math.max(PREVIEW_MIN_HEIGHT, base + dy)));
  };

  return (
    // Transparent shell (owner ruling: Preview and Downloads render as
    // separate bordered "islands" with a gap); closing still slides to 0.
    <aside
      ref={paneRef}
      style={{ width: open ? width : 0 }}
      className={`relative flex shrink-0 flex-col overflow-hidden rounded-lg ${
        sliding ? "" : "transition-[width] duration-200 ease-in-out"
      }`}
    >
      <section
        style={{ height: previewHeight ?? "50%", minHeight: PREVIEW_MIN_HEIGHT }}
        className="flex flex-col overflow-hidden rounded-lg border border-border bg-card"
      >
        {/* Pane headers on the same top line as the file-panel header. */}
        <div className="flex h-11 shrink-0 items-center justify-center border-b border-border/50 px-3">
          <span className="text-muted-foreground text-xs font-medium uppercase tracking-wide">
            Preview
          </span>
        </div>
        {/* Bounded box for the image (spec request 5): the thumb scales to
            this island, so widening the gutter grows the image. */}
        <div className="min-h-0 flex-1 overflow-auto" style={{ width }}>
          {preview}
        </div>
      </section>
      <PaneResizer
        orientation="horizontal"
        label="Resize preview split"
        onDelta={handleDividerDelta}
      />
      {/* Downloads island fills the rest down to the window bottom; the
          queue scrolls inside it. */}
      <section
        style={{ minHeight: DOWNLOADS_MIN_HEIGHT }}
        className="flex flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card"
      >
        <div className="flex h-11 shrink-0 items-center justify-center border-b border-border/50 px-3">
          <span className="text-muted-foreground text-xs font-medium uppercase tracking-wide">
            Downloads
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-auto" style={{ width }}>
          {downloads}
        </div>
      </section>
    </aside>
  );
}
