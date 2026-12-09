import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import MediaTypeFilter from "./MediaTypeFilter";
import { MEDIA_TYPES } from "@tgarchive/shared";

test("renders a toggle for every MEDIA_TYPES value", () => {
  render(<MediaTypeFilter active={null} onFilter={vi.fn()} />);
  for (const type of MEDIA_TYPES) {
    expect(screen.getByRole("radio", { name: type })).toBeInTheDocument();
  }
});

test("clicking an inactive type emits it", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(<MediaTypeFilter active={null} onFilter={onFilter} />);
  await user.click(screen.getByRole("radio", { name: "video" }));
  expect(onFilter).toHaveBeenCalledWith("video");
});

test("clicking the active type clears the filter (null)", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(<MediaTypeFilter active="video" onFilter={onFilter} />);
  await user.click(screen.getByRole("radio", { name: "video" }));
  expect(onFilter).toHaveBeenCalledWith(null);
});
