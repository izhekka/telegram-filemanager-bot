import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import ConnectChatScreen from "./ConnectChatScreen";
import * as tauri from "../lib/tauri";

vi.mock("../lib/tauri", () => ({ connectChat: vi.fn() }));
const mocked = vi.mocked(tauri);
beforeEach(() => vi.clearAllMocks());

const url = () => screen.getByPlaceholderText("https://your-app.vercel.app");

test("Connect is disabled until the URL and all 6 code characters are set", async () => {
  const user = userEvent.setup();
  render(<ConnectChatScreen onSaved={vi.fn()} />);
  const btn = screen.getByRole("button", { name: "Connect" });
  expect(btn).toBeDisabled();
  await user.type(url(), "https://x");
  await user.click(screen.getAllByRole("textbox")[1]); // first code box (URL is index 0)
  await user.paste("abcdef");
  expect(btn).toBeEnabled();
});

test("connect calls connectChat with the url and the code, then reports the id", async () => {
  mocked.connectChat.mockResolvedValue("srv-new");
  const onSaved = vi.fn();
  const user = userEvent.setup();
  render(<ConnectChatScreen onSaved={onSaved} />);
  await user.type(url(), "https://x");
  await user.click(screen.getAllByRole("textbox")[1]);
  await user.paste("abcdef");
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(mocked.connectChat).toHaveBeenCalledWith("https://x", "ABCDEF");
  expect(onSaved).toHaveBeenCalledWith("srv-new");
});

test("a rejected code shows the error and does not report saved", async () => {
  mocked.connectChat.mockRejectedValue("invalid or expired login code");
  const onSaved = vi.fn();
  const user = userEvent.setup();
  render(<ConnectChatScreen onSaved={onSaved} />);
  await user.type(url(), "https://x");
  await user.click(screen.getAllByRole("textbox")[1]);
  await user.paste("abcdef");
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(await screen.findByText(/invalid or expired login code/)).toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
});
