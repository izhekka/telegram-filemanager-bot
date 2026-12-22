import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import App from "./App";
import type { CatalogRow } from "./catalog";
import * as tauri from "./lib/tauri";

// App renders DownloadsPanel, whose Tauri event listeners must be mocked out
// in jsdom (same pattern as DownloadsPanel.test.tsx).
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
// The delete confirmation dialog (plugin API unavailable in jsdom).
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(async () => true) }));

vi.mock("./lib/tauri", () => ({
  loadCatalog: vi.fn(),
  enqueueDownload: vi.fn(),
  enqueueYouTubeDownload: vi.fn(),
  openUrl: vi.fn(),
  getDownloadDir: vi.fn(),
  setDownloadDir: vi.fn(),
  openFolderDialog: vi.fn(),
  listServers: vi.fn(),
  addServer: vi.fn(),
  updateServer: vi.fn(),
  deleteServer: vi.fn(),
  fetchChats: vi.fn(),
  fetchTopicNames: vi.fn(),
  probeServers: vi.fn(),
  getSettingsView: vi.fn(),
  testConnection: vi.fn(),
  pauseDownload: vi.fn(),
  resumeDownload: vi.fn(),
  cancelDownload: vi.fn(),
  revealInFolder: vi.fn(),
  openFile: vi.fn(),
  getThumbnail: vi.fn(),
  fileExists: vi.fn(async () => true),
  listDownloadHistory: vi.fn(async () => []),
  removeDownloadHistory: vi.fn(async () => undefined),
}));
const mocked = vi.mocked(tauri);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocked.getSettingsView.mockResolvedValue({ configured: true });
  mocked.getDownloadDir.mockResolvedValue("/Users/demo/Downloads");
  mocked.listServers.mockResolvedValue([
    { id: "srv-1", api_base_url: "https://alpha.local" },
    { id: "srv-2", api_base_url: "https://beta.local" },
  ]);
  mocked.probeServers.mockResolvedValue([
    { id: "srv-1", ok: true },
    { id: "srv-2", ok: false },
  ]);
  mocked.loadCatalog.mockResolvedValue([]);
  mocked.fetchTopicNames.mockResolvedValue({});
  mocked.fetchChats.mockImplementation((serverId: string) =>
    Promise.resolve(
      serverId === "srv-1"
        ? [{ id: -100111, parent_id: 0, name: "Design Team" }]
        : [{ id: -100333, parent_id: 0, name: "Beta Group" }],
    ),
  );
});

function callsFor(serverId: string) {
  return mocked.loadCatalog.mock.calls.filter((c) => c[0] === serverId);
}

test("mount does not wipe a previously persisted ui state (persist waits for restore)", async () => {
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({
      selectedServerId: "srv-2",
      selectedChatId: null,
      expandedServerIds: ["srv-1"],
    }),
  );
  render(<App />);
  // Hydration done: the restored selection drives the catalog load.
  await vi.waitFor(() =>
    expect(mocked.loadCatalog).toHaveBeenCalledWith(
      "srv-2",
      expect.objectContaining({}),
    ),
  );
  expect(JSON.parse(localStorage.getItem("tgarchive-ui-state-v1")!)).toEqual({
    selectedServerId: "srv-2",
    selectedChatId: null,
    expandedServerIds: ["srv-1"],
    sidebarWidth: 160,
    // Right-pane defaults: an old-format entry restores with the new fields.
    downloadsWidth: 320,
    previewHeight: null,
    collapsedSections: [],
    columnWidths: {},
    sort: null,
  });
});

test("selecting a chat loads its files; re-clicking it keeps the selection", async () => {
  const user = userEvent.setup();
  render(<App />);
  await vi.waitFor(() => expect(screen.getByText("alpha.local")).toBeInTheDocument());
  await user.click(screen.getByText("alpha.local")); // expand
  await user.click(screen.getByText("Design Team")); // select chat
  await vi.waitFor(() =>
    expect(mocked.loadCatalog).toHaveBeenCalledWith("srv-1", expect.objectContaining({ chat_id: -100111 })),
  );
  const callsAfterFirst = callsFor("srv-1").length;
  await user.click(screen.getByText("Design Team")); // re-click: sticky selection
  // A re-click is a no-op on state: no clearing (no hint), and every load
  // stayed on the same chat.
  expect(screen.queryByText("Select a chat on the left.")).toBeNull();
  expect(callsFor("srv-1")).toHaveLength(callsAfterFirst);
  for (const [, params] of callsFor("srv-1")) {
    expect(params).toEqual(expect.objectContaining({ chat_id: -100111 }));
  }
  // The chat pill is still highlighted.
  expect(screen.getByText("Design Team").closest("button")!.className).toContain("bg-selected");
});

test("clicking a server row only toggles expansion and never changes the selection", async () => {
  const user = userEvent.setup();
  render(<App />);
  await vi.waitFor(() => expect(screen.getByText("alpha.local")).toBeInTheDocument());
  await user.click(screen.getByText("alpha.local")); // expand alpha
  await user.click(screen.getByText("Design Team")); // select srv-1 chat
  await vi.waitFor(() => expect(callsFor("srv-1").length).toBeGreaterThan(0));
  const srv1Calls = callsFor("srv-1").length;

  // Click the OTHER server's row: it may expand, but the selection must stay
  // on srv-1 — no load for srv-2, no clearing of the chat.
  await user.click(screen.getByText("beta.local"));
  expect(screen.getByText("Beta Group")).toBeInTheDocument(); // beta expanded
  expect(callsFor("srv-2")).toHaveLength(0); // selection untouched
  expect(callsFor("srv-1")).toHaveLength(srv1Calls);
  expect(screen.getByText("Design Team").closest("button")!.className).toContain("bg-selected");

  // Server rows show no persistent pill.
  for (const host of ["alpha.local", "beta.local"]) {
    const row = screen.getByText(host).closest("button")!.parentElement!;
    expect(row.className).not.toMatch(/(^|\s)bg-selected(\s|$)/);
  }
});

function rowFor(name: string, chatId: number): CatalogRow {
  return {
    row: {
      id: `row-${name}`,
      chat_id: chatId,
      message_id: 1,
      message_thread_id: null,
      media_type: "document",
      file_unique_id: `uniq-${name}`,
      file_name: name,
      mime_type: "application/pdf",
      file_size: 100,
      media_group_id: null,
      sender_user_id: null,
      sender_name: null,
      caption: null,
      message_date: "2026-12-10T00:00:00Z",
      created_at: "2026-12-10T00:00:00Z",
      updated_at: "2026-12-10T00:00:00Z",
    },
    downloaded: false,
    unavailable: false,
  };
}

test("a late catalog response for a superseded selection is discarded", async () => {
  const user = userEvent.setup();
  // Server A's load hangs until the test releases it; server B answers fast.
  let resolveA: (rows: CatalogRow[]) => void = () => {};
  let rejectA: (e: unknown) => void = () => {};
  mocked.loadCatalog.mockImplementation((serverId: string) => {
    if (serverId === "srv-1") {
      return new Promise<CatalogRow[]>((res, rej) => {
        resolveA = res;
        rejectA = rej;
      });
    }
    return Promise.resolve([rowFor("beta-file.pdf", -100333)]);
  });
  render(<App />);
  await vi.waitFor(() => expect(screen.getByText("alpha.local")).toBeInTheDocument());
  await user.click(screen.getByText("alpha.local"));
  await user.click(screen.getByText("Design Team")); // A: hangs
  await user.click(screen.getByText("beta.local"));
  await user.click(screen.getByText("Beta Group")); // B: resolves
  await vi.waitFor(() => expect(screen.getByText("beta-file.pdf")).toBeInTheDocument());

  // A settles AFTER B: its rows must never reach the panel…
  resolveA!([rowFor("alpha-file.pdf", -100111)]);
  await vi.waitFor(() =>
    expect(mocked.loadCatalog.mock.calls.length).toBeGreaterThan(0),
  );
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByText("alpha-file.pdf")).toBeNull();
  expect(screen.getByText("beta-file.pdf")).toBeInTheDocument();

  // …and a late FAILURE must not wipe B's healthy panel either.
  rejectA!(new Error("stale failure"));
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByText(/Connection failed/)).toBeNull();
  expect(screen.getByText("beta-file.pdf")).toBeInTheDocument();
});

test("deleting the selected server clears the selection and the panel", async () => {
  const user = userEvent.setup();
  mocked.deleteServer.mockResolvedValue(undefined);
  render(<App />);
  await vi.waitFor(() => expect(screen.getByText("alpha.local")).toBeInTheDocument());
  await user.click(screen.getByText("alpha.local"));
  await user.click(screen.getByText("Design Team"));
  await vi.waitFor(() => expect(callsFor("srv-1").length).toBeGreaterThan(0));
  const srv1Calls = callsFor("srv-1").length;

  await user.click(screen.getByRole("button", { name: /delete alpha/i }));
  await vi.waitFor(() =>
    expect(screen.getByText("Select a chat on the left.")).toBeInTheDocument(),
  );
  // No catalog load may reference the deleted server again.
  expect(callsFor("srv-1")).toHaveLength(srv1Calls);
  expect(screen.queryByText("alpha.local")).toBeNull(); // row gone
});

test("selecting a row fetches its thumbnail into the Preview panel", async () => {
  const user = userEvent.setup();
  const thumb = "data:image/jpeg;base64,thumb1";
  mocked.loadCatalog.mockResolvedValue([rowFor("cat.jpg", -100111)]);
  vi.mocked(tauri.getThumbnail).mockResolvedValue(thumb);
  render(<App />);
  await vi.waitFor(() => expect(screen.getByText("alpha.local")).toBeInTheDocument());
  await user.click(screen.getByText("alpha.local"));
  await user.click(screen.getByText("Design Team"));
  await vi.waitFor(() => expect(screen.getByText("cat.jpg")).toBeInTheDocument());
  await user.click(screen.getByText("cat.jpg"));
  await vi.waitFor(() => expect(tauri.getThumbnail).toHaveBeenCalled());
  const img = await screen.findByRole("img");
  expect(img).toHaveAttribute("src", thumb);
});

test("a refresh that no longer lists the selected row clears the preview", async () => {
  const user = userEvent.setup();
  const thumb = "data:image/jpeg;base64,thumb2";
  mocked.loadCatalog.mockResolvedValue([rowFor("cat.jpg", -100111)]);
  vi.mocked(tauri.getThumbnail).mockResolvedValue(thumb);
  render(<App />);
  await vi.waitFor(() => expect(screen.getByText("alpha.local")).toBeInTheDocument());
  await user.click(screen.getByText("alpha.local"));
  await user.click(screen.getByText("Design Team"));
  await vi.waitFor(() => expect(screen.getByText("cat.jpg")).toBeInTheDocument());
  await user.click(screen.getByText("cat.jpg"));
  await vi.waitFor(() => expect(screen.getByRole("img")).toBeInTheDocument());

  // The row vanished from the catalog: the next refresh (window focus) must
  // reset the selection, so the Preview returns to the hint — no stale fetch.
  mocked.loadCatalog.mockResolvedValue([]);
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() =>
    expect(screen.getByText("Select a file to preview")).toBeInTheDocument(),
  );
});

test("switching to another server never fetches the old row's thumbnail there", async () => {
  const user = userEvent.setup();
  const thumb = "data:image/jpeg;base64,srv1thumb";
  mocked.loadCatalog.mockImplementation((serverId: string) =>
    serverId === "srv-1"
      ? Promise.resolve([rowFor("cat.jpg", -100111)])
      : Promise.resolve([rowFor("beta-file.pdf", -100333)]),
  );
  vi.mocked(tauri.getThumbnail).mockResolvedValue(thumb);
  render(<App />);
  await vi.waitFor(() => expect(screen.getByText("alpha.local")).toBeInTheDocument());
  await user.click(screen.getByText("alpha.local"));
  await user.click(screen.getByText("Design Team"));
  await vi.waitFor(() => expect(screen.getByText("cat.jpg")).toBeInTheDocument());
  await user.click(screen.getByText("cat.jpg"));
  await vi.waitFor(() => expect(screen.getByRole("img")).toBeInTheDocument());

  // Switch to server 2: the old row must never be fetched against srv-2's
  // engine (its chat_id/message_id mean a different message there).
  await user.click(screen.getByText("beta.local"));
  await user.click(screen.getByText("Beta Group"));
  await vi.waitFor(() => expect(screen.getByText("beta-file.pdf")).toBeInTheDocument());
  await new Promise((r) => setTimeout(r, 20));
  expect(tauri.getThumbnail).not.toHaveBeenCalledWith(
    "srv-2",
    expect.objectContaining({ file_unique_id: "uniq-cat.jpg" }),
  );
});

test("download on a YouTube link row uses the yt lane, not the MTProto queue", async () => {
  const user = userEvent.setup();
  const linkRow: CatalogRow = {
    row: {
      id: "00000000-0000-0000-0000-0000000000aa",
      chat_id: -100111,
      message_id: 900,
      message_thread_id: null,
      media_type: "link",
      file_unique_id: "lnk-yt-1",
      file_name: "https://youtu.be/dQw4w9WgXcQ",
      mime_type: null,
      file_size: null,
      media_group_id: null,
      sender_user_id: null,
      sender_name: null,
      caption: null,
      message_date: "2026-12-01T00:00:00Z",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    },
    downloaded: false,
    unavailable: false,
  };
  mocked.loadCatalog.mockResolvedValue([linkRow]);
  mocked.enqueueYouTubeDownload.mockResolvedValue("yt-run-1");
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({ selectedServerId: "srv-1", selectedChatId: -100111, expandedServerIds: [] }),
  );
  render(<App />);
  await screen.findByText("https://youtu.be/dQw4w9WgXcQ");
  await user.click(screen.getByTitle("Download"));
  await vi.waitFor(() => {
    expect(mocked.enqueueYouTubeDownload).toHaveBeenCalledWith(
      "https://youtu.be/dQw4w9WgXcQ",
      "/Users/demo/Downloads",
    );
  });
  expect(mocked.enqueueDownload).not.toHaveBeenCalled();
});

test("deselected types reach load_catalog as the types param; all-visible sends none", async () => {
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({
      selectedServerId: "srv-1",
      selectedChatId: -100111,
      expandedServerIds: [],
      visibleTypes: ["photo", "video", "link"],
    }),
  );
  render(<App />);
  await screen.findByRole("table");
  await vi.waitFor(() => {
    const calls = callsFor("srv-1");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[calls.length - 1]![1]).toMatchObject({ types: "photo,video,link" });
  });

  // All visible → no types param.
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({ selectedServerId: "srv-1", selectedChatId: -100111, expandedServerIds: [] }),
  );
  mocked.loadCatalog.mockClear();
  render(<App />);
  await screen.findByRole("table");
  await vi.waitFor(() => {
    const calls = callsFor("srv-1");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[calls.length - 1]![1].types).toBeUndefined();
  });
});

test("hiding the active filter's type resets the chip to All", async () => {
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({
      selectedServerId: "srv-1",
      selectedChatId: -100111,
      expandedServerIds: [],
      visibleTypes: ["photo", "video", "sticker"],
    }),
  );
  const first = render(<App />);
  await screen.findByRole("table");
  // Sticker chip is visible; make it active.
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Sticker" }));
  await vi.waitFor(() => {
    expect(mocked.loadCatalog.mock.calls[mocked.loadCatalog.mock.calls.length - 1]![1].media_type).toBe("sticker");
  });
  // Settings-equivalent change: sticker vanishes from visibleTypes.
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({
      selectedServerId: "srv-1",
      selectedChatId: -100111,
      expandedServerIds: [],
      visibleTypes: ["photo", "video"],
    }),
  );
  // A fresh mount simulates the persisted state change landing.
  first.unmount();
  mocked.loadCatalog.mockClear();
  render(<App />);
  await vi.waitFor(() => {
    expect(mocked.loadCatalog.mock.calls[mocked.loadCatalog.mock.calls.length - 1]![1].media_type).toBeUndefined();
    expect(mocked.loadCatalog.mock.calls[mocked.loadCatalog.mock.calls.length - 1]![1].types).toBe("photo,video");
  });
  expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("button", { name: "Sticker" })).not.toBeInTheDocument();
});

test("gutter settings button swaps to the settings screen; back returns to catalog", async () => {
  const user = userEvent.setup();
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({ selectedServerId: "srv-1", selectedChatId: -100111, expandedServerIds: [] }),
  );
  mocked.loadCatalog.mockResolvedValue([]);
  render(<App />);
  await screen.findByRole("table");
  await user.click(screen.getByTitle("Settings"));
  expect(screen.getByText("Content types")).toBeInTheDocument();
  await user.click(screen.getByTitle("Back"));
  await screen.findByRole("table");
});

test("all types hidden shows an empty catalog without fetching", async () => {
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({
      selectedServerId: "srv-1",
      selectedChatId: -100111,
      expandedServerIds: [],
      visibleTypes: [],
    }),
  );
  render(<App />);
  await screen.findByRole("table");
  // The empty types list must never reach the server (it would 400).
  expect(mocked.loadCatalog).not.toHaveBeenCalled();
});

const withUi = () =>
  localStorage.setItem(
    "tgarchive-ui-state-v1",
    JSON.stringify({ selectedServerId: "srv-1", selectedChatId: -100111, expandedServerIds: [] }),
  );

test("a forum chat renders topic sections; a plain chat renders one table", async () => {
  const inTopic = (name: string, thread: number | null) => {
    const r = rowFor(name, -100111);
    r.row.message_thread_id = thread;
    r.row.id = `row-${name}`;
    return r;
  };
  mocked.loadCatalog.mockResolvedValue([inTopic("a.pdf", 7), inTopic("b.pdf", null)]);
  mocked.fetchChats.mockResolvedValue([
    { id: -100111, parent_id: 0, name: "Design Team" },
    { id: 7, parent_id: -100111, name: "Releases" },
  ]);
  withUi();
  const { unmount } = render(<App />);
  await screen.findByText("a.pdf");
  expect(screen.getByRole("button", { name: /General/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Releases/ })).toBeInTheDocument();
  unmount();

  mocked.loadCatalog.mockResolvedValue([inTopic("a.pdf", null), inTopic("b.pdf", null)]);
  render(<App />);
  await screen.findByText("a.pdf");
  expect(screen.queryByRole("button", { name: /General/ })).not.toBeInTheDocument();
  expect(screen.getAllByRole("table")).toHaveLength(1);
});

test("MTProto topic names: fetched title wins; on failure the placeholder stays", async () => {
  const inTopic = (name: string, thread: number | null) => {
    const r = rowFor(name, -100111);
    r.row.message_thread_id = thread;
    r.row.id = `row-${name}`;
    return r;
  };
  mocked.loadCatalog.mockResolvedValue([inTopic("a.pdf", 7), inTopic("b.pdf", null)]);
  // The server never learned this topic's name — only MTProto has it.
  mocked.fetchChats.mockResolvedValue([
    { id: -100111, parent_id: 0, name: "Design Team" },
    { id: 7, parent_id: -100111, name: null },
  ]);
  mocked.fetchTopicNames.mockResolvedValueOnce({ "7": "Design" });
  withUi();
  const { unmount } = render(<App />);
  await screen.findByText("a.pdf");
  expect(screen.getByRole("button", { name: /Design/ })).toBeInTheDocument();
  unmount();

  // MTProto failure keeps today's fallbacks (placeholder, no error UI).
  mocked.loadCatalog.mockResolvedValue([inTopic("a.pdf", 7), inTopic("b.pdf", null)]);
  mocked.fetchTopicNames.mockRejectedValueOnce(new Error("CHANNEL_INVALID"));
  render(<App />);
  await screen.findByText("a.pdf");
  expect(screen.getByRole("button", { name: /Topic 7/ })).toBeInTheDocument();
});

test("clicking a header sorts and the choice is saved", async () => {
  const user = userEvent.setup();
  mocked.loadCatalog.mockResolvedValue([rowFor("b.pdf", -100111), rowFor("a.pdf", -100111)]);
  withUi();
  render(<App />);
  await screen.findByText("a.pdf");
  await user.click(screen.getByRole("button", { name: /^file name/i }));
  const names = screen.getAllByRole("row").slice(1).map((tr) => tr.textContent);
  expect(names[0]).toContain("a.pdf");
  await vi.waitFor(() =>
    expect(JSON.parse(localStorage.getItem("tgarchive-ui-state-v1")!).sort).toEqual({
      key: "name",
      dir: "asc",
    }),
  );
});

test("the Sort dropdown is gone", async () => {
  withUi();
  render(<App />);
  await vi.waitFor(() => expect(mocked.loadCatalog).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: /^sort/i })).not.toBeInTheDocument();
});

test("arrow keys move the selection through rows; typing arrows stay in the input", async () => {
  const user = userEvent.setup();
  mocked.loadCatalog.mockResolvedValue([
    rowFor("a.jpg", -100111),
    rowFor("b.jpg", -100111),
    rowFor("c.jpg", -100111),
  ]);
  vi.mocked(tauri.getThumbnail).mockResolvedValue("data:image/jpeg;base64,t");
  render(<App />);
  await vi.waitFor(() => expect(screen.getByText("alpha.local")).toBeInTheDocument());
  await user.click(screen.getByText("alpha.local"));
  await user.click(screen.getByText("Design Team"));
  await vi.waitFor(() => expect(screen.getByText("a.jpg")).toBeInTheDocument());

  const press = (key: string) =>
    window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
  // The selected name also renders in the Preview island — take the table row.
  const rowOf = (name: string) =>
    screen.getAllByText(name).map((el) => el.closest("tr")).find(Boolean)!;

  // Down with no selection: selects the first row and cancels the default
  // list scroll (dispatchEvent answers false when preventDefault ran).
  expect(press("ArrowDown")).toBe(false);
  await vi.waitFor(() => expect(tauri.getThumbnail).toHaveBeenCalled());
  expect(rowOf("a.jpg")).toHaveClass("bg-accent");

  // Down again: into the second row.
  press("ArrowDown");
  await vi.waitFor(() =>
    expect(rowOf("b.jpg")).toHaveClass("bg-accent"),
  );
  expect(rowOf("a.jpg")).not.toHaveClass("bg-accent");

  // Up: back to the first row; Up again clamps at the top.
  press("ArrowUp");
  await vi.waitFor(() =>
    expect(rowOf("a.jpg")).toHaveClass("bg-accent"),
  );
  press("ArrowUp");
  expect(rowOf("b.jpg")).not.toHaveClass("bg-accent");

  // Arrows typed into the search box go to the input, not the selection.
  await user.click(screen.getByPlaceholderText("Search files and captions…"));
  press("ArrowDown");
  expect(rowOf("a.jpg")).toHaveClass("bg-accent");
  expect(rowOf("b.jpg")).not.toHaveClass("bg-accent");
});

test("duplicate links select per record: highlights and arrow nav stay per-row", async () => {
  const user = userEvent.setup();
  const mk = (name: string, id: string, uid: string) => {
    const base = rowFor(name, -100111);
    return { ...base, row: { ...base.row, id, file_unique_id: uid, media_type: "link" } };
  };
  mocked.loadCatalog.mockResolvedValue([
    mk("a.jpg", "row-a", "uniq-a"),
    mk("https://t.me/x", "row-b", "url-hash"),
    mk("https://t.me/x", "row-c", "url-hash"),
  ]);
  vi.mocked(tauri.getThumbnail).mockResolvedValue("data:image/jpeg;base64,t");
  render(<App />);
  await vi.waitFor(() => expect(screen.getByText("alpha.local")).toBeInTheDocument());
  await user.click(screen.getByText("alpha.local"));
  await user.click(screen.getByText("Design Team"));
  await vi.waitFor(() => expect(screen.getByText("a.jpg")).toBeInTheDocument());
  const press = (key: string) =>
    window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
  const dupRow = (i: number) => screen.getAllByText("https://t.me/x")[i].closest("tr")!;

  // Real key presses are separated by a render — the handler closes over
  // the selection — so the test awaits each step before the next press.
  press("ArrowDown"); // row-a
  const rowA = screen.getAllByText("a.jpg").map((el) => el.closest("tr")).find(Boolean)!;
  await vi.waitFor(() => expect(rowA).toHaveClass("bg-accent"));
  press("ArrowDown"); // row-b — the first duplicate
  await vi.waitFor(() => expect(dupRow(0)).toHaveClass("bg-accent"));
  expect(dupRow(1)).not.toHaveClass("bg-accent");

  // Down again: INTO the second duplicate record (not stuck, not both).
  press("ArrowDown");
  await vi.waitFor(() => expect(dupRow(1)).toHaveClass("bg-accent"));
  expect(dupRow(0)).not.toHaveClass("bg-accent");

  // Up: back to row-b — navigation treats the records as distinct rows.
  press("ArrowUp");
  await vi.waitFor(() => expect(dupRow(0)).toHaveClass("bg-accent"));
  expect(dupRow(1)).not.toHaveClass("bg-accent");
});
