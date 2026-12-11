import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import MediaTypeFilter from "./MediaTypeFilter";
import { MEDIA_TYPES } from "@tgarchive/shared";

const LABELS: Record<string, string> = {
  photo: "Photo",
  document: "Document",
  video: "Video",
  audio: "Audio",
  voice: "Voice",
  video_note: "Video Note",
  animation: "Animation",
  sticker: "Sticker",
  link: "Link",
};

test("renders All first, then a button for every MEDIA_TYPES value", () => {
  render(<MediaTypeFilter active={null} onFilter={vi.fn()} />);
  const buttons = screen.getAllByRole("button");
  expect(buttons[0]).toHaveAccessibleName("All");
  expect(buttons[0].closest('[data-slot="button-group"]')).not.toBeNull();
  for (const type of MEDIA_TYPES) {
    expect(screen.getByRole("button", { name: LABELS[type] })).toBeInTheDocument();
  }
});

test("the active type is pressed; All is not", () => {
  render(<MediaTypeFilter active="video" onFilter={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Video" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "false");
});

test("media type items render a colored dot from the color map", () => {
  render(<MediaTypeFilter active={null} onFilter={vi.fn()} />);
  const photo = screen.getByRole("button", { name: "Photo" });
  expect(photo.querySelector("span.bg-dot-photo")).toBeInTheDocument();
  expect(photo.querySelector("span.rounded-full")).toBeInTheDocument();
});

test("clicking an inactive type emits it", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(<MediaTypeFilter active={null} onFilter={onFilter} />);
  await user.click(screen.getByRole("button", { name: "Video" }));
  expect(onFilter).toHaveBeenCalledWith("video");
});

test("clicking the active type clears the filter (null)", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(<MediaTypeFilter active="video" onFilter={onFilter} />);
  await user.click(screen.getByRole("button", { name: "Video" }));
  expect(onFilter).toHaveBeenCalledWith(null);
});

test("clicking All emits null", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(<MediaTypeFilter active="video" onFilter={onFilter} />);
  await user.click(screen.getByRole("button", { name: "All" }));
  expect(onFilter).toHaveBeenCalledWith(null);
});

test("visibleTypes renders only All plus the visible type chips", () => {
  render(
    <MediaTypeFilter active={null} onFilter={vi.fn()} visibleTypes={["photo", "link"]} />,
  );
  expect(screen.getByRole("button", { name: "Photo" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Link" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Sticker" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Video" })).not.toBeInTheDocument();
});
