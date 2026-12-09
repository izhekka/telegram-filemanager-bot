import { MEDIA_TYPES } from "@tgarchive/shared";

/**
 * Per-media-type dot colors, tuned for the dark theme. Keys of MEDIA_TYPES;
 * full class literals so Tailwind v4's scanner keeps every palette shade.
 */
export const MEDIA_TYPE_DOTS: Record<(typeof MEDIA_TYPES)[number], string> = {
  photo: "bg-emerald-400",
  document: "bg-blue-400",
  video: "bg-violet-400",
  audio: "bg-sky-400",
  voice: "bg-amber-400",
  video_note: "bg-orange-400",
  animation: "bg-pink-400",
  sticker: "bg-yellow-400",
};

/** Dot color for a media type; neutral fallback for unknown values. */
export function mediaTypeDotClass(type: string): string {
  return (MEDIA_TYPE_DOTS as Record<string, string>)[type] ?? "bg-neutral-400";
}
