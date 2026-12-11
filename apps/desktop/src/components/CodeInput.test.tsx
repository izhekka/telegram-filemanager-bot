import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import CodeInput from "./CodeInput";

const boxes = () => screen.getAllByRole("textbox") as HTMLInputElement[];

test("renders six boxes with a dash between 3 and 3", () => {
  render(<CodeInput onChange={vi.fn()} />);
  expect(boxes()).toHaveLength(6);
  expect(screen.getByText("–")).toBeInTheDocument();
});

test("typing uppercases and moves focus to the next box", async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(<CodeInput onChange={onChange} />);
  await user.click(boxes()[0]);
  await user.keyboard("ab3");
  expect(boxes().map((b) => b.value).join("")).toBe("AB3");
  expect(boxes()[3]).toHaveFocus();
  expect(onChange).toHaveBeenLastCalledWith("AB3");
});

test("pasting a full code fills every box", async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(<CodeInput onChange={onChange} />);
  await user.click(boxes()[0]);
  await user.paste("abc-d4f");
  expect(boxes().map((b) => b.value).join("")).toBe("ABCD4F");
  expect(onChange).toHaveBeenLastCalledWith("ABCD4F");
});

test("backspace in an empty box goes back and clears the previous one", async () => {
  const user = userEvent.setup();
  render(<CodeInput onChange={vi.fn()} />);
  await user.click(boxes()[0]);
  await user.keyboard("AB");
  expect(boxes()[2]).toHaveFocus();
  await user.keyboard("{Backspace}");
  expect(boxes()[1]).toHaveFocus();
  expect(boxes()[1].value).toBe("");
});
