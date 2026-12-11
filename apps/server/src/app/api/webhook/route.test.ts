import { afterEach, beforeEach, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const upsert = vi.fn();
  const from = vi.fn(() => ({ upsert }));
  return { upsert, from };
});

const chat = vi.hoisted(() => ({ handleCommand: vi.fn(), purgeChat: vi.fn() }));
vi.mock("@/lib/chat-login", () => chat);

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from }),
}));

import { POST } from "./route";
import {
  captionLinkUpdate,
  FORUM_CHAT,
  linkOnlyUpdate,
  textUpdate,
  topicCreatedUpdate,
  topicMediaUpdate,
  videoUpdate,
} from "@/lib/fixtures";

const SECRET = "s".repeat(32);

function post(update: unknown, secret: string | null = SECRET) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (secret !== null) headers["x-telegram-bot-api-secret-token"] = secret;
  return POST(
    new Request("http://localhost/api/webhook", {
      method: "POST",
      headers,
      body: typeof update === "string" ? update : JSON.stringify(update),
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", SECRET);
  chat.handleCommand.mockReset();
  chat.purgeChat.mockReset();
  mocks.upsert.mockReset();
  mocks.upsert.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("wrong secret: 401, empty body, zero DB calls", async () => {
  const res = await post(videoUpdate, "wrong-secret");
  expect(res.status).toBe(401);
  expect(await res.text()).toBe("");
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("missing secret header: 401", async () => {
  const res = await post(videoUpdate, null);
  expect(res.status).toBe(401);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("non-media update: 200 ok, no DB call", async () => {
  const res = await post(textUpdate);
  expect(res.status).toBe(200);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("private chat (positive id) is never ingested: 200 ok, no DB call", async () => {
  const stray = structuredClone(videoUpdate);
  stray.message.chat.id = 555;
  const res = await post(stray);
  expect(res.status).toBe(200);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("media update: one upsert keyed on (chat_id, message_id, file_unique_id)", async () => {
  const res = await post(videoUpdate);
  expect(res.status).toBe(200);
  expect(mocks.upsert).toHaveBeenCalledTimes(1);
  const [rows, opts] = mocks.upsert.mock.calls[0];
  expect(rows).toHaveLength(1);
  expect(rows[0].chat_id).toBe(-1001234567890);
  expect(rows[0].message_id).toBe(4821);
  expect(rows[0].media_type).toBe("video");
  expect(rows[0].file_unique_id).toBe("AQADUp8AAavI0Us");
  expect(opts).toEqual({ onConflict: "chat_id,message_id,file_unique_id" });
});

test("duplicate redelivery: same upsert, both 200, no throw", async () => {
  await post(videoUpdate);
  const res = await post(videoUpdate);
  expect(res.status).toBe(200);
  expect(mocks.upsert).toHaveBeenCalledTimes(2);
});

test("invalid JSON body still 200s", async () => {
  const res = await post("not json");
  expect(res.status).toBe(200);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("upsert error is logged, response still 200", async () => {
  mocks.upsert.mockResolvedValue({ error: new Error("boom") });
  const res = await post(videoUpdate);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

test("forum media: media_files row carries the thread id, chats get group + placeholder", async () => {
  const res = await post(topicMediaUpdate);
  expect(res.status).toBe(200);
  expect(mocks.from).toHaveBeenCalledTimes(3);
  expect(mocks.from.mock.calls[0]).toEqual(["media_files"]);
  expect(mocks.from.mock.calls[1]).toEqual(["chats"]);
  expect(mocks.from.mock.calls[2]).toEqual(["chats"]);
  const [mediaRows, mediaOpts] = mocks.upsert.mock.calls[0];
  expect(mediaRows).toHaveLength(1);
  expect(mediaRows[0].message_thread_id).toBe(42);
  expect(mediaRows[0].chat_id).toBe(FORUM_CHAT.id);
  expect(mediaOpts).toEqual({ onConflict: "chat_id,message_id,file_unique_id" });
  const [groupRow, groupOpts] = mocks.upsert.mock.calls[1];
  expect(groupRow).toEqual({ id: FORUM_CHAT.id, parent_id: 0, name: "Design Team" });
  expect(groupOpts).toEqual({ onConflict: "id,parent_id" });
  const [topicRow, topicOpts] = mocks.upsert.mock.calls[2];
  expect(topicRow).toEqual({ id: 42, parent_id: FORUM_CHAT.id, name: null });
  expect(topicOpts).toEqual({ onConflict: "id,parent_id", ignoreDuplicates: true });
});

test("forum media from a private chat: zero upserts of any kind", async () => {
  const stray = structuredClone(topicMediaUpdate);
  stray.message.chat.id = 555;
  const res = await post(stray);
  expect(res.status).toBe(200);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("forum_topic_created in a group: no media row, topic name recorded", async () => {
  const res = await post(topicCreatedUpdate);
  expect(res.status).toBe(200);
  expect(mocks.from).not.toHaveBeenCalledWith("media_files");
  expect(mocks.from).toHaveBeenCalledTimes(2);
  expect(mocks.from.mock.calls[0]).toEqual(["chats"]);
  expect(mocks.from.mock.calls[1]).toEqual(["chats"]);
  const [topicRow, topicOpts] = mocks.upsert.mock.calls[1];
  expect(topicRow).toEqual({ id: 7, parent_id: FORUM_CHAT.id, name: "Releases" });
  expect(topicOpts).toEqual({ onConflict: "id,parent_id" });
  expect("ignoreDuplicates" in topicOpts).toBe(false);
});

test("chats upsert error is logged, response still 200", async () => {
  const upsert = mocks.upsert;
  upsert
    .mockResolvedValueOnce({ error: null }) // media row
    .mockResolvedValue({ error: new Error("chats boom") });
  const res = await post(topicMediaUpdate);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

test("webhook_stores_every_link_of_one_message", async () => {
  const res = await post(linkOnlyUpdate);
  expect(res.status).toBe(200);
  expect(mocks.upsert).toHaveBeenCalledTimes(1);
  const [rows, opts] = mocks.upsert.mock.calls[0];
  expect(rows).toHaveLength(2);
  expect(rows.map((r: { file_name: string }) => r.file_name)).toEqual([
    "https://youtu.be/dQw4w9WgXcQ",
    "https://example.com/docs",
  ]);
  expect(rows.every((r: { media_type: string }) => r.media_type === "link")).toBe(true);
  expect(opts).toEqual({ onConflict: "chat_id,message_id,file_unique_id" });
});

test("webhook_stores_media_and_link_rows_together", async () => {
  const res = await post(captionLinkUpdate);
  expect(res.status).toBe(200);
  expect(mocks.upsert).toHaveBeenCalledTimes(1);
  const [rows] = mocks.upsert.mock.calls[0];
  expect(rows).toHaveLength(2);
  expect(rows[0].media_type).toBe("video");
  expect(rows[1].media_type).toBe("link");
  expect(rows[1].file_name).toBe("https://youtu.be/abc123");
});

test("webhook_private_chat_links_not_stored", async () => {
  const stray = structuredClone(linkOnlyUpdate);
  stray.message.chat.id = 555;
  const res = await post(stray);
  expect(res.status).toBe(200);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("webhook_link_upsert_failure_never_fails", async () => {
  mocks.upsert.mockResolvedValue({ error: new Error("boom") });
  const res = await post(linkOnlyUpdate);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

test("every group is ingested without an allowlist", async () => {
  const other = structuredClone(videoUpdate);
  other.message.chat.id = -999;
  await post(other);
  expect(mocks.upsert).toHaveBeenCalled();
});

test("/login is handed to the command handler, and the message is still ingested", async () => {
  await post({
    update_id: 1,
    message: {
      message_id: 9,
      date: 1700000000,
      text: "/login",
      chat: { id: -1001234567890, title: "Design Team", type: "supergroup" },
      from: { id: 7, first_name: "A" },
    },
  });
  expect(chat.handleCommand).toHaveBeenCalledWith(
    expect.objectContaining({ name: "login", chatId: -1001234567890, fromId: 7 }),
  );
  expect(mocks.upsert).toHaveBeenCalled(); // group title row is learned
});

test("bot removed from a group: chat purged, nothing ingested", async () => {
  await post({
    update_id: 2,
    my_chat_member: { chat: { id: -1001234567890 }, new_chat_member: { status: "kicked" } },
  });
  expect(chat.purgeChat).toHaveBeenCalledWith(-1001234567890);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("a command handler failure never fails the webhook", async () => {
  chat.handleCommand.mockRejectedValueOnce(new Error("boom"));
  const res = await post({
    update_id: 3,
    message: {
      message_id: 1,
      date: 1,
      text: "/login",
      chat: { id: -1001234567890, title: "T" },
      from: { id: 7 },
    },
  });
  expect(res.status).toBe(200);
});
