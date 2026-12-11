import { afterEach, beforeEach, vi } from "vitest";
import { isChatAdmin, sendMessage } from "./bot-api";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "BOT:TOKEN");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

test("isChatAdmin: creator and administrator are admins", async () => {
  fetchMock.mockResolvedValueOnce(json({ result: { status: "administrator" } }));
  expect(await isChatAdmin(-1001, 7)).toBe(true);
  fetchMock.mockResolvedValueOnce(json({ result: { status: "creator" } }));
  expect(await isChatAdmin(-1001, 7)).toBe(true);
  expect(fetchMock.mock.calls[0][0]).toContain("/botBOT:TOKEN/getChatMember?chat_id=-1001&user_id=7");
});

test("isChatAdmin: member, HTTP error and network error are not admins", async () => {
  fetchMock.mockResolvedValueOnce(json({ result: { status: "member" } }));
  expect(await isChatAdmin(-1001, 7)).toBe(false);
  fetchMock.mockResolvedValueOnce(json({}, false));
  expect(await isChatAdmin(-1001, 7)).toBe(false);
  fetchMock.mockRejectedValueOnce(new Error("down"));
  expect(await isChatAdmin(-1001, 7)).toBe(false);
});

test("sendMessage posts chat_id, text and topic id; never throws", async () => {
  fetchMock.mockResolvedValueOnce(json({ ok: true }));
  await sendMessage(-1001, "hi", 5);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toContain("/botBOT:TOKEN/sendMessage");
  expect(JSON.parse(init.body)).toEqual({ chat_id: -1001, text: "hi", message_thread_id: 5 });
  fetchMock.mockRejectedValueOnce(new Error("down"));
  await expect(sendMessage(-1001, "hi")).resolves.toBeUndefined();
});
