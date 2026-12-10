import { render, screen } from "@testing-library/react";
import { vi, beforeEach } from "vitest";
import FirstRunGate from "./FirstRunGate";
import { getSettingsView } from "../lib/tauri";

vi.mock("../lib/tauri", () => ({ getSettingsView: vi.fn() }));
const mockedGet = vi.mocked(getSettingsView);
beforeEach(() => vi.clearAllMocks());

test("shows Loading… while getSettingsView is pending", () => {
  mockedGet.mockReturnValue(new Promise(() => {}));
  render(
    <FirstRunGate>
      <p>MAIN</p>
    </FirstRunGate>,
  );
  expect(screen.getByText("Loading…")).toBeInTheDocument();
  expect(screen.queryByText("MAIN")).toBeNull();
});

test("configured → renders children", async () => {
  mockedGet.mockResolvedValue({ configured: true });
  render(
    <FirstRunGate>
      <p>MAIN</p>
    </FirstRunGate>,
  );
  expect(await screen.findByText("MAIN")).toBeInTheDocument();
});

test("not configured → renders the add-server form instead of children", async () => {
  mockedGet.mockResolvedValue({ configured: false });
  render(
    <FirstRunGate>
      <p>MAIN</p>
    </FirstRunGate>,
  );
  expect(await screen.findByText(/Add server/)).toBeInTheDocument();
  expect(screen.queryByText("MAIN")).toBeNull();
});

test("getSettingsView rejection → the add-server form", async () => {
  mockedGet.mockRejectedValue("down");
  render(
    <FirstRunGate>
      <p>MAIN</p>
    </FirstRunGate>,
  );
  expect(await screen.findByText(/Add server/)).toBeInTheDocument();
});
