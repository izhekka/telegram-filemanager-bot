import { render, screen } from "@testing-library/react";
import { vi } from "vitest";
import type { CatalogRow } from "../catalog";
import PreviewPanel from "./PreviewPanel";

const getThumbnail = vi.fn();
vi.mock("../lib/tauri", () => ({
  getThumbnail: (...args: unknown[]) => getThumbnail(...args),
}));

function makeRow(
  overrides: Partial<CatalogRow["row"]> = {},
  flags: { unavailable?: boolean } = {},
): CatalogRow {
  return {
    row: {
      id: "00000000-0000-0000-0000-000000000001",
      chat_id: 1,
      message_id: 1,
      message_thread_id: null,
      media_type: "photo",
      file_unique_id: "uniq1",
      file_name: "holiday.jpg",
      mime_type: "image/jpeg",
      file_size: 2 * 1024 * 1024,
      media_group_id: null,
      sender_user_id: null,
      sender_name: "Ann",
      caption: null,
      message_date: "2026-01-02T03:04:05Z",
      created_at: "2026-01-02T03:04:09Z",
      updated_at: "2026-01-02T03:04:09Z",
      ...overrides,
    },
    downloaded: false,
    unavailable: false,
    ...flags,
  };
}

test("nothing selected renders the hint", () => {
  render(<PreviewPanel serverId="srv" selected={null} />);
  expect(screen.getByText("Select a file to preview")).toBeInTheDocument();
  expect(getThumbnail).not.toHaveBeenCalled();
});

test("audio rows show the type icon without any fetch", () => {
  render(
    <PreviewPanel
      serverId="srv"
      selected={makeRow({ media_type: "audio", file_name: "interview.mp3" })}
    />,
  );
  expect(getThumbnail).not.toHaveBeenCalled();
  expect(screen.getByText("interview.mp3")).toBeInTheDocument();
});

test("unavailable rows show the type icon without any fetch", () => {
  render(
    <PreviewPanel
      serverId="srv"
      selected={makeRow({ media_type: "video" }, { unavailable: true })}
    />,
  );
  expect(getThumbnail).not.toHaveBeenCalled();
});

test("a resolved thumb renders as the image with the name below", async () => {
  getThumbnail.mockResolvedValue("data:image/jpeg;base64,abc");
  render(
    <PreviewPanel serverId="srv" selected={makeRow({ file_name: "holiday.jpg" })} />,
  );
  const img = await screen.findByRole("img");
  expect(img).toHaveAttribute("src", "data:image/jpeg;base64,abc");
  // Fills its island (spec request 5): scales UP with the box — the img
  // element fills it (w/h full), bitmap letterboxed by object-contain.
  const classes = img.className.split(/\s+/);
  expect(classes).toContain("object-contain");
  expect(classes).toContain("w-full");
  expect(classes).toContain("h-full");
  expect(classes).not.toContain("max-h-72");
  expect(screen.getByText("holiday.jpg")).toBeInTheDocument();
  expect(getThumbnail).toHaveBeenCalledWith("srv", expect.objectContaining({ file_unique_id: "uniq1" }), undefined);
});

test("a null answer (no thumb) renders the type icon + name", async () => {
  getThumbnail.mockResolvedValue(null);
  render(
    <PreviewPanel serverId="srv" selected={makeRow({ media_type: "document" })} />,
  );
  await screen.findByText("holiday.jpg");
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});

test("icon view matches the thumb layout: icon centered, name at the bottom", async () => {
  getThumbnail.mockResolvedValue(null);
  render(
    <PreviewPanel
      serverId="srv"
      selected={makeRow({
        media_type: "link",
        file_name: "https://t.me/calendarObot?startapp=group",
      })}
    />,
  );
  await screen.findByText(/t\.me\/calendarObot/);
  const icon = document.querySelector("svg.size-12")!;
  // The icon sits in the flex-1 centered wrapper (same box the image uses).
  const wrapper = icon.parentElement!;
  expect(wrapper.className.split(/\s+/)).toContain("flex-1");
  // The name is the next sibling: pinned below the centered area, at the
  // island's bottom like a thumb's filename.
  expect(screen.getByText(/t\.me\/calendarObot/).previousElementSibling).toBe(
    wrapper,
  );
});

test("a rejected fetch renders the error line", async () => {
  getThumbnail.mockRejectedValue(new Error("flood wait 30s"));
  render(<PreviewPanel serverId="srv" selected={makeRow()} />);
  await screen.findByText(/flood wait 30s/);
});

test("a rapid reselect renders only the latest row's result", async () => {
  let release1!: (v: string | null) => void;
  getThumbnail.mockImplementationOnce(
    () => new Promise<string | null>((res) => (release1 = res)),
  );
  getThumbnail.mockResolvedValueOnce("data:image/jpeg;base64,second");
  const { rerender } = render(
    <PreviewPanel
      serverId="srv"
      selected={makeRow({ file_unique_id: "u1", file_name: "first.jpg" })}
    />,
  );
  rerender(
    <PreviewPanel
      serverId="srv"
      selected={makeRow({ file_unique_id: "u2", file_name: "second.jpg" })}
    />,
  );
  release1("data:image/jpeg;base64,first-too-late");
  const img = await screen.findByRole("img");
  expect(img).toHaveAttribute("src", "data:image/jpeg;base64,second");
});

test("link rows fetch with their url; media rows never pass one", async () => {
  getThumbnail.mockResolvedValue(null);
  const { rerender } = render(
    <PreviewPanel
      serverId="srv"
      selected={makeRow({
        media_type: "link",
        file_unique_id: "lnk-abc",
        file_name: "https://youtu.be/dQw4w9WgXcQ",
      })}
    />,
  );
  await screen.findByText("https://youtu.be/dQw4w9WgXcQ");
  expect(getThumbnail).toHaveBeenCalledWith(
    "srv",
    expect.objectContaining({ file_unique_id: "lnk-abc" }),
    "https://youtu.be/dQw4w9WgXcQ",
  );
  rerender(
    <PreviewPanel
      serverId="srv"
      selected={makeRow({ media_type: "video", file_unique_id: "u9" })}
    />,
  );
  await screen.findByText("holiday.jpg");
  expect(getThumbnail).toHaveBeenLastCalledWith(
    "srv",
    expect.objectContaining({ file_unique_id: "u9" }),
    undefined,
  );
});
