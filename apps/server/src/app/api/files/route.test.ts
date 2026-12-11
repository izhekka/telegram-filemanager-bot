import { afterEach, beforeEach, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  // A thenable, chainable stand-in for the supabase-js query builder.
  const state: { result: { data: unknown[]; error: unknown; count: number | null } } = {
    result: { data: [], error: null, count: 0 },
  };
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn(() => chain);
  chain.or = vi.fn(() => chain);
  chain.eq = vi.fn(() => chain);
  chain.in = vi.fn(() => chain);
  chain.order = vi.fn(() => chain);
  chain.range = vi.fn(() => chain);
  chain.then = (onOk: (v: unknown) => unknown, onErr: (e: unknown) => unknown) =>
    Promise.resolve(state.result).then(onOk, onErr);
  const from = vi.fn(() => chain);
  return { chain, state, from };
});

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from }),
}));

const auth = vi.hoisted(() => ({ authenticate: vi.fn() }));
vi.mock("@/lib/tokens", () => ({ authenticate: auth.authenticate }));
const CHAT = -1001234567890;

import { GET } from "./route";

const KEY = "key123";
const row = {
  id: "0a1b2c3d-0000-4000-8000-000000000000",
  chat_id: -1001234567890,
  message_id: 4821,
  message_thread_id: null,
  media_type: "video",
  file_unique_id: "AQADUp8AAavI0Us",
  file_name: "design-review-12.mp4",
  mime_type: "video/mp4",
  file_size: 486400000,
  media_group_id: "1327481290123",
  sender_user_id: 987654321,
  sender_name: "Yauheni",
  caption: "Final cut — v2",
  message_date: "2026-12-05T18:03:11.000Z",
  created_at: "2026-12-05T18:03:12.400Z",
  updated_at: "2026-12-05T18:03:12.400Z",
};

function get(query = "", auth: string | null = `Bearer ${KEY}`) {
  const headers: Record<string, string> = {};
  if (auth !== null) headers.authorization = auth;
  return GET(new Request(`http://localhost/api/files${query}`, { headers }));
}

beforeEach(() => {
  auth.authenticate.mockImplementation(async (req: Request) =>
    req.headers.get("authorization") ? { chatId: CHAT } : null,
  );
  vi.clearAllMocks();
  mocks.state.result = { data: [], error: null, count: 0 };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("401 without bearer; zero supabase calls", async () => {
  const res = await get("", null);
  expect(res.status).toBe(401);
  expect(mocks.chain.select).not.toHaveBeenCalled();
});

test("400 invalid_query for bad params", async () => {
  for (const q of ["?media_type=bogus", "?limit=abc", "?offset=-1"]) {
    const res = await get(q);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_query");
  }
});

test("limit 500 clamps to 100", async () => {
  mocks.state.result = { data: [], error: null, count: 0 };
  const res = await get("?limit=500");
  expect(mocks.chain.range).toHaveBeenCalledWith(0, 99);
  const body = await res.json();
  expect(body.pagination.limit).toBe(100);
});

test("200 with rows and exact total", async () => {
  mocks.state.result = { data: [row, { ...row, id: "2", message_id: 2 }], error: null, count: 1337 };
  const res = await get();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.data).toHaveLength(2);
  expect(body.pagination.total).toBe(1337);
  expect(body.data[0].file_name).toBe("design-review-12.mp4");
});

test("q builds the ilike or-filter", async () => {
  await get("?q=review");
  expect(mocks.chain.or).toHaveBeenCalledWith(
    "file_name.ilike.%review%,caption.ilike.%review%",
  );
});

test("media_type filter reaches .eq", async () => {
  await get("?media_type=video");
  expect(mocks.chain.eq).toHaveBeenCalledWith("media_type", "video");
});

test("types filter reaches .in", async () => {
  await get("?types=video,link");
  expect(mocks.chain.in).toHaveBeenCalledWith("media_type", ["video", "link"]);
});

test("types rejects unknown or empty values", async () => {
  for (const q of ["?types=bogus", "?types=video,bogus", "?types=", "?types= , ,"]) {
    const res = await get(q);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_query");
  }
});

test("types absent leaves the query unchanged", async () => {
  await get("?media_type=video");
  expect(mocks.chain.in).not.toHaveBeenCalled();
});

test("types dedupes and trims", async () => {
  await get("?types= video, video ,link");
  expect(mocks.chain.in).toHaveBeenCalledWith("media_type", ["video", "link"]);
});

test("always filters to the token's chat, ignoring a chat_id query param", async () => {
  await get("?chat_id=-999");
  expect(mocks.chain.eq).toHaveBeenCalledWith("chat_id", CHAT);
  expect(mocks.chain.eq).not.toHaveBeenCalledWith("chat_id", -999);
});
