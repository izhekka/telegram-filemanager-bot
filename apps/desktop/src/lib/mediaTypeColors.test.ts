import { MEDIA_TYPES } from "@tgarchive/shared";
import { MEDIA_TYPE_DOTS } from "./mediaTypeColors";

test("every MEDIA_TYPES entry has a bg- dot class", () => {
  expect(
    MEDIA_TYPES.every(
      (t) => t in MEDIA_TYPE_DOTS && MEDIA_TYPE_DOTS[t].startsWith("bg-"),
    ),
  ).toBe(true);
});

test("photo maps to emerald", () => {
  expect(MEDIA_TYPE_DOTS.photo).toBe("bg-emerald-400");
});
