import { verifyTelegramSecret } from "./auth";

test("accepts the correct secret", () => {
  expect(verifyTelegramSecret("s3cret".repeat(6), "s3cret".repeat(6))).toBe(true);
});

test("rejects a wrong secret, a missing header, and an empty expected value", () => {
  expect(verifyTelegramSecret("wrong", "s3cret".repeat(6))).toBe(false);
  expect(verifyTelegramSecret(null, "s3cret".repeat(6))).toBe(false);
  expect(verifyTelegramSecret("anything", "")).toBe(false);
});
