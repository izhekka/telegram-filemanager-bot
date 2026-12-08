import { speedEta } from "./format";

test("speedEta_computes_from_elapsed", () => {
  expect(speedEta(1000, 5000, 50000)).toEqual({ bps: 5000, etaSec: 9 });
  expect(speedEta(0, 0, 100)).toEqual({ bps: 0, etaSec: null });
});
