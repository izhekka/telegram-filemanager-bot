import { fireEvent, render, screen } from "@testing-library/react";
import { vi } from "vitest";
import DownloadsAside from "./DownloadsAside";

function renderAside(
  props: Partial<Parameters<typeof DownloadsAside>[0]> = {},
  preview = <span>preview content</span>,
  downloads = <span>queue content</span>,
) {
  return render(
    <DownloadsAside
      open={true}
      width={320}
      previewHeight={null}
      onPreviewHeightChange={vi.fn()}
      preview={preview}
      downloads={downloads}
      {...props}
    />,
  );
}

test("when open, both sections render as separate bordered islands", () => {
  renderAside();
  expect(screen.getByText("Preview")).toBeInTheDocument();
  expect(screen.getByText("Downloads")).toBeInTheDocument();
  expect(screen.getByText("preview content")).toBeInTheDocument();
  expect(screen.getByText("queue content")).toBeInTheDocument();
  const aside = screen.getByText("preview content").closest("aside")!;
  expect(aside.style.width).toBe("320px");
  expect(aside.className).toContain("rounded-lg");
  // Owner ruling: two separate islands — each a bordered rounded card;
  // the Downloads island stretches to the window bottom.
  for (const content of ["preview content", "queue content"]) {
    const island = screen.getByText(content).closest("section")!;
    expect(island.className).toContain("rounded-lg");
    expect(island.className).toContain("border");
    expect(island.className).toContain("bg-card");
  }
  expect(
    screen.getByText("queue content").closest("section")!.className,
  ).toContain("flex-1");
  expect(
    screen.getByText("preview content").closest("section")!.className,
  ).not.toContain("flex-1");
});

test("closed slides to width 0 (whole panel hides — owner pick C), sections stay mounted", () => {
  renderAside({ open: false });
  // Same not-unmounted rule as before the split: closing is a slide, not a
  // teardown (queue state survives a toggle round-trip).
  expect(screen.getByText("preview content")).toBeInTheDocument();
  const aside = screen.getByText("preview content").closest("aside")!;
  expect(aside.style.width).toBe("0px");
  expect(aside.className).toContain("overflow-hidden");
  expect(aside.className).toContain("transition-[width]");
});

test("preview island height: 50% default, persisted px otherwise", () => {
  const { rerender } = renderAside(
    { previewHeight: null },
    <span>p</span>,
    <span>d</span>,
  );
  const previewIsland = screen.getByText("p").closest("section")!;
  expect(previewIsland.style.height).toBe("50%");
  rerender(
    <DownloadsAside
      open={true}
      width={320}
      previewHeight={420}
      onPreviewHeightChange={vi.fn()}
      preview={<span>p</span>}
      downloads={<span>d</span>}
    />,
  );
  expect(screen.getByText("p").closest("section")!.style.height).toBe("420px");
});

test("divider drag: down grows the preview, clamped to both minimums", () => {
  const onPreviewHeightChange = vi.fn();
  renderAside({ onPreviewHeightChange }, <span>p</span>, <span>d</span>);
  const aside = screen.getByText("p").closest("aside")!;
  // jsdom reports clientHeight 0; stub a real 800px pane so both clamp
  // sides and the drag direction are exercised.
  Object.defineProperty(aside, "clientHeight", { value: 800 });
  const divider = screen.getByRole("separator", { name: "Resize preview split" });
  // Drag down 50px: the preview grows (owner ruling — the divider is the
  // preview island's bottom edge, so dragging it down extends the island).
  fireEvent.pointerDown(divider, { clientY: 0, button: 0 });
  fireEvent.pointerMove(window, { clientY: 50 });
  expect(onPreviewHeightChange).toHaveBeenLastCalledWith(450);
  // Hard down: clamped to pane − downloads min − divider (800 − 100 − 4).
  fireEvent.pointerMove(window, { clientY: 600 });
  expect(onPreviewHeightChange).toHaveBeenLastCalledWith(696);
  fireEvent.pointerUp(window);
  // Hard up from a fresh drag: clamped to the preview minimum.
  fireEvent.pointerDown(divider, { clientY: 0, button: 0 });
  fireEvent.pointerMove(window, { clientY: -600 });
  expect(onPreviewHeightChange).toHaveBeenLastCalledWith(420);
  fireEvent.pointerUp(window);
});
