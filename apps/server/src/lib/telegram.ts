import { createHash } from "node:crypto";
import type { ChatRowInsert, MediaFileInsert } from "@tgarchive/shared";

export type ChatStructureWrite = {
  /** The group's Bot-API chat id — what the allowlist gate checks. */
  chat_id: number;
  /** Row for the chats table: id = chat id (group) | thread id (topic). */
  row: ChatRowInsert;
  /** true = placeholder (insert, never clobbers a learned name); false = full upsert. */
  ignoreDuplicates: boolean;
};

type TgUser = { id: number; first_name?: string; last_name?: string };
type TgChat = { id: number; title?: string };
type TgFile = {
  file_id?: string;
  file_unique_id?: string;
  file_size?: number;
  file_name?: string;
  mime_type?: string;
  is_animated?: boolean;
  is_video?: boolean;
};
type TgPhotoSize = TgFile & { width: number; height: number };
type TgEntity = {
  type?: string;
  offset?: number;
  length?: number;
  url?: string;
};
type TgMessage = {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  date: number;
  message_thread_id?: number;
  forum_topic_created?: { name?: string };
  forum_topic_edited?: { name?: string; icon_custom_emoji_id?: string };
  text?: string;
  entities?: TgEntity[];
  caption?: string;
  caption_entities?: TgEntity[];
  media_group_id?: string;
  photo?: TgPhotoSize[];
  document?: TgFile;
  video?: TgFile;
  audio?: TgFile;
  voice?: TgFile;
  video_note?: TgFile;
  animation?: TgFile;
  sticker?: TgFile;
};
type TgUpdate = {
  update_id?: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  channel_post?: TgMessage;
  edited_channel_post?: TgMessage;
};

// Priority order doubles as the media_type value.
const MEDIA_KEYS = [
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "video_note",
  "animation",
  "sticker",
] as const;
type MediaKey = (typeof MEDIA_KEYS)[number];

function messageOf(update: unknown): TgMessage | null {
  const u = update as TgUpdate;
  return u.message ?? u.edited_message ?? u.channel_post ?? u.edited_channel_post ?? null;
}

export function extractMediaFile(update: unknown): MediaFileInsert | null {
  const msg = messageOf(update);
  if (!msg) return null;

  const mediaKey = MEDIA_KEYS.find((key) => msg[key] !== undefined);
  if (!mediaKey) return null;

  const fileUnique = fileUniqueIdFor(msg, mediaKey);
  if (!fileUnique) return null;

  const { fileName, mimeType } = deriveNames(msg, mediaKey, fileUnique);

  return {
    chat_id: msg.chat.id,
    message_id: msg.message_id,
    message_thread_id: msg.message_thread_id ?? null,
    media_type: mediaKey,
    file_unique_id: fileUnique,
    file_name: fileName,
    mime_type: mimeType,
    file_size: fileSizeFor(msg, mediaKey),
    media_group_id: msg.media_group_id ?? null,
    sender_user_id: msg.from?.id ?? null,
    sender_name: senderName(msg.from),
    caption: msg.caption ?? null,
    message_date: new Date(msg.date * 1000).toISOString(),
  };
}

/**
 * One `link` row per unique URL found in the message's text/caption entities
 * (spec 2026-12-11-links-and-settings): `url` entities slice the source
 * text, `text_link` entities use their target. Entity offsets are UTF-16
 * code units — JS `slice` is natively correct. Media extraction is
 * untouched; both row kinds share the media_files table.
 */
export function extractLinks(update: unknown): MediaFileInsert[] {
  const msg = messageOf(update);
  if (!msg) return [];

  const urls: string[] = [];
  const sources: [string | undefined, TgEntity[] | undefined][] = [
    [msg.text, msg.entities],
    [msg.caption, msg.caption_entities],
  ];
  for (const [text, entities] of sources) {
    for (const e of entities ?? []) {
      let url: string | null = null;
      if (e.type === "url" && text !== undefined) {
        url = text.slice(e.offset, (e.offset ?? 0) + (e.length ?? 0)) || null;
      } else if (e.type === "text_link" && e.url) {
        url = e.url;
      }
      if (url && !urls.includes(url)) urls.push(url);
    }
  }

  return urls.map((url) => ({
    chat_id: msg.chat.id,
    message_id: msg.message_id,
    message_thread_id: msg.message_thread_id ?? null,
    media_type: "link" as const,
    file_unique_id: `lnk-${createHash("sha256").update(url).digest("hex")}`,
    file_name: url,
    mime_type: null,
    file_size: null,
    media_group_id: null,
    sender_user_id: msg.from?.id ?? null,
    sender_name: senderName(msg.from),
    caption: msg.caption ?? null,
    message_date: new Date(msg.date * 1000).toISOString(),
  }));
}

/**
 * Group/topic structure writes for a message. Group row first (title learned
 * from any message, latest wins), then at most one topic write: a full
 * upsert when the update teaches a name (created / renamed), otherwise a
 * placeholder insert that never clobbers a learned name.
 */
export function extractChatStructure(update: unknown): ChatStructureWrite[] {
  const msg = messageOf(update);
  if (!msg) return [];

  const writes: ChatStructureWrite[] = [];
  if (msg.chat.title) {
    writes.push({
      chat_id: msg.chat.id,
      row: { id: msg.chat.id, parent_id: 0, name: msg.chat.title },
      ignoreDuplicates: false,
    });
  }
  if (msg.message_thread_id != null) {
    // forum_topic_edited carries a name only when the name changed — an
    // icon-only edit must not null a learned name.
    const learned =
      msg.forum_topic_created?.name ?? msg.forum_topic_edited?.name ?? null;
    writes.push({
      chat_id: msg.chat.id,
      row: {
        id: msg.message_thread_id,
        parent_id: msg.chat.id,
        name: learned,
      },
      ignoreDuplicates: learned === null,
    });
  }
  return writes;
}

function largestPhoto(photos: TgPhotoSize[]): TgPhotoSize {
  return photos.reduce((best, p) =>
    p.width * p.height > best.width * best.height ? p : best,
  );
}

function fileUniqueIdFor(msg: TgMessage, key: MediaKey): string | null {
  if (key === "photo") {
    const photos = msg.photo ?? [];
    if (photos.length === 0) return null;
    return largestPhoto(photos).file_unique_id ?? null;
  }
  const media = msg[key] as TgFile | undefined;
  return media?.file_unique_id ?? null;
}

function fileSizeFor(msg: TgMessage, key: MediaKey): number | null {
  if (key === "photo") {
    const photos = msg.photo ?? [];
    if (photos.length === 0) return null;
    return largestPhoto(photos).file_size ?? null;
  }
  const media = msg[key] as TgFile | undefined;
  return media?.file_size ?? null;
}

// Derivation table (spec §2): fallbacks only when Telegram omits the field.
function deriveNames(
  msg: TgMessage,
  key: MediaKey,
  uid: string,
): { fileName: string | null; mimeType: string | null } {
  const media = msg[key] as TgFile | undefined;
  const raw = media?.file_name ?? null;
  const mime = media?.mime_type ?? null;

  if (key === "photo") {
    return { fileName: raw ?? `photo_${uid}.jpg`, mimeType: mime ?? "image/jpeg" };
  }
  if (key === "sticker") {
    const animated = Boolean(media?.is_animated || media?.is_video);
    return {
      fileName: raw ?? `sticker_${uid}${animated ? ".tgs" : ".webp"}`,
      mimeType: mime ?? (animated ? "application/x-tgsticker" : "image/webp"),
    };
  }
  const fallbacks: Record<Exclude<MediaKey, "photo" | "sticker">, [string, string]> = {
    document: [`document_${uid}`, "application/octet-stream"],
    video: [`video_${uid}.mp4`, "video/mp4"],
    audio: [`audio_${uid}`, "audio/mpeg"],
    voice: [`voice_${uid}.ogg`, "audio/ogg"],
    video_note: [`video_note_${uid}.mp4`, "video/mp4"],
    animation: [`animation_${uid}.mp4`, "video/mp4"],
  };
  const [fallbackName, fallbackMime] = fallbacks[key as Exclude<MediaKey, "photo" | "sticker">];
  return { fileName: raw ?? fallbackName, mimeType: mime ?? fallbackMime };
}

function senderName(from: TgUser | undefined): string | null {
  if (!from) return null;
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ").trim();
  return name.length > 0 ? name : null;
}
