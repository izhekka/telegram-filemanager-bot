import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import TopicSections, { sectionKey } from "./TopicSections";
import { makeRow } from "../testing/makeRow";

const table = {
  widths: {},
  sort: null,
  onSort: vi.fn(),
  onResize: vi.fn(),
  onDownload: vi.fn(),
  selectedUniqueId: null,
  onSelect: vi.fn(),
};
const sections = [
  { id: "general", threadId: null, rows: [makeRow({ file_name: "g.jpg", file_unique_id: "g", id: "1" })] },
  { id: "7", threadId: 7, rows: [makeRow({ file_name: "t.jpg", file_unique_id: "t", id: "2" })] },
  { id: "9", threadId: 9, rows: [makeRow({ file_name: "u.jpg", file_unique_id: "u", id: "3" })] },
];
const renderSections = (collapsed: string[] = [], onCollapsedChange = vi.fn()) =>
  render(
    <TopicSections
      chatId={1}
      sections={sections}
      topicNames={new Map([[7, "Releases"]])}
      collapsed={collapsed}
      onCollapsedChange={onCollapsedChange}
      table={table}
    />,
  );

test("sections are named General / topic name / Topic <id>, all open by default", () => {
  renderSections();
  for (const n of ["General", "Releases", "Topic 9"]) {
    expect(screen.getByText(n)).toBeInTheDocument();
  }
  for (const f of ["g.jpg", "t.jpg", "u.jpg"]) expect(screen.getByText(f)).toBeVisible();
});

test("a collapsed section hides its table; other sections stay open", () => {
  renderSections([sectionKey(1, "7")]);
  // Base UI unmounts closed panels.
  expect(screen.queryByText("t.jpg")).not.toBeInTheDocument();
  expect(screen.getByText("g.jpg")).toBeVisible();
});

test("toggling a section reports the new collapsed list", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  renderSections([], onChange);
  await user.click(screen.getByRole("button", { name: /Releases/ }));
  expect(onChange).toHaveBeenLastCalledWith([sectionKey(1, "7")]);
});
