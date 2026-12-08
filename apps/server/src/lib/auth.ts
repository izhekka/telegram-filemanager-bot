import { createHash, timingSafeEqual } from "crypto";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function timingSafeStringEqual(actual: string, expected: string): boolean {
  if (expected === "") return false;
  const actualDigest = Buffer.from(sha256Hex(actual), "hex");
  const expectedDigest = Buffer.from(sha256Hex(expected), "hex");
  return timingSafeEqual(actualDigest, expectedDigest);
}

export function verifyTelegramSecret(
  header: string | null,
  expected: string,
): boolean {
  if (header === null) return false;
  return timingSafeStringEqual(header, expected);
}

export function verifyBearerToken(
  header: string | null,
  expected: string,
): boolean {
  if (header === null) return false;
  if (!header.startsWith("Bearer ")) return false;
  return timingSafeStringEqual(header.slice("Bearer ".length), expected);
}

export function parseTeamChatIds(raw: string | undefined): Set<number> {
  const chatIds = new Set<number>();
  if (raw === undefined || raw === "") return chatIds;
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!/^-?\d+$/.test(trimmed)) continue;
    chatIds.add(Number(trimmed));
  }
  return chatIds;
}
