import { createHash, timingSafeEqual } from "node:crypto";

/** Timing-safe equality via sha256 digests (equal length for timingSafeEqual). */
function safeEqual(candidate: string, expected: string): boolean {
  if (expected.length === 0) return false; // unset expected secret => never accept
  const hc = createHash("sha256").update(candidate, "utf8").digest();
  const he = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(hc, he);
}

export function verifyTelegramSecret(header: string | null, expected: string): boolean {
  return header !== null && safeEqual(header, expected);
}
