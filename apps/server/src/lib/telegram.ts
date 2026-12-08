// src/lib/telegram.ts — pure extraction of a raw Telegram update into a MediaFileInsert.
// No I/O and no bot framework: the webhook receives raw JSON, so the Update shape is
// narrowed locally. This file pins the whole ingest contract in one place.

import type { MediaFileInsert, MediaType } from "@tgarchive/shared";

interface PhotoSize {
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}

interface MediaObject {
  file_unique_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
  is_animated?: boolean;
}

interface FromUser {
  id: number;
  first_name?: string;
  last_name?: string;
}

type MediaPayload = { [K in MediaType]?: MediaObject[] | MediaObject };

interface MessageLike {
  message_id?: number;
  date?: number;
  chat?: { id?: number };
  from?: FromUser;
  media_group_id?: string;
  caption?: string;
}

type UpdateLike = Record<string, unknown>;

const MESSAGE_KEYS = ["message", "edited_message", "channel_post", "edited_channel_post"] as const;

const MEDIA_FIELDS = [
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "video_note",
  "animation",
  "sticker",
] as const;

interface DerivedMeta {
  file_name: (fid: string, obj: MediaObject) => string;
  mime_type: (obj: MediaObject) => string;
}

const DERIVED_META: Record<MediaType, DerivedMeta> = {
  photo: {
    file_name: (fid) => `photo_${fid}.jpg`,
    mime_type: () => "image/jpeg",
  },
  document: {
    file_name: (fid) => `document_${fid}`,
    mime_type: () => "application/octet-stream",
  },
  video: {
    file_name: (fid) => `video_${fid}.mp4`,
    mime_type: () => "video/mp4",
  },
  audio: {
    file_name: (fid) => `audio_${fid}`,
    mime_type: () => "audio/mpeg",
  },
  voice: {
    file_name: (fid) => `voice_${fid}.ogg`,
    mime_type: () => "audio/ogg",
  },
  video_note: {
    file_name: (fid) => `video_note_${fid}.mp4`,
    mime_type: () => "video/mp4",
  },
  animation: {
    file_name: (fid) => `animation_${fid}.mp4`,
    mime_type: () => "video/mp4",
  },
  sticker: {
    file_name: (fid, obj) => `sticker_${fid}.${obj.is_animated ? "tgs" : "webp"}`,
    mime_type: (obj) => (obj.is_animated ? "application/x-tgsticker" : "image/webp"),
  },
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

// Bot API never sends more than one media field per message; photo → document → … wins.
function pickMedia(m: Record<string, unknown>): { type: MediaType; obj: MediaObject } | null {
  for (const field of MEDIA_FIELDS) {
    const raw = m[field];
    if (raw === undefined || raw === null) continue;
    if (field === "photo") {
      const sizes = raw as PhotoSize[];
      const largest = [...sizes].sort(
        (a, b) => b.width * b.height - a.width * a.height,
      )[0];
      if (!largest) continue;
      return { type: "photo", obj: largest };
    }
    return { type: field, obj: raw as MediaObject };
  }
  return null;
}

export function extractMediaFile(update: unknown): MediaFileInsert | null {
  const u = asRecord(update);
  if (!u) return null;

  for (const key of MESSAGE_KEYS) {
    const message = asRecord(u[key]);
    if (!message) continue;

    // First present message kind wins, even when it carries no media.
    const picked = pickMedia(message);
    if (!picked) return null;
    const { type, obj } = picked;
    const fid = obj.file_unique_id;
    const meta = DERIVED_META[type];

    const from = asRecord(message.from) as FromUser | null;
    const senderName = from
      ? [from.first_name, from.last_name].filter(Boolean).join(" ") || null
      : null;

    return {
      chat_id: (asRecord(message.chat)?.id ?? 0) as number,
      message_id: (message.message_id ?? 0) as number,
      media_type: type,
      file_unique_id: fid,
      file_name: obj.file_name ?? meta.file_name(fid, obj),
      mime_type: obj.mime_type ?? meta.mime_type(obj),
      file_size: typeof obj.file_size === "number" ? obj.file_size : null,
      media_group_id: (message.media_group_id as string | undefined) ?? null,
      sender_user_id: from ? from.id : null,
      sender_name: senderName,
      caption: (message.caption as string | undefined) ?? null,
      message_date: new Date((message.date as number) * 1000).toISOString(),
    };
  }

  return null;
}
