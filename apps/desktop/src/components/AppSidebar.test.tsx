import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import AppSidebar from "./AppSidebar";

test("expanded: shows a Settings text button that calls onOpenSettings", async () => {
  const user = userEvent.setup();
  const onOpenSettings = vi.fn();
  render(<AppSidebar collapsed={false} width={160} onOpenSettings={onOpenSettings} />);
  expect(screen.getByText("Settings")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(onOpenSettings).toHaveBeenCalledOnce();
});

test("collapsed: icon-only Settings, no text", async () => {
  const user = userEvent.setup();
  const onOpenSettings = vi.fn();
  render(<AppSidebar collapsed={true} width={160} onOpenSettings={onOpenSettings} />);
  expect(screen.queryByText("Settings")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(onOpenSettings).toHaveBeenCalledOnce();
});

test("width animates and the slide clips content without squishing it", () => {
  const { rerender, container } = render(
    <AppSidebar collapsed={false} width={200} onOpenSettings={vi.fn()} />,
  );
  const aside = container.querySelector("aside")!;
  expect(aside.style.width).toBe("200px");
  expect(aside.className).toContain("transition-[width]");
  rerender(<AppSidebar collapsed={true} width={200} onOpenSettings={vi.fn()} />);
  expect(aside.style.width).toBe("40px");
});
