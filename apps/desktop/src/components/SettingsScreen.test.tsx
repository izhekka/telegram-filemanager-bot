import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import SettingsScreen from "./SettingsScreen";
import * as tauri from "../lib/tauri";

vi.mock("../lib/tauri", () => ({
  openFolderDialog: vi.fn(),
}));

const ALL = ["photo", "document", "video", "audio", "voice", "video_note", "animation", "sticker", "link"];
const noop = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
});

test("renders the General tab, the Content types group, and one checkbox per type", () => {
  render(
    <SettingsScreen
      visibleTypes={ALL}
      onToggleType={vi.fn()}
      downloadDir={null}
      onDownloadDirChange={noop}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByRole("tab", { name: "General" })).toBeInTheDocument();
  expect(screen.getByText("Content types")).toBeInTheDocument();
  for (const label of ["Photo", "Video", "Link"]) {
    expect(screen.getByRole("checkbox", { name: label })).toBeInTheDocument();
  }
  expect(screen.getAllByRole("checkbox")).toHaveLength(9);
});

test("checking a hidden type fires onToggleType and reflects visibility", async () => {
  const user = userEvent.setup();
  const onToggleType = vi.fn();
  const { rerender } = render(
    <SettingsScreen
      visibleTypes={ALL.filter((t) => t !== "sticker")}
      onToggleType={onToggleType}
      downloadDir={null}
      onDownloadDirChange={noop}
      onClose={vi.fn()}
    />,
  );
  const sticker = screen.getByRole("checkbox", { name: "Sticker" });
  expect(sticker).not.toBeChecked();
  await user.click(sticker);
  expect(onToggleType).toHaveBeenCalledTimes(1);
  expect(onToggleType).toHaveBeenCalledWith("sticker");
  rerender(
    <SettingsScreen
      visibleTypes={ALL}
      onToggleType={onToggleType}
      downloadDir={null}
      onDownloadDirChange={noop}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByRole("checkbox", { name: "Sticker" })).toBeChecked();
});

test("back closes settings", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(
    <SettingsScreen
      visibleTypes={ALL}
      onToggleType={vi.fn()}
      downloadDir={null}
      onDownloadDirChange={noop}
      onClose={onClose}
    />,
  );
  await user.click(screen.getByTitle("Back"));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("Downloads group: shows the saved folder, or System Downloads when unset", () => {
  const { rerender } = render(
    <SettingsScreen
      visibleTypes={ALL}
      onToggleType={vi.fn()}
      downloadDir={null}
      onDownloadDirChange={noop}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByText("Downloads")).toBeInTheDocument();
  expect(screen.getByText("System Downloads folder")).toBeInTheDocument();
  rerender(
    <SettingsScreen
      visibleTypes={ALL}
      onToggleType={vi.fn()}
      downloadDir="/x/dl"
      onDownloadDirChange={noop}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByText("/x/dl")).toBeInTheDocument();
});

test("Browse picks a folder and hands it to onDownloadDirChange", async () => {
  const user = userEvent.setup();
  const onDownloadDirChange = vi.fn();
  vi.mocked(tauri.openFolderDialog).mockResolvedValue("/x/picked");
  render(
    <SettingsScreen
      visibleTypes={ALL}
      onToggleType={vi.fn()}
      downloadDir={null}
      onDownloadDirChange={onDownloadDirChange}
      onClose={vi.fn()}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Browse…" }));
  expect(onDownloadDirChange).toHaveBeenCalledWith("/x/picked");
});

test("Browse with a cancelled dialog changes nothing", async () => {
  const user = userEvent.setup();
  const onDownloadDirChange = vi.fn();
  vi.mocked(tauri.openFolderDialog).mockResolvedValue(null);
  render(
    <SettingsScreen
      visibleTypes={ALL}
      onToggleType={vi.fn()}
      downloadDir={null}
      onDownloadDirChange={onDownloadDirChange}
      onClose={vi.fn()}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Browse…" }));
  expect(onDownloadDirChange).not.toHaveBeenCalled();
});
