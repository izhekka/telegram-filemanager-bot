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

export function verifyBearerToken(header: string | null, expected: string): boolean {
  if (header === null) return false;
  const candidate = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : header;
  return safeEqual(candidate, expected);
}

/** Comma-separated chat ids -> Set<number>. Unset/empty -> empty set (ingest nothing). */
export function parseTeamChatIds(raw: string | undefined): Set<number> {
  if (!raw) return new Set();
  const ids = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => /^-?\d+$/.test(part))
    .map((part) => Number(part));
  return new Set(ids);
}
