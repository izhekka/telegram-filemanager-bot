import { COLUMNS, clampWidth, columnWidth } from "./tableColumns";

test("defaults: name widest; size and date narrow", () => {
  const w = (k: string) => COLUMNS.find((c) => c.key === k)!.width;
  expect(w("name")).toBeGreaterThan(w("user"));
  expect(w("name")).toBeGreaterThan(w("size"));
  expect(w("size")).toBeLessThanOrEqual(90);
  expect(w("date")).toBeLessThanOrEqual(110);
});

test("clampWidth enforces the minimum; columnWidth falls back to default", () => {
  const c = COLUMNS[2];
  expect(clampWidth(c, 1)).toBe(c.min);
  expect(clampWidth(c, 123.4)).toBe(123);
  expect(columnWidth({}, c)).toBe(c.width);
  expect(columnWidth({ [c.key]: 5 }, c)).toBe(c.min);
});
