import { vi } from "vitest";
import { fakeSupabase } from "./test-supabase";
import { hashToken } from "./login-code";

const mocks = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => mocks.db }));

import { authenticate } from "./tokens";

const req = (auth?: string) =>
  new Request("http://localhost/x", { headers: auth ? { authorization: auth } : {} });

test("no header or wrong scheme: null, no DB call", async () => {
  const fake = fakeSupabase();
  mocks.db = fake;
  expect(await authenticate(req())).toBeNull();
  expect(await authenticate(req("Basic abc"))).toBeNull();
  expect(await authenticate(req("Bearer "))).toBeNull();
  expect(fake.calls).toHaveLength(0);
});

test("known token: returns its chat id, looked up by hash", async () => {
  const fake = fakeSupabase({ access_tokens: { data: { chat_id: -1001 } } });
  mocks.db = fake;
  expect(await authenticate(req("Bearer tok123"))).toEqual({ chatId: -1001 });
  expect(fake.calls[0].table).toBe("access_tokens");
  expect(fake.calls[0].ops).toContainEqual(["eq", ["token_hash", hashToken("tok123")]]);
});

test("unknown token or DB error: null", async () => {
  mocks.db = fakeSupabase({ access_tokens: { data: null } });
  expect(await authenticate(req("Bearer nope"))).toBeNull();
  mocks.db = fakeSupabase({ access_tokens: { error: new Error("boom") } });
  expect(await authenticate(req("Bearer x"))).toBeNull();
});
