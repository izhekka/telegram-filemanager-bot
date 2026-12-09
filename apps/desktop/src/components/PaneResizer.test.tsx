import { fireEvent, render, screen } from "@testing-library/react";
import { vi } from "vitest";
import PaneResizer from "./PaneResizer";

test("drag emits pointer deltas and toggles the dragging state", () => {
  const onDelta = vi.fn();
  const onDragStart = vi.fn();
  const onDragEnd = vi.fn();
  render(<PaneResizer onDelta={onDelta} onDragStart={onDragStart} onDragEnd={onDragEnd} />);
  const handle = screen.getByRole("separator", { name: "Resize" });

  fireEvent.pointerDown(handle, { clientX: 100, button: 0 });
  expect(onDragStart).toHaveBeenCalledOnce();
  expect(handle.getAttribute("data-dragging")).toBe("true");

  fireEvent.pointerMove(window, { clientX: 110 });
  expect(onDelta).toHaveBeenLastCalledWith(10);
  fireEvent.pointerMove(window, { clientX: 90 });
  expect(onDelta).toHaveBeenLastCalledWith(-20);
  expect(onDelta).toHaveBeenCalledTimes(2);

  fireEvent.pointerUp(window);
  expect(onDragEnd).toHaveBeenCalledOnce();
  expect(handle.getAttribute("data-dragging")).not.toBe("true");

  // Moves without a preceding pointerDown are ignored.
  fireEvent.pointerMove(window, { clientX: 500 });
  expect(onDelta).toHaveBeenCalledTimes(2);
});
