import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import DownloadsPanel from "./DownloadsPanel";
import { listen, type Event } from "@tauri-apps/api/event";
import * as tauri from "../lib/tauri";

type Handler = (e: Event<unknown>) => void;
const handlers = new Map<string, Handler>();
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../lib/tauri", () => ({
  pauseDownload: vi.fn(),
  resumeDownload: vi.fn(),
  cancelDownload: vi.fn(),
  revealInFolder: vi.fn(),
  openFile: vi.fn(),
  fileExists: vi.fn(async () => true),
  listDownloadHistory: vi.fn(async () => []),
  removeDownloadHistory: vi.fn(async () => undefined),
}));
const emit = (event: string, payload: unknown) =>
  act(() => handlers.get(event)?.({ payload } as unknown as Event<unknown>));
const flushSubs = () => act(async () => undefined);
beforeEach(async () => {
  vi.clearAllMocks();
  handlers.clear();
  // mockResolvedValue overrides survive clearAllMocks — reset explicitly.
  vi.mocked(tauri.listDownloadHistory).mockResolvedValue([]);
  vi.mocked(tauri.fileExists).mockImplementation(async () => true);
  vi.mocked(listen).mockImplementation(async (event, handler) => {
    handlers.set(event, handler);
    return () => undefined;
  });
});
const renderPanel = () =>
  render(<DownloadsPanel namesByUniqueId={new Map([["fu-1", "invoice.pdf"]])} />);

test("empty state renders nothing", () => {
  renderPanel();
  expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  expect(screen.queryByText(/no downloads/i)).not.toBeInTheDocument();
});

test("progress event upserts item with resolved name and bytes", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  expect(screen.getByText("invoice.pdf")).toBeInTheDocument();
  expect(screen.getByText(/512 B \/ 2\.0 KiB/u)).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toBeInTheDocument();
});

test("done event: name with reveal/open buttons, no bar", async () => {
  const user = userEvent.setup();
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  emit("download://done", { id: "a1", path: "/x/invoice.pdf" });
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  await user.click(screen.getByTitle("Show in folder"));
  await user.click(screen.getByTitle("Open"));
  expect(tauri.revealInFolder).toHaveBeenCalledWith("/x/invoice.pdf");
  expect(tauri.openFile).toHaveBeenCalledWith("/x/invoice.pdf");
});

test("done: cancel is gone, remove clears the row", async () => {
  const user = userEvent.setup();
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  emit("download://done", { id: "a1", path: "/x/invoice.pdf" });
  expect(screen.queryByTitle("Cancel")).not.toBeInTheDocument();
  expect(screen.getByTitle("Remove from list")).toBeInTheDocument();
  await user.click(screen.getByTitle("Remove from list"));
  expect(screen.queryByText("invoice.pdf")).not.toBeInTheDocument();
  expect(tauri.cancelDownload).not.toHaveBeenCalled();
});

test("failed event shows the error and a remove button, no cancel", async () => {
  const user = userEvent.setup();
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  emit("download://failed", { id: "a1", error: "disk full" });
  expect(screen.getByText("disk full")).toBeInTheDocument();
  expect(screen.queryByTitle("Pause")).not.toBeInTheDocument();
  expect(screen.queryByTitle("Cancel")).not.toBeInTheDocument();
  await user.click(screen.getByTitle("Remove from list"));
  expect(tauri.cancelDownload).not.toHaveBeenCalled();
  expect(screen.queryByText("disk full")).not.toBeInTheDocument();
});

test("flood event shows the rate-limit banner", async () => {
  renderPanel();
  await flushSubs();
  emit("download://flood", { wait_seconds: 33 });
  expect(screen.getByText(/resuming in 33s/u)).toBeInTheDocument();
});

test("Pause/Cancel icons call the per-item commands; Resume appears after pause", async () => {
  const user = userEvent.setup();
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  expect(screen.getByTitle("Pause")).toBeInTheDocument();
  expect(screen.queryByTitle("Resume")).not.toBeInTheDocument();
  await user.click(screen.getByTitle("Pause"));
  expect(tauri.pauseDownload).toHaveBeenCalledWith("a1");
  expect(screen.getByTitle("Resume")).toBeInTheDocument();
  await user.click(screen.getByTitle("Resume"));
  expect(tauri.resumeDownload).toHaveBeenCalledWith("a1");
  await user.click(screen.getByTitle("Cancel"));
  expect(tauri.cancelDownload).toHaveBeenCalledWith("a1");
});

test("active item with unknown total: striped bar + downloaded volume, pause/cancel present", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 2048, total: 0 });
  const bar = screen.getByRole("progressbar");
  expect(bar.querySelector("[data-slot=progress-indicator]")).toHaveAttribute(
    "data-indeterminate",
  );
  expect(screen.getByText("2.0 KiB")).toBeInTheDocument();
  expect(screen.getByTitle("Pause")).toBeInTheDocument();
  expect(screen.getByTitle("Cancel")).toBeInTheDocument();
});

test("progress bar scales bytes/total", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  const indicator = screen
    .getByRole("progressbar")
    .querySelector<HTMLElement>("[data-slot=progress-indicator]");
  // Base UI drives the fill natively via inline width (the old radix shape
  // used a translateX transform).
  expect(indicator!.style.width).toBe("25%");
});

test("done event with no prior progress still surfaces the file", async () => {
  const user = userEvent.setup();
  renderPanel();
  await flushSubs();
  emit("download://done", { id: "a1", path: "/x/invoice.pdf" });
  expect(screen.getByText("invoice.pdf")).toBeInTheDocument();
  await user.click(screen.getByTitle("Show in folder"));
  expect(tauri.revealInFolder).toHaveBeenCalledWith("/x/invoice.pdf");
});

test("failed event with no prior progress still shows the error", async () => {
  renderPanel();
  await flushSubs();
  emit("download://failed", { id: "a1", error: "not enough free space" });
  expect(screen.getByText("not enough free space")).toBeInTheDocument();
});

test("name falls back to file_unique_id when not in the catalog", async () => {
  render(<DownloadsPanel namesByUniqueId={null} />);
  await flushSubs();
  emit("download://progress", { id: "z9", file_unique_id: "z9", bytes: 1, total: 10 });
  expect(screen.getByText("z9")).toBeInTheDocument();
});

test("yt lane items hide pause/resume, keep cancel", async () => {
  render(<DownloadsPanel namesByUniqueId={new Map()} ytIds={new Set(["yt-1"])} />);
  await flushSubs();
  emit("download://progress", { id: "yt-1", file_unique_id: "u", bytes: 512, total: 2048 });
  expect(screen.queryByTitle("Pause")).not.toBeInTheDocument();
  expect(screen.getByTitle("Cancel")).toBeInTheDocument();
  // A regular (queue) item still shows Pause.
  emit("download://progress", { id: "mt-1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  expect(screen.getByTitle("Pause")).toBeInTheDocument();
});

test("size and speed/ETA share one line, separated by a middle dot", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  expect(screen.getByText(/512 B \/ 2\.0 KiB · .+\/s/)).toBeInTheDocument();
});

test("done: an item named by its unresolved id takes the saved file's name", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "yt-1", file_unique_id: "https://youtu.be/x", bytes: 1, total: 0 });
  emit("download://done", { id: "yt-1", path: "/dl/My Video.mp4" });
  expect(screen.getByText("My Video.mp4")).toBeInTheDocument();
  expect(screen.queryByText("https://youtu.be/x")).not.toBeInTheDocument();
});

test("a done item whose file vanished: strike-through, no folder/open, focus-triggered", async () => {
  const user = userEvent.setup();
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  emit("download://done", { id: "a1", path: "/x/invoice.pdf" });
  expect(screen.getByTitle("Show in folder")).toBeInTheDocument();
  vi.mocked(tauri.fileExists).mockResolvedValue(false);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  const name = screen.getByText("invoice.pdf");
  expect(name).toHaveClass("line-through");
  expect(name).toHaveClass("text-muted-foreground");
  expect(screen.queryByTitle("Show in folder")).not.toBeInTheDocument();
  expect(screen.queryByTitle("Open")).not.toBeInTheDocument();
  expect(screen.getByTitle("Remove from list")).toBeInTheDocument();
  await user.click(screen.getByTitle("Remove from list"));
  expect(screen.queryByText("invoice.pdf")).not.toBeInTheDocument();
});

test("a fileExists IPC rejection keeps the row normal (no false gray-out)", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  emit("download://done", { id: "a1", path: "/x/invoice.pdf" });
  // Restore the default first: the vanished-file test above leaks `false`.
  vi.mocked(tauri.fileExists).mockImplementation(async () => true);
  vi.mocked(tauri.fileExists).mockRejectedValueOnce(new Error("ipc down"));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(screen.getByText("invoice.pdf")).toBeInTheDocument();
  expect(screen.getByText("invoice.pdf")).not.toHaveClass("line-through");
  expect(screen.getByTitle("Show in folder")).toBeInTheDocument();
});

// ---------- persisted history (spec 2026-12-22-storage-unification) ----------

const histDone = {
  kind: "done" as const,
  file_unique_id: "fu-h1",
  name: "old.pdf",
  path: "/x/old.pdf",
  error: null,
  at: 100,
};
const histFailed = {
  kind: "failed" as const,
  file_unique_id: "fu-f1",
  name: "gone.mp4",
  path: null,
  error: "disk full",
  at: 90,
};

test("history loads on mount, live rows render above it", async () => {
  vi.mocked(tauri.listDownloadHistory).mockResolvedValue([histDone, histFailed]);
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 1, total: 10 });
  const live = screen.getByText("invoice.pdf");
  const hist = screen.getByText("old.pdf");
  expect(
    live.compareDocumentPosition(hist) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  // Done history row behaves like a done row.
  expect(screen.getByTitle("Show in folder")).toBeInTheDocument();
  expect(screen.getAllByTitle("Remove from list").length).toBe(2);
  // Failed history row shows the error; the only Cancel is the live row's.
  expect(screen.getByText("disk full")).toBeInTheDocument();
  expect(screen.getAllByTitle("Cancel").length).toBe(1);
});

test("trash on a history row persists the removal", async () => {
  const user = userEvent.setup();
  vi.mocked(tauri.listDownloadHistory).mockResolvedValue([histDone]);
  renderPanel();
  await flushSubs();
  await user.click(screen.getByTitle("Remove from list"));
  expect(tauri.removeDownloadHistory).toHaveBeenCalledWith("fu-h1");
  expect(screen.queryByText("old.pdf")).not.toBeInTheDocument();
});

test("live done event supersedes the matching history row", async () => {
  vi.mocked(tauri.listDownloadHistory).mockResolvedValue([
    { ...histDone, file_unique_id: "fu-1", name: null, path: "/x/invoice.pdf" },
  ]);
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 1, total: 10 });
  // History row (named from its saved file's basename) + the live row.
  expect(screen.getAllByText("invoice.pdf").length).toBe(2);
  emit("download://done", { id: "a1", file_unique_id: "fu-1", path: "/x/invoice.pdf" });
  expect(screen.getAllByText("invoice.pdf").length).toBe(1);
});

test("unavailable event fails the live row with a clear message", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 1, total: 10 });
  emit("download://unavailable", { id: "a1" });
  expect(screen.getByText("message unavailable")).toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(screen.getByTitle("Remove from list")).toBeInTheDocument();
});

test("trash on a live done row persists the removal (the row is db-backed)", async () => {
  const user = userEvent.setup();
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  emit("download://done", { id: "a1", file_unique_id: "fu-1", path: "/x/invoice.pdf" });
  await user.click(screen.getByTitle("Remove from list"));
  expect(tauri.removeDownloadHistory).toHaveBeenCalledWith("fu-1");
  expect(screen.queryByText("invoice.pdf")).not.toBeInTheDocument();
});

test("history rows without a stored name fall back to the saved file's basename", async () => {
  vi.mocked(tauri.listDownloadHistory).mockResolvedValue([
    { kind: "done", file_unique_id: "fu-null", name: null, path: "/x/photo_ABC.jpg", error: null, at: 80 },
    { kind: "done", file_unique_id: "fu-empty", name: "", path: "/x/15UnionFind.pdf", error: null, at: 79 },
    { kind: "done", file_unique_id: "fu-none", name: null, path: null, error: null, at: 78 },
  ]);
  renderPanel();
  await flushSubs();
  expect(screen.getByText("photo_ABC.jpg")).toBeInTheDocument();
  expect(screen.getByText("15UnionFind.pdf")).toBeInTheDocument();
  // No path at all: the uid is the last resort.
  expect(screen.getByText("fu-none")).toBeInTheDocument();
});

test("history rows are existence-checked right after load (deleted-while-closed)", async () => {
  vi.mocked(tauri.listDownloadHistory).mockResolvedValue([
    { kind: "done", file_unique_id: "fu-del", name: "deleted.pdf", path: "/x/deleted.pdf", error: null, at: 70 },
  ]);
  vi.mocked(tauri.fileExists).mockResolvedValue(false);
  renderPanel();
  await flushSubs();
  // No focus event, no interval tick: the row must already be gray.
  const name = screen.getByText("deleted.pdf");
  expect(name).toHaveClass("line-through");
  expect(name).toHaveClass("text-muted-foreground");
  expect(screen.queryByTitle("Show in folder")).not.toBeInTheDocument();
});
