import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { formatDate } from "../lib/format";
import FileTable from "./FileTable";
import { makeRow } from "../testing/makeRow";

// Controlled-layout props every render needs.
const layout = { widths: {}, sort: null, onSort: vi.fn(), onResize: vi.fn() };


test("renders the six columns", () => {
  render(<FileTable {...layout} rows={[makeRow()]} onDownload={vi.fn()} selectedRowId={null} onSelect={vi.fn()} />);
  for (const label of ["Type", "File name", "Size", "Created at", "Username", "Actions"]) {
    expect(screen.getByText(label)).toBeInTheDocument();
  }
});

test("row shows type dot, name, size, date", () => {
  render(<FileTable {...layout} rows={[makeRow()]} onDownload={vi.fn()} selectedRowId={null} onSelect={vi.fn()} />);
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
  render(<FileTable {...layout} rows={[r]} onDownload={onDownload} selectedRowId={null} onSelect={vi.fn()} />);
  await user.click(screen.getByTitle("Download"));
  expect(onDownload).toHaveBeenCalledTimes(1);
  expect(onDownload).toHaveBeenCalledWith([r.row]);
});

test("unavailable row disables download and does not call onDownload", async () => {
  const user = userEvent.setup();
  const onDownload = vi.fn();
  render(
    <FileTable {...layout}
      rows={[makeRow({ file_name: "gone.mp4" }, { unavailable: true })]}
      onDownload={onDownload}
      selectedRowId={null}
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
    <FileTable {...layout} rows={[makeRow({ file_name: null, file_unique_id: "uid42" })]} onDownload={vi.fn()} selectedRowId={null} onSelect={vi.fn()} />,
  );
  expect(screen.getByText("uid42")).toBeInTheDocument();
});

test("long names render in a truncating cell", () => {
  render(
    <FileTable {...layout}
      rows={[makeRow({ file_name: "long".repeat(120) + ".jpg" })]}
      onDownload={vi.fn()}
      selectedRowId={null}
      onSelect={vi.fn()}
    />,
  );
  expect(screen.getByText("long".repeat(120) + ".jpg").className).toContain("truncate");
});

test("last row keeps its bottom hairline (registry TableBody must not strip it)", () => {
  render(<FileTable {...layout} rows={[makeRow()]} onDownload={vi.fn()} selectedRowId={null} onSelect={vi.fn()} />);
  const tbody = document.querySelector("tbody")!;
  expect(tbody.className).toContain("[&_tr:last-child]:border-b");
});

test("clicking a row selects it (onSelect with the row)", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  render(
    <FileTable {...layout} rows={[makeRow()]} onDownload={vi.fn()} selectedRowId={null} onSelect={onSelect} />,
  );
  await user.click(screen.getByText("holiday.jpg"));
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect.mock.calls[0][0].row.file_unique_id).toBe("uniq1");
});

test("the selected row renders the accent highlight", () => {
  render(
    <FileTable {...layout}
      rows={[makeRow()]}
      onDownload={vi.fn()}
      selectedRowId="uniq1"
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
    <FileTable {...layout} rows={[makeRow()]} onDownload={onDownload} selectedRowId={null} onSelect={onSelect} />,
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
    <FileTable {...layout}
      rows={[
        makeRow({
          media_type: "link",
          file_unique_id: "lnk-web",
          file_name: "https://example.com/docs",
        }),
      ]}
      onDownload={onDownload}
      onOpenLink={onOpenLink}
      selectedRowId={null}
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
    <FileTable {...layout}
      rows={[yt]}
      onDownload={onDownload}
      onOpenLink={onOpenLink}
      selectedRowId={null}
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
    <FileTable {...layout}
      rows={[makeRow({ media_type: "link", file_name: "https://example.com", file_size: null })]}
      onDownload={vi.fn()}
      selectedRowId={null}
      onSelect={vi.fn()}
    />,
  );
  const row = screen.getByText("https://example.com").closest("tr")!;
  expect(row).toHaveTextContent("-");
  expect(row).not.toHaveTextContent("0 B");
});

const base = { selectedRowId: null, onSelect: vi.fn(), onDownload: vi.fn() };

test("headers are left-aligned and uppercase", () => {
  render(<FileTable rows={[makeRow()]} {...layout} {...base} />);
  const th = screen.getByText("File name").closest("th")!;
  expect(th.className).toContain("text-left");
  expect(th.className).toContain("uppercase");
});

test("username column shows sender_name", () => {
  render(<FileTable rows={[makeRow({ sender_name: "Ann" })]} {...layout} {...base} />);
  expect(screen.getByText("Ann")).toBeInTheDocument();
});

test("clicking a sortable header calls onSort; Actions is not sortable", async () => {
  const user = userEvent.setup();
  const onSort = vi.fn();
  render(<FileTable rows={[makeRow()]} {...layout} {...base} onSort={onSort} />);
  await user.click(screen.getByRole("button", { name: /^size/i }));
  expect(onSort).toHaveBeenCalledWith("size");
  expect(screen.queryByRole("button", { name: /^actions/i })).not.toBeInTheDocument();
});

test("active sort is shown via aria-sort", () => {
  render(
    <FileTable rows={[makeRow()]} {...layout} {...base} sort={{ key: "size", dir: "desc" }} />,
  );
  expect(screen.getByText("Size").closest("th")).toHaveAttribute("aria-sort", "descending");
});

test("dragging a resize handle reports the new clamped width", () => {
  const onResize = vi.fn();
  render(
    <FileTable rows={[makeRow()]} {...layout} {...base} widths={{ size: 80 }} onResize={onResize} />,
  );
  const handle = screen.getByRole("separator", { name: "Resize Size" });
  fireEvent.mouseDown(handle, { clientX: 100 });
  fireEvent.mouseMove(window, { clientX: 140 });
  fireEvent.mouseUp(window);
  expect(onResize).toHaveBeenLastCalledWith("size", 120);
  expect(screen.queryByRole("separator", { name: "Resize Actions" })).not.toBeInTheDocument();
});

test("type dot is centered", () => {
  render(<FileTable rows={[makeRow()]} {...layout} {...base} />);
  expect(
    screen.getByText("holiday.jpg").closest("tr")!.querySelector("td")!.className,
  ).toContain("text-center");
});

test("action slots: Open and Download each keep their own column", () => {
  const link = makeRow({ media_type: "link", file_name: "https://example.com", file_unique_id: "l1" });
  const file = makeRow({ file_unique_id: "f1" });
  render(<FileTable rows={[link, file]} {...layout} {...base} onOpenLink={vi.fn()} />);
  const [linkTr, fileTr] = screen.getAllByRole("row").slice(1);
  const slots = (tr: HTMLElement) =>
    [...tr.querySelectorAll("[data-slot-name]")].map(
      (s) => s.getAttribute("data-slot-name") + ":" + (s.children.length > 0),
    );
  expect(slots(linkTr)).toEqual(["open:true", "download:false"]); // non-YouTube link: no download
  expect(slots(fileTr)).toEqual(["open:false", "download:true"]);
});

test("the selected row is marked data-selected-row (scroll-into-view hook)", () => {
  const rows = [
    makeRow(),
    makeRow({ id: "row-second", file_name: "second.jpg", file_unique_id: "uniq-2" }),
  ];
  render(
    <FileTable
      {...layout}
      rows={rows}
      onDownload={vi.fn()}
      selectedRowId="row-second"
      onSelect={vi.fn()}
    />,
  );
  expect(screen.getByText("second.jpg").closest("tr")).toHaveAttribute(
    "data-selected-row",
    "true",
  );
  expect(screen.getByText("holiday.jpg").closest("tr")).not.toHaveAttribute(
    "data-selected-row",
  );
});

test("only the clicked duplicate-link row highlights (selection is per record)", () => {
  const rows = [
    makeRow({ file_unique_id: "same-url-hash" }),
    makeRow({ id: "row-second", file_unique_id: "same-url-hash" }),
  ];
  render(
    <FileTable
      {...layout}
      rows={rows}
      onDownload={vi.fn()}
      selectedRowId="row-second"
      onSelect={vi.fn()}
    />,
  );
  const [first, second] = screen.getAllByText("holiday.jpg").map((el) => el.closest("tr")!);
  expect(second).toHaveClass("bg-accent");
  expect(second).toHaveAttribute("data-selected-row", "true");
  expect(first).not.toHaveClass("bg-accent");
  expect(first).not.toHaveAttribute("data-selected-row");
});
