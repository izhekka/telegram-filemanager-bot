import { MEDIA_TYPES } from "@tgarchive/shared";
import { mediaTypeDotClass } from "../lib/mediaTypeColors";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";

/** Display labels for the raw media_type keys (values stay keys). */
const LABELS: Record<string, string> = {
  photo: "Photo",
  document: "Document",
  video: "Video",
  audio: "Audio",
  voice: "Voice",
  video_note: "Video Note",
  animation: "Animation",
  sticker: "Sticker",
  link: "Link",
};

interface Props {
  active: string | null;
  onFilter: (type: string | null) => void;
  /** Which types render as chips; undefined = all. */
  visibleTypes?: string[];
}

/**
 * Media filter as a shadcn Button Group: one connected bar of outline
 * buttons (the group collapses inner borders/rounding); the active segment
 * fills with muted, as the previous toggle pills did. Clicking the active
 * segment clears the filter (same contract as the old single ToggleGroup).
 */
export default function MediaTypeFilter({ active, onFilter, visibleTypes }: Props) {
  const visible = visibleTypes ?? MEDIA_TYPES;
  return (
    <ButtonGroup>
      <Button
        variant="outline"
        size="xs"
        className={`px-2.5 ${active === null ? "bg-muted dark:bg-muted" : ""}`}
        aria-pressed={active === null}
        onClick={() => onFilter(null)}
      >
        <span className="text-muted-foreground">All</span>
      </Button>
      {visible.map((type) => (
        <Button
          key={type}
          variant="outline"
          size="xs"
          className={`px-2.5 ${active === type ? "bg-muted dark:bg-muted" : ""}`}
          aria-pressed={active === type}
          onClick={() => onFilter(active === type ? null : type)}
        >
          <span
            aria-hidden
            className={`inline-block size-1.5 rounded-full ${mediaTypeDotClass(type)}`}
          />
          <span className="text-muted-foreground">{LABELS[type] ?? type}</span>
        </Button>
      ))}
    </ButtonGroup>
  );
}
