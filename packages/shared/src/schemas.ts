import { z } from "zod";

export const MEDIA_TYPES = [
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "video_note",
  "animation",
  "sticker",
  "link",
] as const;

export type MediaType = (typeof MEDIA_TYPES)[number];

// Wire rows: strict on write for inserts, permissive (strip) for read schemas.
export const MediaFileRowSchema = z.object({
  id: z.string(),
  chat_id: z.number(),
  message_id: z.number(),
  message_thread_id: z.number().nullable(),
  media_type: z.enum(MEDIA_TYPES),
  file_unique_id: z.string(),
  file_name: z.string().nullable(),
  mime_type: z.string().nullable(),
  file_size: z.number().nullable(),
  media_group_id: z.string().nullable(),
  sender_user_id: z.number().nullable(),
  sender_name: z.string().nullable(),
  caption: z.string().nullable(),
  message_date: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type MediaFileRow = z.infer<typeof MediaFileRowSchema>;

// Strict: a full row (with id/created_at/updated_at) must FAIL this schema —
// it catches extractor typos (see schemas.test.ts).
export const MediaFileInsertSchema = MediaFileRowSchema.omit({
  id: true,
  created_at: true,
  updated_at: true,
}).strict();

export type MediaFileInsert = z.infer<typeof MediaFileInsertSchema>;

// Forum structure: group rows (id = chat id, parent_id = 0) and topic rows
// (id = per-group thread id, parent_id = the group's chat id). Same
// strict-on-write / permissive-on-read split as media rows.
export const ChatRowSchema = z.object({
  id: z.number(),
  parent_id: z.number(),
  name: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type ChatRow = z.infer<typeof ChatRowSchema>;

export const ChatRowInsertSchema = ChatRowSchema.omit({
  created_at: true,
  updated_at: true,
}).strict();

export type ChatRowInsert = z.infer<typeof ChatRowInsertSchema>;

export const ChatsResponseSchema = z.object({
  data: z.array(ChatRowSchema),
});

export type ChatsResponse = z.infer<typeof ChatsResponseSchema>;

export const FilesResponseSchema = z.object({
  data: z.array(MediaFileRowSchema),
  pagination: z.object({
    total: z.number(),
    limit: z.number(),
    offset: z.number(),
  }),
});

export type FilesResponse = z.infer<typeof FilesResponseSchema>;

export const ErrorResponseSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export const ConfigResponseSchema = z.object({
  api_id: z.number(),
  api_hash: z.string(),
  bot_token: z.string(),
  webhook_secret: z.string(),
});

export type ConfigResponse = z.infer<typeof ConfigResponseSchema>;

export const LoginRequestSchema = z.object({ code: z.string().min(1).max(32) });
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const LoginResponseSchema = z.object({
  token: z.string(),
  chat: z.object({ id: z.number().int(), title: z.string() }),
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;
