/* Test helper only. A fake supabase-js client: every chained call is recorded,
 * awaiting the chain yields the configured result for that table. */
type Result = { data?: unknown; error?: unknown };
export type Call = { table: string; ops: [string, unknown[]][] };

export function fakeSupabase(results: Record<string, Result | Result[]> = {}) {
  const calls: Call[] = [];
  const used: Record<string, number> = {};
  const from = (table: string) => {
    const call: Call = { table, ops: [] };
    calls.push(call);
    const n = used[table] ?? 0;
    used[table] = n + 1;
    const cfg = results[table];
    const result: Result = Array.isArray(cfg)
      ? (cfg[Math.min(n, cfg.length - 1)] ?? { data: null, error: null })
      : (cfg ?? { data: null, error: null });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === "then") {
            return (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
              Promise.resolve({ data: null, error: null, ...result }).then(ok, err);
          }
          return (...args: unknown[]) => {
            call.ops.push([String(prop), args]);
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { from, calls };
}
