import { fireEvent, render, screen } from "@testing-library/react";
import { vi, afterEach } from "vitest";
import SearchBar from "./SearchBar";

afterEach(() => vi.useRealTimers());

test("fires onSearch once, 300ms after typing stops", () => {
  vi.useFakeTimers();
  const onSearch = vi.fn();
  render(<SearchBar onSearch={onSearch} />);
  const box = screen.getByRole("searchbox");

  fireEvent.change(box, { target: { value: "invoice" } });
  expect(onSearch).not.toHaveBeenCalled();

  vi.advanceTimersByTime(300);
  expect(onSearch).toHaveBeenCalledTimes(1);
  expect(onSearch).toHaveBeenCalledWith("invoice");
});

test("each keystroke resets the timer; only the final value fires", () => {
  vi.useFakeTimers();
  const onSearch = vi.fn();
  render(<SearchBar onSearch={onSearch} />);
  const box = screen.getByRole("searchbox");

  // "ab{backspace}": three changes — "a", "ab", "a" — each restarting the debounce
  fireEvent.change(box, { target: { value: "a" } });
  vi.advanceTimersByTime(299);
  expect(onSearch).not.toHaveBeenCalled();
  fireEvent.change(box, { target: { value: "ab" } });
  vi.advanceTimersByTime(299);
  expect(onSearch).not.toHaveBeenCalled();
  fireEvent.change(box, { target: { value: "a" } });
  vi.advanceTimersByTime(300);
  expect(onSearch).toHaveBeenCalledTimes(1);
  expect(onSearch).toHaveBeenLastCalledWith("a");
});
