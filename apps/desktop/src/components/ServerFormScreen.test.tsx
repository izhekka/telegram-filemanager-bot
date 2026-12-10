import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import ServerFormScreen from "./ServerFormScreen";
import * as tauri from "../lib/tauri";

vi.mock("../lib/tauri", () => ({
  addServer: vi.fn(),
  updateServer: vi.fn(),
  getSettingsView: vi.fn(),
  testConnection: vi.fn(),
}));
const mocked = vi.mocked(tauri);
beforeEach(() => vi.clearAllMocks());

test("add mode renders the Add server title and url/key inputs", () => {
  render(<ServerFormScreen mode="add" onSaved={vi.fn()} />);
  expect(screen.getByText(/Add server/)).toBeInTheDocument();
  expect(screen.getByPlaceholderText("https://your-app.vercel.app")).toBeInTheDocument();
  expect(screen.getByLabelText(/api key/i)).toHaveAttribute("type", "password");
});

test("add mode save calls addServer then reports the new server id", async () => {
  mocked.addServer.mockResolvedValue({ id: "srv-new" });
  const onSaved = vi.fn();
  const user = userEvent.setup();
  render(<ServerFormScreen mode="add" onSaved={onSaved} />);
  await user.type(screen.getByPlaceholderText("https://your-app.vercel.app"), "https://x");
  await user.type(screen.getByLabelText(/api key/i), "key1");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(mocked.addServer).toHaveBeenCalledWith("https://x", "key1");
  expect(onSaved).toHaveBeenCalledWith("srv-new");
});

test("edit mode prefills the URL and calls updateServer with the id", async () => {
  mocked.updateServer.mockResolvedValue(undefined);
  const onSaved = vi.fn();
  const user = userEvent.setup();
  render(
    <ServerFormScreen
      mode="edit"
      server={{ id: "srv-1", api_base_url: "https://old.local" }}
      onSaved={onSaved}
    />,
  );
  expect(screen.getByText(/Edit server/)).toBeInTheDocument();
  const url = screen.getByPlaceholderText("https://your-app.vercel.app") as HTMLInputElement;
  expect(url.value).toBe("https://old.local");
  await user.clear(url);
  await user.type(url, "https://new.local");
  // Blank key keeps the existing one.
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(mocked.updateServer).toHaveBeenCalledWith("srv-1", "https://new.local", undefined);
  expect(onSaved).toHaveBeenCalledWith("srv-1");
});

test("test connection reports ok and failure badges", async () => {
  const user = userEvent.setup();
  render(<ServerFormScreen mode="add" onSaved={vi.fn()} />);
  mocked.testConnection.mockResolvedValueOnce(undefined);
  await user.click(screen.getByRole("button", { name: /test connection/i }));
  expect(await screen.findByText("✓")).toBeInTheDocument();
  mocked.testConnection.mockRejectedValueOnce("boom");
  await user.click(screen.getByRole("button", { name: /test connection/i }));
  expect(await screen.findByText(/✗/)).toBeInTheDocument();
});

test("save failure surfaces the error and does not report saved", async () => {
  mocked.addServer.mockRejectedValue("boom");
  const onSaved = vi.fn();
  const user = userEvent.setup();
  render(<ServerFormScreen mode="add" onSaved={onSaved} />);
  await user.type(screen.getByPlaceholderText("https://your-app.vercel.app"), "https://x");
  await user.type(screen.getByLabelText(/api key/i), "key1");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/boom/)).toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
});

test("close button present when re-entered, absent in first-run add", () => {
  const { rerender } = render(<ServerFormScreen mode="add" onSaved={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  rerender(<ServerFormScreen mode="add" onSaved={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
});
