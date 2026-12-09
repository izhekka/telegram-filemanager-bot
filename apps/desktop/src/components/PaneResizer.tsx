import { useEffect, useRef, useState } from "react";

interface Props {
  label?: string;
  onDelta: (deltaX: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}

/**
 * Vertical drag handle between flex panes (ZCode-style resizable splits).
 * Emits raw pointer deltas while the user drags; the parent clamps and maps
 * delta → pane width (direction differs per side).
 */
export default function PaneResizer({
  label = "Resize",
  onDelta,
  onDragStart,
  onDragEnd,
}: Props) {
  const [dragging, setDragging] = useState(false);
  const lastX = useRef(0);
  // Latest handlers without re-subscribing mid-drag.
  const cb = useRef({ onDelta, onDragEnd });
  cb.current = { onDelta, onDragEnd };

  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      cb.current.onDelta(e.clientX - lastX.current);
      lastX.current = e.clientX;
    };
    const up = () => {
      setDragging(false);
      cb.current.onDragEnd?.();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [dragging]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      data-dragging={dragging ? "true" : undefined}
      className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-foreground/20 focus-visible:bg-foreground/30 data-[dragging]:bg-foreground/30"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        lastX.current = e.clientX;
        setDragging(true);
        onDragStart?.();
      }}
      onKeyDown={(e) => {
        const step =
          e.key === "ArrowRight" || e.key === "ArrowUp"
            ? 8
            : e.key === "ArrowLeft" || e.key === "ArrowDown"
              ? -8
              : 0;
        if (step === 0) return;
        e.preventDefault();
        cb.current.onDelta(step);
      }}
    />
  );
}
