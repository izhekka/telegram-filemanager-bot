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

test("is focusable and arrow keys emit ±8 deltas with preventDefault", () => {
  const onDelta = vi.fn();
  render(<PaneResizer onDelta={onDelta} />);
  const handle = screen.getByRole("separator", { name: "Resize" });
  expect(handle).toHaveAttribute("tabindex", "0");
  const keyDown = (key: string) => {
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    handle.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  expect(keyDown("ArrowRight")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(8);
  expect(keyDown("ArrowLeft")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(-8);
  expect(keyDown("ArrowUp")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(8);
  expect(keyDown("ArrowDown")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(-8);
  expect(keyDown("x")).toBe(false);
  expect(onDelta).toHaveBeenCalledTimes(4);
});

test("horizontal mode emits Y deltas with horizontal separator semantics", () => {
  const onDelta = vi.fn();
  render(<PaneResizer orientation="horizontal" label="Resize split" onDelta={onDelta} />);
  const handle = screen.getByRole("separator", { name: "Resize split" });
  expect(handle).toHaveAttribute("aria-orientation", "horizontal");
  fireEvent.pointerDown(handle, { clientY: 100, button: 0 });
  fireEvent.pointerMove(window, { clientY: 115 });
  expect(onDelta).toHaveBeenLastCalledWith(15);
  fireEvent.pointerMove(window, { clientY: 92 });
  expect(onDelta).toHaveBeenLastCalledWith(-23);
  fireEvent.pointerUp(window);
});

test("horizontal mode arrow keys move the divider with the arrow (Up grows the top pane)", () => {
  const onDelta = vi.fn();
  render(<PaneResizer orientation="horizontal" onDelta={onDelta} />);
  const handle = screen.getByRole("separator", { name: "Resize" });
  const keyDown = (key: string) => {
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    handle.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  // Horizontal: Up = divider up (−, top pane grows), Down = divider down (+),
  // matching the pointer (drag up = top pane grows) and the vertical handles'
  // divider-follows-arrow convention.
  expect(keyDown("ArrowUp")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(-8);
  expect(keyDown("ArrowDown")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(8);
  expect(keyDown("ArrowLeft")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(-8);
  expect(keyDown("ArrowRight")).toBe(true);
  expect(onDelta).toHaveBeenLastCalledWith(8);
});
