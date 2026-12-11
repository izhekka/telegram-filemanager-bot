import { beforeEach, vi } from "vitest";
import { fakeSupabase } from "./test-supabase";
import { hashToken } from "./login-code";

const mocks = vi.hoisted(() => ({
  db: null as unknown,
  sendMessage: vi.fn(),
  isChatAdmin: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => mocks.db }));
vi.mock("@/lib/bot-api", () => ({
  sendMessage: mocks.sendMessage,
  isChatAdmin: mocks.isChatAdmin,
}));

import { handleCommand, issueCode, purgeChat, redeemCode } from "./chat-login";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = fakeSupabase();
});

const cmd = (over: Record<string, unknown> = {}) =>
  ({ name: "login", chatId: -1001, fromId: 7, anonymousAdmin: false, ...over }) as never;

test("issueCode upserts one code per chat with a 2-minute expiry", async () => {
  const fake = fakeSupabase({ login_codes: { error: null } });
  mocks.db = fake;
  const before = Date.now();
  const code = await issueCode(-1001);
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  const [op, args] = fake.calls[0].ops[0];
  expect(op).toBe("upsert");
  const row = args[0] as { code: string; chat_id: number; expires_at: string };
  expect(row.code).toBe(code);
  expect(row.chat_id).toBe(-1001);
  expect(Date.parse(row.expires_at) - before).toBeGreaterThan(119_000);
  expect(Date.parse(row.expires_at) - before).toBeLessThanOrEqual(121_000);
  expect(args[1]).toEqual({ onConflict: "chat_id" });
});

test("issueCode retries a code collision, gives up on other errors", async () => {
  mocks.db = fakeSupabase({
    login_codes: [{ error: { code: "23505", message: "dup" } }, { error: null }],
  });
  expect(await issueCode(-1001)).not.toBeNull();
  mocks.db = fakeSupabase({ login_codes: { error: { code: "XX", message: "boom" } } });
  expect(await issueCode(-1001)).toBeNull();
});

test("redeemCode: valid code is deleted (single use) and a hashed token is stored", async () => {
  const fake = fakeSupabase({
    login_codes: { data: { chat_id: -1001 } },
    chats: { data: { name: "Design Team" } },
    access_tokens: { error: null },
  });
  mocks.db = fake;
  const res = await redeemCode("abc-def");
  expect(res).not.toBeNull();
  expect(res!.chat).toEqual({ id: -1001, title: "Design Team" });
  const del = fake.calls.find((c) => c.table === "login_codes")!;
  expect(del.ops.map((o) => o[0])).toEqual(["delete", "eq", "gt", "select", "maybeSingle"]);
  expect(del.ops[1][1]).toEqual(["code", "ABCDEF"]);
  const ins = fake.calls.find((c) => c.table === "access_tokens")!;
  expect(ins.ops[0][0]).toBe("insert");
  expect((ins.ops[0][1][0] as { token_hash: string }).token_hash).toBe(hashToken(res!.token));
});

test("redeemCode: falls back to the chat id as title", async () => {
  mocks.db = fakeSupabase({
    login_codes: { data: { chat_id: -1001 } },
    chats: { data: null },
    access_tokens: { error: null },
  });
  expect((await redeemCode("ABCDEF"))!.chat.title).toBe("-1001");
});

test("redeemCode: bad format, unknown/expired/used code: null, no token inserted", async () => {
  const fake = fakeSupabase({ login_codes: { data: null } });
  mocks.db = fake;
  expect(await redeemCode("nope")).toBeNull();
  expect(fake.calls).toHaveLength(0); // bad format never touches the DB
  expect(await redeemCode("ABCDEF")).toBeNull();
  expect(fake.calls.some((c) => c.table === "access_tokens")).toBe(false);
});

test("/login by an admin: code posted in the same topic", async () => {
  mocks.isChatAdmin.mockResolvedValue(true);
  mocks.db = fakeSupabase({ login_codes: { error: null } });
  await handleCommand(cmd({ threadId: 5 }));
  const [chatId, text, thread] = mocks.sendMessage.mock.calls[0];
  expect(chatId).toBe(-1001);
  expect(text).toMatch(/^Login code: [A-Z2-9]{3}-[A-Z2-9]{3} \(valid 2 min\)$/);
  expect(thread).toBe(5);
});

test("/login by a non-admin: refused, no code stored", async () => {
  mocks.isChatAdmin.mockResolvedValue(false);
  const fake = fakeSupabase();
  mocks.db = fake;
  await handleCommand(cmd());
  expect(mocks.sendMessage.mock.calls[0][1]).toBe("Admins only.");
  expect(fake.calls).toHaveLength(0);
});

test("anonymous admin skips the getChatMember check", async () => {
  mocks.db = fakeSupabase({ login_codes: { error: null } });
  await handleCommand(cmd({ anonymousAdmin: true, fromId: undefined }));
  expect(mocks.isChatAdmin).not.toHaveBeenCalled();
  expect(mocks.sendMessage.mock.calls[0][1]).toMatch(/^Login code:/);
});

test("/login in a private chat: told to use a group", async () => {
  await handleCommand(cmd({ chatId: 123 }));
  expect(mocks.sendMessage.mock.calls[0][1]).toBe("Use this command in a group.");
  expect(mocks.isChatAdmin).not.toHaveBeenCalled();
});

test("/logout by an admin deletes the chat's tokens", async () => {
  mocks.isChatAdmin.mockResolvedValue(true);
  const fake = fakeSupabase({ access_tokens: { error: null } });
  mocks.db = fake;
  await handleCommand(cmd({ name: "logout" }));
  expect(fake.calls[0].table).toBe("access_tokens");
  expect(fake.calls[0].ops).toEqual([["delete", []], ["eq", ["chat_id", -1001]]]);
  expect(mocks.sendMessage.mock.calls[0][1]).toBe("Logged out all apps.");
});

test("purgeChat clears tokens, codes, media and structure of that chat", async () => {
  const fake = fakeSupabase();
  mocks.db = fake;
  await purgeChat(-1001);
  expect(fake.calls.map((c) => c.table)).toEqual([
    "access_tokens",
    "login_codes",
    "media_files",
    "chats",
  ]);
  const chats = fake.calls.find((c) => c.table === "chats")!;
  expect(chats.ops).toContainEqual(["or", ["id.eq.-1001,parent_id.eq.-1001"]]);
});
