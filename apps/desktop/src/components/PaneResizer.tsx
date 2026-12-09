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
      data-dragging={dragging ? "true" : undefined}
      className="w-1 shrink-0 cursor-col-resize bg-sky-500/0 transition-colors hover:bg-sky-500/40 data-[dragging]:bg-sky-500/60"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        lastX.current = e.clientX;
        setDragging(true);
        onDragStart?.();
      }}
    />
  );
}
