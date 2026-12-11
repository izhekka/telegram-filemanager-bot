import {
  CODE_TTL_MS,
  formatCode,
  generateCode,
  generateToken,
  hashToken,
  normalizeCode,
} from "./login-code";

test("codes are 6 chars from the safe alphabet", () => {
  for (let i = 0; i < 200; i++) {
    expect(generateCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  }
});

test("ttl is 2 minutes", () => {
  expect(CODE_TTL_MS).toBe(120_000);
});

test("normalize is case-insensitive and ignores dash and spaces", () => {
  expect(normalizeCode("abc-def")).toBe("ABCDEF");
  expect(normalizeCode(" a b c d e f ")).toBe("ABCDEF");
});

test("normalize rejects wrong length or ambiguous characters", () => {
  expect(normalizeCode("ABCDE")).toBeNull();
  expect(normalizeCode("ABCDEFG")).toBeNull();
  expect(normalizeCode("ABC-DE0")).toBeNull(); // 0 is not in the alphabet
  expect(normalizeCode("")).toBeNull();
});

test("format inserts the dash", () => {
  expect(formatCode("ABCDEF")).toBe("ABC-DEF");
});

test("tokens are long, unique, url-safe; hash is stable sha256 hex", () => {
  const a = generateToken();
  const b = generateToken();
  expect(a).not.toBe(b);
  expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(hashToken("x")).toBe(hashToken("x"));
  expect(hashToken("x")).toMatch(/^[0-9a-f]{64}$/);
  expect(hashToken("x")).not.toBe(hashToken("y"));
});
