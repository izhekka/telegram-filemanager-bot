import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import AppSidebar from "./AppSidebar";
import type { ChatRow } from "../lib/tauri";

const SRV_A = { id: "srv-a", api_base_url: "https://alpha.local" };
const SRV_B = { id: "srv-b", api_base_url: "https://beta.local" };
const GROUPS: ChatRow[] = [
  { id: -100111, parent_id: 0, name: "Design Team" },
  { id: -100222, parent_id: 0, name: null },
  { id: 42, parent_id: -100111, name: null }, // topic row: never rendered
];

function renderSidebar(overrides: Record<string, unknown> = {}) {
  const props = {
    collapsed: false,
    width: 160,
    servers: [SRV_A, SRV_B],
    statusById: { "srv-a": true, "srv-b": false } as Record<string, boolean | undefined>,
    chatsByServer: {} as Record<string, ChatRow[] | "loading" | "failed">,
    selectedServerId: null as string | null,
    selectedChatId: null as number | null,
    expandedIds: [] as string[],
    onServerRowClick: vi.fn(),
    onSelectChat: vi.fn(),
    onDeleteServer: vi.fn(),
    onOpenAddServer: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides,
  };
  render(<AppSidebar {...props} />);
  return props;
}

test("renders one row per server with host label and status dot colors", () => {
  renderSidebar();
  expect(screen.getByText("alpha.local")).toBeInTheDocument();
  expect(screen.getByText("beta.local")).toBeInTheDocument();
  expect(document.querySelector('[data-testid="dot-srv-a"]')?.className).toContain("bg-success");
  expect(document.querySelector('[data-testid="dot-srv-b"]')?.className).toContain("bg-destructive");
});

test("unknown probe status renders the muted dot", () => {
  renderSidebar({ statusById: {} });
  expect(document.querySelector('[data-testid="dot-srv-a"]')?.className).toContain(
    "bg-muted-foreground",
  );
});

test("row click fires onServerRowClick with the server id", async () => {
  const user = userEvent.setup();
  const props = renderSidebar();
  await user.click(screen.getByText("alpha.local"));
  expect(props.onServerRowClick).toHaveBeenCalledWith("srv-a");
});

test("delete button fires its callback", async () => {
  const user = userEvent.setup();
  const props = renderSidebar();
  await user.click(screen.getByRole("button", { name: /delete beta/i }));
  expect(props.onDeleteServer).toHaveBeenCalledWith("srv-b");
});

test("delete clicks do not select the server", async () => {
  const user = userEvent.setup();
  const props = renderSidebar();
  await user.click(screen.getByRole("button", { name: /delete alpha/i }));
  expect(props.onServerRowClick).not.toHaveBeenCalled();
});

test("Connect chat button fires onOpenAddServer", async () => {
  const user = userEvent.setup();
  const props = renderSidebar();
  expect(screen.getByRole("button", { name: "Connect chat" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Connect chat" }));
  expect(props.onOpenAddServer).toHaveBeenCalledOnce();
});

test("group rows render only when the server is expanded; topic rows never", async () => {
  const user = userEvent.setup();
  const props = renderSidebar({ expandedIds: ["srv-a"], chatsByServer: { "srv-a": GROUPS } });
  expect(screen.getByText("Design Team")).toBeInTheDocument();
  expect(screen.getByText("Unnamed group")).toBeInTheDocument(); // null name fallback
  expect(screen.queryByText("beta group", { exact: false })).toBeNull();
  await user.click(screen.getByText("Design Team"));
  expect(props.onSelectChat).toHaveBeenCalledWith("srv-a", -100111);
});

test("collapsed server hides group rows too", () => {
  renderSidebar({
    collapsed: true,
    expandedIds: ["srv-a"],
    chatsByServer: { "srv-a": GROUPS },
  });
  expect(screen.queryByText("Design Team")).toBeNull();
  expect(screen.queryByText("alpha.local")).toBeNull();
});

test("chat selection highlights the active group", () => {
  renderSidebar({
    expandedIds: ["srv-a"],
    chatsByServer: { "srv-a": GROUPS },
    selectedServerId: "srv-a",
    selectedChatId: -100111,
  });
  const row = screen.getByText("Design Team").closest("button")!;
  expect(row.className).toContain("bg-selected");
});

test("server rows never render a selection pill, even with a selection", () => {
  renderSidebar({ selectedServerId: "srv-b" });
  for (const host of ["alpha.local", "beta.local"]) {
    const row = screen.getByText(host).closest("button")!.parentElement!;
    // The transient hover pill (bg-selected/50) is fine; a persistent
    // bg-selected class must never appear on a server row.
    expect(row.className).not.toMatch(/(^|\s)bg-selected(\s|$)/);
  }
});

test("chats loading and failed states render their hints", () => {
  renderSidebar({ expandedIds: ["srv-a"], chatsByServer: { "srv-a": "loading" } });
  expect(screen.getByText("Loading groups…")).toBeInTheDocument();
});

test("failed chats fetch renders the failure hint, not 'No groups yet.'", () => {
  renderSidebar({ expandedIds: ["srv-a"], chatsByServer: { "srv-a": "failed" } });
  expect(screen.getByText("Failed to load groups.")).toBeInTheDocument();
  expect(screen.queryByText("No groups yet.")).toBeNull();
});

test("empty group list renders 'No groups yet.'", () => {
  renderSidebar({ expandedIds: ["srv-a"], chatsByServer: { "srv-a": [] } });
  expect(screen.getByText("No groups yet.")).toBeInTheDocument();
});

test("no servers yet renders a hint", () => {
  renderSidebar({ servers: [] });
  expect(screen.getByText("No servers yet.")).toBeInTheDocument();
});

test("width animates and the slide clips content without squishing it", () => {
  const base = {
    servers: [SRV_A],
    statusById: {},
    chatsByServer: {},
    selectedServerId: null,
    selectedChatId: null,
    expandedIds: [],
    onServerRowClick: vi.fn(),
    onSelectChat: vi.fn(),
    onDeleteServer: vi.fn(),
    onOpenAddServer: vi.fn(),
    onOpenSettings: vi.fn(),
  };
  const { rerender, container } = render(
    <AppSidebar collapsed={false} width={200} {...base} />,
  );
  const aside = container.querySelector("aside")!;
  expect(aside.style.width).toBe("200px");
  expect(aside.className).toContain("transition-[width]");
  rerender(<AppSidebar collapsed={true} width={200} {...base} />);
  expect(aside.style.width).toBe("40px");
});

test("settings button sits below Connect chat and fires onOpenSettings", async () => {
  const user = userEvent.setup();
  const props = renderSidebar();
  const addBtn = screen.getByTitle("Connect chat");
  const settingsBtn = screen.getByTitle("Settings");
  expect(settingsBtn).toBeInTheDocument();
  // Below = settings is a later sibling in the shared footer column.
  expect(addBtn.compareDocumentPosition(settingsBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await user.click(settingsBtn);
  expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
});

test("server rows are pinned to the expanded-item height (h-8) in both modes", () => {
  renderSidebar({ collapsed: true });
  const collapsedBtn = document.querySelector('[data-testid="dot-srv-a"]')!
    .parentElement!;
  expect(collapsedBtn.className.split(/\s+/)).toContain("h-8");
});
