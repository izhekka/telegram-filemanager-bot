import { afterEach, beforeEach, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  // A thenable, chainable stand-in for the supabase-js query builder.
  const state: { result: { data: unknown[]; error: unknown } } = {
    result: { data: [], error: null },
  };
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn(() => chain);
  chain.order = vi.fn(() => chain);
  chain.then = (onOk: (v: unknown) => unknown, onErr: (e: unknown) => unknown) =>
    Promise.resolve(state.result).then(onOk, onErr);
  const from = vi.fn(() => chain);
  return { chain, state, from };
});

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from }),
}));

import { GET } from "./route";

const KEY = "key123";
const group = {
  id: -1001234567890,
  parent_id: 0,
  name: "Design Team",
  created_at: "2026-12-05T18:03:12.400Z",
  updated_at: "2026-12-05T18:03:12.400Z",
};
const topic = {
  id: 42,
  parent_id: -1001234567890,
  name: null,
  created_at: "2026-12-05T18:03:12.400Z",
  updated_at: "2026-12-05T18:03:12.400Z",
};

function get(auth: string | null = `Bearer ${KEY}`) {
  const headers: Record<string, string> = {};
  if (auth !== null) headers.authorization = auth;
  return GET(new Request("http://localhost/api/chats", { headers }));
}

beforeEach(() => {
  vi.stubEnv("DESKTOP_API_KEY", KEY);
  vi.clearAllMocks();
  mocks.state.result = { data: [], error: null };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("401 without bearer; zero supabase calls", async () => {
  const res = await get(null);
  expect(res.status).toBe(401);
  expect(mocks.chain.select).not.toHaveBeenCalled();
});

test("200 with group and topic rows, parent-ordered", async () => {
  mocks.state.result = { data: [group, topic], error: null };
  const res = await get();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body).toEqual({ data: [group, topic] });
  expect(body.data[1].name).toBeNull();
});

test("rows are ordered by parent_id then id", async () => {
  await get();
  expect(mocks.from).toHaveBeenCalledWith("chats");
  expect(mocks.chain.order).toHaveBeenCalledWith("parent_id", { ascending: true });
  expect(mocks.chain.order).toHaveBeenCalledWith("id", { ascending: true });
});

test("supabase error: 500 internal, Catalog unavailable", async () => {
  mocks.state.result = { data: [], error: new Error("boom") };
  const res = await get();
  expect(res.status).toBe(500);
  expect((await res.json()).error).toEqual({
    code: "internal",
    message: "Catalog unavailable",
  });
});
