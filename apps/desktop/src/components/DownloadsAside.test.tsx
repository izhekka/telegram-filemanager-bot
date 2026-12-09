import { render, screen } from "@testing-library/react";
import DownloadsAside from "./DownloadsAside";

test("children stay mounted when the panel is closed (slides to w-0, not unmounted)", () => {
  render(
    <DownloadsAside open={false} width={320}>
      <span>panel content</span>
    </DownloadsAside>,
  );
  expect(screen.getByText("panel content")).toBeInTheDocument();
  const aside = screen.getByText("panel content").closest("aside")!;
  expect(aside.style.width).toBe("0px");
  expect(aside.className).toContain("overflow-hidden");
  expect(aside.className).toContain("transition-[width]");
});

test("when open the aside is a rounded dark card at the given width", () => {
  render(
    <DownloadsAside open={true} width={360}>
      <span>panel content</span>
    </DownloadsAside>,
  );
  const aside = screen.getByText("panel content").closest("aside")!;
  expect(aside.style.width).toBe("360px");
  expect(aside.className).toContain("rounded-[10px]");
  expect(aside.className).toContain("bg-card");
});
