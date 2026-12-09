import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import SortMenu from "./SortMenu";

test("trigger shows the current mode label", () => {
  render(<SortMenu mode="name" onChange={vi.fn()} />);
  expect(screen.getByTitle("Sort: Name")).toBeInTheDocument();
});

test("menu offers four radio items; picking one calls onChange", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<SortMenu mode="default" onChange={onChange} />);
  await user.click(screen.getByTitle("Sort: Sort"));
  for (const label of ["Default", "Name", "Size", "Date"]) {
    expect(screen.getByRole("menuitemradio", { name: label })).toBeInTheDocument();
  }
  await user.click(screen.getByRole("menuitemradio", { name: "Name" }));
  expect(onChange).toHaveBeenCalledWith("name");
});
