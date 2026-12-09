import type { ReactNode } from "react";

interface Props {
  open: boolean;
  /** Width in px when expanded (driven by the pane resizer). */
  width: number;
  /** While the drag handle is active the width follows the pointer directly. */
  sliding?: boolean;
  children: ReactNode;
}

export default function DownloadsAside({
  open,
  width,
  sliding = false,
  children,
}: Props) {
  return (
    <aside
      style={{ width: open ? width : 0 }}
      className={`relative flex shrink-0 flex-col overflow-hidden rounded-[10px] bg-card ${
        sliding ? "" : "transition-[width] duration-200 ease-in-out"
      }`}
    >
      {/* Pane header on the same top line as the file-panel header. */}
      <div className="flex h-11 shrink-0 items-center justify-center border-b border-border/50 px-3">
        <span className="text-muted-foreground text-xs font-medium uppercase tracking-wide">
          Downloads
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" style={{ width }}>
        {children}
      </div>
    </aside>
  );
}
