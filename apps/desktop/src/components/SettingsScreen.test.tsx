import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import SettingsScreen from "./SettingsScreen";

const ALL = ["photo", "document", "video", "audio", "voice", "video_note", "animation", "sticker", "link"];

test("renders the General tab, the Content types group, and one checkbox per type", () => {
  render(<SettingsScreen visibleTypes={ALL} onToggleType={vi.fn()} onClose={vi.fn()} />);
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
      onClose={vi.fn()}
    />,
  );
  const sticker = screen.getByRole("checkbox", { name: "Sticker" });
  expect(sticker).not.toBeChecked();
  await user.click(sticker);
  expect(onToggleType).toHaveBeenCalledTimes(1);
  expect(onToggleType).toHaveBeenCalledWith("sticker");
  rerender(
    <SettingsScreen visibleTypes={ALL} onToggleType={onToggleType} onClose={vi.fn()} />,
  );
  expect(screen.getByRole("checkbox", { name: "Sticker" })).toBeChecked();
});

test("back closes settings", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<SettingsScreen visibleTypes={ALL} onToggleType={vi.fn()} onClose={onClose} />);
  await user.click(screen.getByTitle("Back"));
  expect(onClose).toHaveBeenCalledTimes(1);
});
