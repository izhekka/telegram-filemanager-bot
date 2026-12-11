import { MEDIA_TYPES } from "@tgarchive/shared";

/**
 * Per-media-type dot classes. Values are token utilities backed by the
 * --dot-* custom properties in index.css (the only place raw color values
 * live). Keys of MEDIA_TYPES.
 */
export const MEDIA_TYPE_DOTS: Record<(typeof MEDIA_TYPES)[number], string> = {
  photo: "bg-dot-photo",
  document: "bg-dot-document",
  video: "bg-dot-video",
  audio: "bg-dot-audio",
  voice: "bg-dot-voice",
  video_note: "bg-dot-video-note",
  animation: "bg-dot-animation",
  sticker: "bg-dot-sticker",
  link: "bg-dot-link",
};

/** Dot class for a media type; neutral fallback for unknown values. */
export function mediaTypeDotClass(type: string): string {
  return (MEDIA_TYPE_DOTS as Record<string, string>)[type] ?? "bg-dot-other";
}
