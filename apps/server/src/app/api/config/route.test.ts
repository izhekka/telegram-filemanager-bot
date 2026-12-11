import { afterEach, beforeEach, test, vi } from "vitest";

const auth = vi.hoisted(() => ({ authenticate: vi.fn() }));
vi.mock("@/lib/tokens", () => ({ authenticate: auth.authenticate }));
const CHAT = -1001234567890;

import { GET } from "./route";

const KEY = "key123";

function get(auth: string | null = `Bearer ${KEY}`) {
  const headers: Record<string, string> = {};
  if (auth !== null) headers.authorization = auth;
  return GET(new Request("http://localhost/api/config", { headers }));
}

beforeEach(() => {
  auth.authenticate.mockImplementation(async (req: Request) =>
    req.headers.get("authorization") ? { chatId: CHAT } : null,
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("401 without bearer", async () => {
  const res = await get(null);
  expect(res.status).toBe(401);
  expect((await res.json()).error.code).toBe("unauthorized");
});

test("500 config_missing when any env var is absent", async () => {
  const res = await get();
  expect(res.status).toBe(500);
  expect((await res.json()).error.code).toBe("config_missing");
});

test("200 returns the four fields with numeric api_id", async () => {
  vi.stubEnv("TELEGRAM_API_ID", "123456");
  vi.stubEnv("TELEGRAM_API_HASH", "a".repeat(32));
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:abc");
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "s".repeat(32));
  const res = await get();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.api_id).toBe(123456);
  expect(typeof body.api_id).toBe("number");
  expect(body.api_hash).toBe("a".repeat(32));
  expect(body.bot_token).toBe("1:abc");
  expect(body.webhook_secret).toBe("s".repeat(32));
});
