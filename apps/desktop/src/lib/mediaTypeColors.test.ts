import { MEDIA_TYPES } from "@tgarchive/shared";
import { MEDIA_TYPE_DOTS, mediaTypeDotClass } from "./mediaTypeColors";

test("every MEDIA_TYPES entry has a bg- dot class", () => {
  expect(
    MEDIA_TYPES.every(
      (t) => t in MEDIA_TYPE_DOTS && MEDIA_TYPE_DOTS[t].startsWith("bg-"),
    ),
  ).toBe(true);
});

test("photo maps to its dot token", () => {
  expect(MEDIA_TYPE_DOTS.photo).toBe("bg-dot-photo");
});

test("link maps to its dot token", () => {
  expect(MEDIA_TYPE_DOTS.link).toBe("bg-dot-link");
  expect(mediaTypeDotClass("link")).toBe("bg-dot-link");
});

test("unknown media type falls back to the neutral dot", () => {
  expect(mediaTypeDotClass("holographic")).toBe("bg-dot-other");
});
