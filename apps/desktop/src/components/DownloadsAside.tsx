import type { ReactNode } from "react";

interface Props {
  open: boolean;
  /** Width in px when expanded (driven by the pane resizer). */
  width: number;
  /** While the drag handle is active the width follows the pointer directly. */
  sliding?: boolean;
  /** Top section: the selected file's thumbnail (PreviewPanel). */
  preview: ReactNode;
  /** Bottom section: the download queue (DownloadsPanel). */
  downloads: ReactNode;
}

/**
 * The right panel: Preview (top, takes the remaining height) above
 * Downloads (bottom, natural height capped at half the pane). One toggle
 * hides the whole aside — both sections slide out together (owner pick C).
 */
export default function DownloadsAside({
  open,
  width,
  sliding = false,
  preview,
  downloads,
}: Props) {
  return (
    // Transparent shell (owner ruling: Preview and Downloads render as
    // separate bordered "islands" with a gap); closing still slides to 0.
    <aside
      style={{ width: open ? width : 0 }}
      className={`relative flex shrink-0 flex-col gap-1 overflow-hidden rounded-lg ${
        sliding ? "" : "transition-[width] duration-200 ease-in-out"
      }`}
    >
      <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
        {/* Pane headers on the same top line as the file-panel header. */}
        <div className="flex h-11 shrink-0 items-center justify-center border-b border-border/50 px-3">
          <span className="text-muted-foreground text-xs font-medium uppercase tracking-wide">
            Preview
          </span>
        </div>
        {/* Preview hugs its content (owner ruling: Downloads sits right after
            the image + paddings, not pushed to the panel bottom); clamped so a
            huge thumb still scrolls instead of blowing the pane. */}
        <div className="max-h-[60%] overflow-auto" style={{ width }}>
          {preview}
        </div>
      </section>
      {/* Downloads island fills down to the window bottom (owner ruling);
          the queue scrolls inside it. */}
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card">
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
