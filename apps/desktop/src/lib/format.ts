export function formatBytes(n: number | null): string {
  if (n === null || n <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function speedEta(
  elapsedMs: number,
  bytes: number,
  total: number,
): { bps: number; etaSec: number | null } {
  if (elapsedMs <= 0 || bytes <= 0) return { bps: 0, etaSec: null };
  const bps = Math.round((bytes / elapsedMs) * 1000);
  const remaining = Math.max(total - bytes, 0);
  return { bps, etaSec: bps > 0 ? Math.ceil(remaining / bps) : null };
}
