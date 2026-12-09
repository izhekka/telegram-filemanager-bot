import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import SettingsScreen from "./SettingsScreen";
import * as tauri from "../lib/tauri";

vi.mock("../lib/tauri", () => ({
  saveSettings: vi.fn(),
  connectEngine: vi.fn(),
  getSettingsView: vi.fn(),
  testConnection: vi.fn(),
}));
const mocked = vi.mocked(tauri);
beforeEach(() => vi.clearAllMocks());

test("renders url and key inputs", () => {
  render(<SettingsScreen onConfigured={vi.fn()} />);
  const url = screen.getByPlaceholderText("https://your-app.vercel.app");
  expect(url).toBeInTheDocument();
  const key = screen.getByLabelText(/api key/i);
  expect(key).toHaveAttribute("type", "password");
});

test("save writes settings, connects, then reports configured", async () => {
  mocked.saveSettings.mockResolvedValue(undefined);
  mocked.connectEngine.mockResolvedValue(undefined);
  mocked.getSettingsView.mockResolvedValue({
    configured: true,
    api_base_url: "https://x",
  });
  const onConfigured = vi.fn();
  const user = userEvent.setup();
  render(<SettingsScreen onConfigured={onConfigured} />);
  await user.type(screen.getByPlaceholderText("https://your-app.vercel.app"), "https://x");
  await user.type(screen.getByLabelText(/api key/i), "key1");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(mocked.saveSettings).toHaveBeenCalledTimes(1);
  expect(mocked.saveSettings).toHaveBeenCalledWith("https://x", "key1");
  expect(mocked.connectEngine).toHaveBeenCalledTimes(1);
  expect(mocked.saveSettings.mock.invocationCallOrder[0]).toBeLessThan(
    mocked.connectEngine.mock.invocationCallOrder[0],
  );
  expect(onConfigured).toHaveBeenCalledWith({
    configured: true,
    api_base_url: "https://x",
  });
});

test("save failure surfaces the error and stops before connect", async () => {
  mocked.saveSettings.mockRejectedValue("boom");
  const onConfigured = vi.fn();
  const user = userEvent.setup();
  render(<SettingsScreen onConfigured={onConfigured} />);
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(mocked.connectEngine).not.toHaveBeenCalled();
  expect(onConfigured).not.toHaveBeenCalled();
  expect(screen.getByText(/boom/)).toBeInTheDocument();
});

test("test connection success badge", async () => {
  mocked.testConnection.mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(<SettingsScreen onConfigured={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Test connection" }));
  expect(mocked.testConnection).toHaveBeenCalledTimes(1);
  expect(await screen.findByText("✓")).toBeInTheDocument();
});

test("test connection failure badge carries the error", async () => {
  mocked.testConnection.mockRejectedValue("timeout");
  const user = userEvent.setup();
  render(<SettingsScreen onConfigured={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Test connection" }));
  expect(await screen.findByText(/timeout/)).toBeInTheDocument();
  expect(screen.getByText(/timeout/).textContent).toContain("✗");
});

test("busy state disables all actions", async () => {
  mocked.saveSettings.mockReturnValue(new Promise(() => {}));
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<SettingsScreen onConfigured={vi.fn()} onClose={onClose} />);
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("button", { name: "Test connection" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
});

test("close button invokes onClose", async () => {
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<SettingsScreen onConfigured={vi.fn()} onClose={onClose} />);
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
