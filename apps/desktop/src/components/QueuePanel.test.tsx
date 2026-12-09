import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import QueuePanel from "./QueuePanel";
import { listen, type Event } from "@tauri-apps/api/event";
import * as tauri from "../lib/tauri";

type Handler = (e: Event<unknown>) => void;
const handlers = new Map<string, Handler>();
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../lib/tauri", () => ({
  pauseDownloads: vi.fn(),
  resumeDownloads: vi.fn(),
  cancelDownload: vi.fn(),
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
  render(<QueuePanel namesByUniqueId={new Map([["fu-1", "invoice.pdf"]])} />);

test("empty state", () => {
  renderPanel();
  expect(screen.getByText("No downloads yet.")).toBeInTheDocument();
});

test("progress event upserts item with resolved name and bytes", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  expect(screen.getByText("invoice.pdf")).toBeInTheDocument();
  expect(screen.getByText(/512 B \/ 2\.0 KiB/u)).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toBeInTheDocument();
});

test("done event flips the badge", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  emit("download://done", { id: "a1", path: "/x" });
  expect(screen.getByText("✓ done")).toBeInTheDocument();
});

test("failed event shows the error", async () => {
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  emit("download://failed", { id: "a1", error: "disk full" });
  expect(screen.getByText("disk full")).toBeInTheDocument();
});

test("flood event shows the rate-limit banner", async () => {
  renderPanel();
  await flushSubs();
  emit("download://flood", { wait_seconds: 33 });
  expect(screen.getByText(/resuming in 33s/u)).toBeInTheDocument();
});

test("Pause/Resume/Cancel call the tauri commands", async () => {
  const user = userEvent.setup();
  renderPanel();
  await flushSubs();
  emit("download://progress", { id: "a1", file_unique_id: "fu-1", bytes: 512, total: 2048 });
  await user.click(screen.getByRole("button", { name: "Pause" }));
  await user.click(screen.getByRole("button", { name: "Resume" }));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(tauri.pauseDownloads).toHaveBeenCalledTimes(1);
  expect(tauri.resumeDownloads).toHaveBeenCalledTimes(1);
  expect(tauri.cancelDownload).toHaveBeenCalledWith("a1");
});

test("name falls back to file_unique_id when not in the catalog", async () => {
  render(<QueuePanel namesByUniqueId={null} />);
  await flushSubs();
  emit("download://progress", { id: "z9", file_unique_id: "z9", bytes: 1, total: 10 });
  expect(screen.getByText("z9")).toBeInTheDocument();
});
