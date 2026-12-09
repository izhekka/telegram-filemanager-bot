import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import CatalogList from "./CatalogList";
import { groupAlbums, type CatalogRow } from "../catalog";

const mkRow = (over: Partial<CatalogRow["row"]>, flags: Partial<Pick<CatalogRow, "downloaded" | "unavailable">> = {}): CatalogRow => {
  const row: CatalogRow["row"] = {
    id: "id-1",
    chat_id: 1,
    message_id: 1,
    media_type: "document",
    file_unique_id: "fu-1",
    file_name: null,
    mime_type: null,
    file_size: 1024,
    media_group_id: null,
    sender_user_id: null,
    sender_name: "dana",
    caption: null,
    message_date: "2026-01-02T03:04:05Z",
    created_at: "2026-01-02T03:04:05Z",
    updated_at: "2026-01-02T03:04:05Z",
    ...over,
  };
  return { row, downloaded: false, unavailable: false, ...flags };
};

test("renders name, size, sender, date for a standalone row", () => {
  const rows = [mkRow({ file_name: "notes.pdf", file_size: 2048 })];
  render(<CatalogList groups={groupAlbums(rows)} onDownload={vi.fn()} chosenDir={null} />);
  expect(screen.getByText("notes.pdf")).toBeInTheDocument();
  expect(screen.getByText(/2\.0 KiB · dana ·.*2026/u)).toBeInTheDocument();
});

test("download button is disabled for unavailable rows", () => {
  const rows = [mkRow({ file_unique_id: "fu-2" }, { unavailable: true })];
  render(<CatalogList groups={groupAlbums(rows)} onDownload={vi.fn()} chosenDir={null} />);
  const btn = screen.getByRole("button", { name: "Download" });
  expect(btn).toBeDisabled();
});

test("clicking Download calls onDownload with the single raw row", async () => {
  const user = userEvent.setup();
  const onDownload = vi.fn();
  const rows = [mkRow({ file_name: "notes.pdf" })];
  render(<CatalogList groups={groupAlbums(rows)} onDownload={onDownload} chosenDir={null} />);
  await user.click(screen.getByRole("button", { name: "Download" }));
  expect(onDownload).toHaveBeenCalledTimes(1);
  expect(onDownload).toHaveBeenCalledWith([
    expect.objectContaining({ file_unique_id: "fu-1" }),
  ]);
});

test("anonymous sender falls back to 'Anonymous'", () => {
  const rows = [mkRow({ sender_name: null })];
  render(<CatalogList groups={groupAlbums(rows)} onDownload={vi.fn()} chosenDir={null} />);
  expect(screen.getByText(/Anonymous/)).toBeInTheDocument();
});

test("downloaded row shows a ✓ badge", () => {
  const rows = [mkRow({ file_name: "notes.pdf" }, { downloaded: true })];
  render(<CatalogList groups={groupAlbums(rows)} onDownload={vi.fn()} chosenDir={null} />);
  expect(screen.getByText("✓")).toBeInTheDocument();
});

test("album renders caption and Download all N with all rows", async () => {
  const user = userEvent.setup();
  const onDownload = vi.fn();
  const rows = [
    mkRow({ id: "id-a", file_unique_id: "fu-a", media_group_id: "g1", caption: "Trip photos" }),
    mkRow({ id: "id-b", file_unique_id: "fu-b", media_group_id: "g1" }),
  ];
  render(<CatalogList groups={groupAlbums(rows)} onDownload={onDownload} chosenDir={null} />);
  expect(screen.getByText("Trip photos")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Download all 2" }));
  expect(onDownload).toHaveBeenCalledTimes(1);
  expect(onDownload.mock.calls[0][0]).toHaveLength(2);
  expect(onDownload.mock.calls[0][0]).toEqual([
    expect.objectContaining({ file_unique_id: "fu-a" }),
    expect.objectContaining({ file_unique_id: "fu-b" }),
  ]);
});

test("untitled album falls back to 'Album of N'", () => {
  const rows = [
    mkRow({ id: "id-a", file_unique_id: "fu-a", media_group_id: "g1" }),
    mkRow({ id: "id-b", file_unique_id: "fu-b", media_group_id: "g1" }),
  ];
  render(<CatalogList groups={groupAlbums(rows)} onDownload={vi.fn()} chosenDir={null} />);
  expect(screen.getByText("Album of 2")).toBeInTheDocument();
});
