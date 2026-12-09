import { fireEvent, render, screen } from "@testing-library/react";
import { vi } from "vitest";
import SortMenu from "./SortMenu";

test("trigger shows the current mode label", () => {
  render(<SortMenu mode="name" onChange={vi.fn()} />);
  expect(screen.getByTitle("Sort: Name")).toBeInTheDocument();
});

test("menu offers four radio items; picking one calls onChange and closes", () => {
  const onChange = vi.fn();
  render(<SortMenu mode="default" onChange={onChange} />);
  // fireEvent (not userEvent): Base UI's open/outside-click handling treats
  // userEvent's full synthetic pointer sequence as an outside click.
  fireEvent.click(screen.getByTitle("Sort: Sort"));
  for (const label of ["Default", "Name", "Size", "Date"]) {
    expect(screen.getByRole("menuitemradio", { name: label })).toBeInTheDocument();
  }
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Name" }));
  expect(onChange).toHaveBeenCalledWith("name");
  expect(screen.getByTitle("Sort: Sort").getAttribute("aria-expanded")).toBe("false");
});
