import { useEffect, useRef, useState } from "react";

interface Props {
  label?: string;
  /** "vertical" = col handle emitting X deltas; "horizontal" = row handle emitting Y deltas. */
  orientation?: "vertical" | "horizontal";
  onDelta: (delta: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}

/**
 * Drag handle between flex panes (ZCode-style resizable splits). Emits raw
 * pointer deltas while the user drags; the parent clamps and maps delta →
 * pane width/height (direction differs per side).
 */
export default function PaneResizer({
  label = "Resize",
  orientation = "vertical",
  onDelta,
  onDragStart,
  onDragEnd,
}: Props) {
  const [dragging, setDragging] = useState(false);
  const lastX = useRef(0);
  const lastY = useRef(0);
  // Latest handlers without re-subscribing mid-drag.
  const cb = useRef({ orientation, onDelta, onDragEnd });
  cb.current = { orientation, onDelta, onDragEnd };

  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      const delta =
        cb.current.orientation === "horizontal"
          ? e.clientY - lastY.current
          : e.clientX - lastX.current;
      lastX.current = e.clientX;
      lastY.current = e.clientY;
      cb.current.onDelta(delta);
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
      aria-orientation={orientation}
      aria-label={label}
      tabIndex={0}
      data-dragging={dragging ? "true" : undefined}
      className={`shrink-0 bg-transparent transition-colors hover:bg-foreground/20 focus-visible:bg-foreground/30 data-[dragging]:bg-foreground/30 ${
        orientation === "horizontal"
          ? "h-1 w-auto cursor-row-resize"
          : "w-1 cursor-col-resize"
      }`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        lastX.current = e.clientX;
        lastY.current = e.clientY;
        setDragging(true);
        onDragStart?.();
      }}
      onKeyDown={(e) => {
        // Divider follows the arrow on both orientations: vertical Right/Up
        // emits +, horizontal Down/Right emits + (Up moves the divider up,
        // matching the pointer where dragging up grows the top pane).
        const plus = cb.current.orientation === "horizontal"
          ? e.key === "ArrowDown" || e.key === "ArrowRight"
          : e.key === "ArrowRight" || e.key === "ArrowUp";
        const minus = cb.current.orientation === "horizontal"
          ? e.key === "ArrowUp" || e.key === "ArrowLeft"
          : e.key === "ArrowLeft" || e.key === "ArrowDown";
        const step = plus ? 8 : minus ? -8 : 0;
        if (step === 0) return;
        e.preventDefault();
        cb.current.onDelta(step);
      }}
    />
  );
}
