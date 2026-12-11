import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import type { CatalogRow } from "../catalog";
import { formatDate } from "../lib/format";
import FileTable from "./FileTable";

function makeRow(
  overrides: Partial<CatalogRow["row"]> = {},
  flags: { unavailable?: boolean; downloaded?: boolean } = {},
): CatalogRow {
  return {
    row: {
      id: "00000000-0000-0000-0000-000000000001",
      chat_id: 1,
      message_id: 1,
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

test("renders the five columns", () => {
  render(<FileTable rows={[makeRow()]} onDownload={vi.fn()} selectedUniqueId={null} onSelect={vi.fn()} />);
  for (const label of ["Type", "File name", "Size", "Created at", "Actions"]) {
    expect(screen.getByText(label)).toBeInTheDocument();
  }
});

test("row shows type dot, name, size, date", () => {
  render(<FileTable rows={[makeRow()]} onDownload={vi.fn()} selectedUniqueId={null} onSelect={vi.fn()} />);
  const nameCell = screen.getByText("holiday.jpg");
  const row = nameCell.closest("tr")!;
  const dot = row.querySelector<HTMLElement>("span.bg-dot-photo");
  expect(dot).toBeInTheDocument();
  // The dot must actually take space: inline-block, 8px square.
  expect(dot!.className).toContain("inline-block");
  expect(dot!.className).toContain("size-2");
  expect(screen.getByText("2.0 MiB")).toBeInTheDocument();
  expect(
    screen.getByText(formatDate("2026-01-02T03:04:05Z")),
  ).toBeInTheDocument();
});

test("download button calls onDownload with the row once", async () => {
  const user = userEvent.setup();
  const onDownload = vi.fn();
  const r = makeRow();
  render(<FileTable rows={[r]} onDownload={onDownload} selectedUniqueId={null} onSelect={vi.fn()} />);
  await user.click(screen.getByTitle("Download"));
  expect(onDownload).toHaveBeenCalledTimes(1);
  expect(onDownload).toHaveBeenCalledWith([r.row]);
});

test("unavailable row disables download and does not call onDownload", async () => {
  const user = userEvent.setup();
  const onDownload = vi.fn();
  render(
    <FileTable
      rows={[makeRow({ file_name: "gone.mp4" }, { unavailable: true })]}
      onDownload={onDownload}
      selectedUniqueId={null}
      onSelect={vi.fn()}
    />,
  );
  const btn = screen.getByTitle("Download");
  // Disabled by the component (unavailable flag), not by the test.
  expect(btn).toBeDisabled();
  await user.click(btn);
  expect(onDownload).not.toHaveBeenCalled();
});

test("file_name null falls back to file_unique_id", () => {
  render(
    <FileTable rows={[makeRow({ file_name: null, file_unique_id: "uid42" })]} onDownload={vi.fn()} selectedUniqueId={null} onSelect={vi.fn()} />,
  );
  expect(screen.getByText("uid42")).toBeInTheDocument();
});

test("long names render in a truncating cell", () => {
  render(
    <FileTable
      rows={[makeRow({ file_name: "long".repeat(120) + ".jpg" })]}
      onDownload={vi.fn()}
      selectedUniqueId={null}
      onSelect={vi.fn()}
    />,
  );
  expect(screen.getByText("long".repeat(120) + ".jpg").className).toContain("truncate");
});

test("last row keeps its bottom hairline (registry TableBody must not strip it)", () => {
  render(<FileTable rows={[makeRow()]} onDownload={vi.fn()} selectedUniqueId={null} onSelect={vi.fn()} />);
  const tbody = document.querySelector("tbody")!;
  expect(tbody.className).toContain("[&_tr:last-child]:border-b");
});

test("clicking a row selects it (onSelect with the row)", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  render(
    <FileTable rows={[makeRow()]} onDownload={vi.fn()} selectedUniqueId={null} onSelect={onSelect} />,
  );
  await user.click(screen.getByText("holiday.jpg"));
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect.mock.calls[0][0].row.file_unique_id).toBe("uniq1");
});

test("the selected row renders the accent highlight", () => {
  render(
    <FileTable
      rows={[makeRow()]}
      onDownload={vi.fn()}
      selectedUniqueId="uniq1"
      onSelect={vi.fn()}
    />,
  );
  const row = screen.getByText("holiday.jpg").closest("tr")!;
  expect(row.className).toContain("bg-accent");
});

test("download-button click does not change selection", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const onDownload = vi.fn();
  render(
    <FileTable rows={[makeRow()]} onDownload={onDownload} selectedUniqueId={null} onSelect={onSelect} />,
  );
  await user.click(screen.getByTitle("Download"));
  expect(onDownload).toHaveBeenCalledTimes(1);
  expect(onSelect).not.toHaveBeenCalled();
});

test("link rows: Open always; non-YouTube link has no Download", async () => {
  const user = userEvent.setup();
  const onOpenLink = vi.fn();
  const onDownload = vi.fn();
  render(
    <FileTable
      rows={[
        makeRow({
          media_type: "link",
          file_unique_id: "lnk-web",
          file_name: "https://example.com/docs",
        }),
      ]}
      onDownload={onDownload}
      onOpenLink={onOpenLink}
      selectedUniqueId={null}
      onSelect={vi.fn()}
    />,
  );
  await user.click(screen.getByTitle("Open"));
  expect(onOpenLink).toHaveBeenCalledTimes(1);
  expect(onOpenLink.mock.calls[0][0].file_unique_id).toBe("lnk-web");
  expect(screen.queryByTitle("Download")).not.toBeInTheDocument();
  expect(onDownload).not.toHaveBeenCalled();
});

test("YouTube link row shows both Open and Download", async () => {
  const user = userEvent.setup();
  const onOpenLink = vi.fn();
  const onDownload = vi.fn();
  const yt = makeRow({
    media_type: "link",
    file_unique_id: "lnk-yt",
    file_name: "https://youtu.be/dQw4w9WgXcQ",
  });
  render(
    <FileTable
      rows={[yt]}
      onDownload={onDownload}
      onOpenLink={onOpenLink}
      selectedUniqueId={null}
      onSelect={vi.fn()}
    />,
  );
  expect(screen.getByTitle("Open")).toBeInTheDocument();
  await user.click(screen.getByTitle("Download"));
  expect(onDownload).toHaveBeenCalledWith([yt.row]);
  await user.click(screen.getByTitle("Open"));
  expect(onOpenLink.mock.calls[0][0].file_unique_id).toBe("lnk-yt");
});

test("link rows show a hyphen as size", () => {
  render(
    <FileTable
      rows={[makeRow({ media_type: "link", file_name: "https://example.com", file_size: null })]}
      onDownload={vi.fn()}
      selectedUniqueId={null}
      onSelect={vi.fn()}
    />,
  );
  const row = screen.getByText("https://example.com").closest("tr")!;
  expect(row).toHaveTextContent("-");
  expect(row).not.toHaveTextContent("0 B");
});
