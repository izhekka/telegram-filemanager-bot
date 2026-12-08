import { parseTeamChatIds, verifyBearerToken, verifyTelegramSecret } from "./auth";

test("accepts the correct secret", () => {
  expect(verifyTelegramSecret("s3cret".repeat(6), "s3cret".repeat(6))).toBe(true);
});

test("rejects a wrong secret, a missing header, and an empty expected value", () => {
  expect(verifyTelegramSecret("wrong", "s3cret".repeat(6))).toBe(false);
  expect(verifyTelegramSecret(null, "s3cret".repeat(6))).toBe(false);
  expect(verifyTelegramSecret("anything", "")).toBe(false);
});

test("bearer checks strip the prefix and behave the same", () => {
  expect(verifyBearerToken("Bearer key123", "key123")).toBe(true);
  expect(verifyBearerToken("Bearer nope", "key123")).toBe(false);
  expect(verifyBearerToken(null, "key123")).toBe(false);
  expect(verifyBearerToken("Bearer x", "")).toBe(false);
});

test("parseTeamChatIds fails closed", () => {
  expect(parseTeamChatIds(undefined).size).toBe(0);
  expect(parseTeamChatIds("").size).toBe(0);
  expect(parseTeamChatIds("-1001234567890, -42").has(-1001234567890)).toBe(true);
  expect(parseTeamChatIds("-1001234567890, -42").has(-42)).toBe(true);
});
