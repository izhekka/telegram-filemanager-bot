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
}));
const emit = (event: string, payload: unknown) =>
  act(() => handlers.get(event)?.({ payload } as unknown as Event<unknown>));
const flushSubs = () => act(async () => undefined);
beforeEach(async () => {
  vi.clearAllMocks();
  handlers.clear();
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

test("failed event shows the error and only cancel", async () => {
  const user = userEvent.setup();
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  emit("download://failed", { id: "a1", error: "disk full" });
  expect(screen.getByText("disk full")).toBeInTheDocument();
  expect(screen.queryByTitle("Pause")).not.toBeInTheDocument();
  expect(screen.getByTitle("Cancel")).toBeInTheDocument();
  await user.click(screen.getByTitle("Cancel"));
  expect(tauri.cancelDownload).toHaveBeenCalledWith("a1");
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
