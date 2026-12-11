import {
  MEDIA_TYPES,
  MediaFileRowSchema,
  MediaFileInsertSchema,
  ChatRowSchema,
  ChatRowInsertSchema,
  ChatsResponseSchema,
  ConfigResponseSchema,
  LoginRequestSchema,
  LoginResponseSchema,
} from "./schemas";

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

const chatRow = {
  id: -1001234567890,
  parent_id: 0,
  name: "Design Team",
  created_at: "2026-12-05T18:03:12.400Z",
  updated_at: "2026-12-05T18:03:12.400Z",
};

test("MEDIA_TYPES pins the spec's nine values", () => {
  expect([...MEDIA_TYPES]).toEqual([
    "photo",
    "document",
    "video",
    "audio",
    "voice",
    "video_note",
    "animation",
    "sticker",
    "link",
  ]);
});

test("MediaFileRowSchema accepts the contract row", () => {
  expect(MediaFileRowSchema.safeParse(row).success).toBe(true);
});

test("MediaFileRowSchema rejects unknown media_type", () => {
  expect(MediaFileRowSchema.safeParse({ ...row, media_type: "blob" }).success).toBe(false);
});

test("MediaFileInsertSchema is the strict row minus id/created_at/updated_at", () => {
  const { id, created_at, updated_at, ...insert } = row;
  expect(MediaFileInsertSchema.safeParse(insert).success).toBe(true);
  // The full row must fail: strict() rejects the extra keys.
  expect(MediaFileInsertSchema.safeParse(row).success).toBe(false);
});

test("MediaFileInsertSchema requires message_thread_id", () => {
  const { id, created_at, updated_at, ...insert } = row;
  const { message_thread_id, ...noThread } = insert;
  expect(MediaFileInsertSchema.safeParse(noThread).success).toBe(false);
});

test("ChatRowSchema accepts group rows and unnamed topic rows", () => {
  expect(ChatRowSchema.safeParse(chatRow).success).toBe(true);
  const topic = { ...chatRow, id: 42, parent_id: -1001234567890, name: null };
  expect(ChatRowSchema.safeParse(topic).success).toBe(true);
});

test("ChatRowInsertSchema is the strict row minus timestamps", () => {
  const { created_at, updated_at, ...insert } = chatRow;
  expect(ChatRowInsertSchema.safeParse(insert).success).toBe(true);
  // The full row must fail: strict() rejects the extra keys.
  expect(ChatRowInsertSchema.safeParse(chatRow).success).toBe(false);
});

test("ChatsResponseSchema wraps an array of chat rows", () => {
  const topic = { ...chatRow, id: 42, parent_id: -1001234567890, name: null };
  expect(ChatsResponseSchema.safeParse({ data: [chatRow, topic] }).success).toBe(true);
});

test("ConfigResponseSchema includes webhook_secret", () => {
  expect(
    ConfigResponseSchema.safeParse({
      api_id: 123456,
      api_hash: "a".repeat(32),
      bot_token: "1:abc",
      webhook_secret: "s".repeat(32),
    }).success,
  ).toBe(true);
});

test("login request needs a non-empty code", () => {
  expect(LoginRequestSchema.safeParse({ code: "ABC-DEF" }).success).toBe(true);
  expect(LoginRequestSchema.safeParse({ code: "" }).success).toBe(false);
  expect(LoginRequestSchema.safeParse({}).success).toBe(false);
});

test("login response carries token and chat", () => {
  const ok = { token: "t", chat: { id: -1001, title: "Team" } };
  expect(LoginResponseSchema.safeParse(ok).success).toBe(true);
  expect(LoginResponseSchema.safeParse({ token: "t" }).success).toBe(false);
});
