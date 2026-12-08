import type { MediaFileInsert } from "@tgarchive/shared";

type TgUser = { id: number; first_name?: string; last_name?: string };
type TgChat = { id: number };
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
type TgMessage = {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  date: number;
  caption?: string;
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

export function extractMediaFile(update: unknown): MediaFileInsert | null {
  const u = update as TgUpdate;
  const msg = u.message ?? u.edited_message ?? u.channel_post ?? u.edited_channel_post;
  if (!msg) return null;

  const mediaKey = MEDIA_KEYS.find((key) => msg[key] !== undefined);
  if (!mediaKey) return null;

  const fileUnique = fileUniqueIdFor(msg, mediaKey);
  if (!fileUnique) return null;

  const { fileName, mimeType } = deriveNames(msg, mediaKey, fileUnique);

  return {
    chat_id: msg.chat.id,
    message_id: msg.message_id,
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
