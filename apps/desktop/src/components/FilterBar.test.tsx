import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { MEDIA_TYPES } from "@tgarchive/shared";
import FilterBar from "./FilterBar";

afterEach(() => vi.useRealTimers());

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

test("renders both pane toggles and the type toggles", async () => {
  const onFilter = vi.fn();
  const onToggleSidebar = vi.fn();
  const onToggleDownloads = vi.fn();
  render(
    <FilterBar
      active={null}
      onFilter={onFilter}
      onToggleSidebar={onToggleSidebar}
      onToggleDownloads={onToggleDownloads}
    />,
  );

  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "All" })).toBeInTheDocument();
  for (const type of MEDIA_TYPES) {
    expect(screen.getByRole("button", { name: LABELS[type] })).toBeInTheDocument();
  }

  fireEvent.click(screen.getByRole("button", { name: "Video" }));
  expect(onFilter).toHaveBeenCalledWith("video");
  fireEvent.click(screen.getByTitle("Toggle sidebar"));
  expect(onToggleSidebar).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByTitle("Toggle downloads"));
  expect(onToggleDownloads).toHaveBeenCalledOnce();
});
