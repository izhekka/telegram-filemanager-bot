import { render, screen } from "@testing-library/react";
import DownloadsAside from "./DownloadsAside";

test("when open, both sections render as separate bordered islands", () => {
  render(
    <DownloadsAside
      open={true}
      width={320}
      preview={<span>preview content</span>}
      downloads={<span>queue content</span>}
    />,
  );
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
  render(
    <DownloadsAside
      open={false}
      width={320}
      preview={<span>preview content</span>}
      downloads={<span>queue content</span>}
    />,
  );
  // Same not-unmounted rule as before the split: closing is a slide, not a
  // teardown (queue state survives a toggle round-trip).
  expect(screen.getByText("preview content")).toBeInTheDocument();
  const aside = screen.getByText("preview content").closest("aside")!;
  expect(aside.style.width).toBe("0px");
  expect(aside.className).toContain("overflow-hidden");
  expect(aside.className).toContain("transition-[width]");
});
