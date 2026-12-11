import { afterEach, beforeEach, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const upsert = vi.fn();
  const from = vi.fn(() => ({ upsert }));
  return { upsert, from };
});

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
  vi.stubEnv("TEAM_CHAT_IDS", "-1001234567890");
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

test("chat outside TEAM_CHAT_IDS allowlist: 200 ok, no DB call", async () => {
  const stray = structuredClone(videoUpdate);
  stray.message.chat.id = -999;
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
  vi.stubEnv("TEAM_CHAT_IDS", "-1009876543210");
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

test("forum media from a chat outside the gate: zero upserts of any kind", async () => {
  const stray = structuredClone(topicMediaUpdate);
  stray.message.chat.id = -999;
  const res = await post(stray);
  expect(res.status).toBe(200);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("forum_topic_created in a gated chat: no media row, topic name recorded", async () => {
  vi.stubEnv("TEAM_CHAT_IDS", "-1009876543210");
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
  vi.stubEnv("TEAM_CHAT_IDS", "-1009876543210");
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

test("webhook_allowlist_gates_links", async () => {
  const stray = structuredClone(linkOnlyUpdate);
  stray.message.chat.id = -999;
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
