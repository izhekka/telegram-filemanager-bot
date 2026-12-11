import { beforeEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({ redeemCode: vi.fn() }));
vi.mock("@/lib/chat-login", () => ({ redeemCode: mocks.redeemCode }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => mocks.redeemCode.mockReset());

test("valid code: 200 with token and chat", async () => {
  mocks.redeemCode.mockResolvedValue({ token: "tok", chat: { id: -1001, title: "Team" } });
  const res = await post({ code: "abc-def" });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ token: "tok", chat: { id: -1001, title: "Team" } });
  expect(mocks.redeemCode).toHaveBeenCalledWith("abc-def");
});

test("wrong or expired code: 401 invalid_code", async () => {
  mocks.redeemCode.mockResolvedValue(null);
  const res = await post({ code: "ZZZ-ZZZ" });
  expect(res.status).toBe(401);
  expect((await res.json()).error.code).toBe("invalid_code");
});

test("bad body: 400 invalid_query, code never checked", async () => {
  for (const body of ["not json", {}, { code: "" }, { code: 5 }]) {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_query");
  }
  expect(mocks.redeemCode).not.toHaveBeenCalled();
});
