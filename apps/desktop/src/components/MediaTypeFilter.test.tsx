import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import MediaTypeFilter from "./MediaTypeFilter";
import { MEDIA_TYPES } from "@tgarchive/shared";

test("renders All first, then a label for every MEDIA_TYPES value", () => {
  render(<MediaTypeFilter active={null} onFilter={vi.fn()} />);
  const items = screen.getAllByRole("radio");
  expect(items[0]).toHaveAccessibleName("All");
  // Raw keys are labels now; values stay keys (e.g. video_note).
  const LABELS: Record<string, string> = {
    photo: "Photo",
    document: "Document",
    video: "Video",
    audio: "Audio",
    voice: "Voice",
    video_note: "Video Note",
    animation: "Animation",
    sticker: "Sticker",
  };
  for (const type of MEDIA_TYPES) {
    expect(screen.getByRole("radio", { name: LABELS[type] })).toBeInTheDocument();
  }
});

test("clicking All emits null", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(<MediaTypeFilter active="video" onFilter={onFilter} />);
  await user.click(screen.getByRole("radio", { name: "All" }));
  expect(onFilter).toHaveBeenCalledWith(null);
});

test("media type items render a colored dot from the color map", () => {
  render(<MediaTypeFilter active={null} onFilter={vi.fn()} />);
  const photo = screen.getByRole("radio", { name: "Photo" });
  expect(photo.querySelector("span.bg-emerald-400")).toBeInTheDocument();
  expect(photo.querySelector("span.rounded-full")).toBeInTheDocument();
});

test("clicking an inactive type emits it", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(<MediaTypeFilter active={null} onFilter={onFilter} />);
  await user.click(screen.getByRole("radio", { name: "Video" }));
  expect(onFilter).toHaveBeenCalledWith("video");
});

test("clicking the active type clears the filter (null)", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(<MediaTypeFilter active="video" onFilter={onFilter} />);
  await user.click(screen.getByRole("radio", { name: "Video" }));
  expect(onFilter).toHaveBeenCalledWith(null);
});
