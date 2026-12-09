import { MEDIA_TYPES } from "@tgarchive/shared";
import { mediaTypeDotClass } from "../lib/mediaTypeColors";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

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
};

interface Props {
  active: string | null;
  onFilter: (type: string | null) => void;
}

export default function MediaTypeFilter({ active, onFilter }: Props) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      value={active ?? ""}
      onValueChange={(v) => onFilter(v === "" ? null : v)}
    >
      {["All", ...MEDIA_TYPES].map((type) =>
        type === "All" ? (
          <ToggleGroupItem
            key="all"
            value=""
            className="rounded-full h-6 px-2.5 text-xs"
          >
            <span className="text-muted-foreground">All</span>
          </ToggleGroupItem>
        ) : (
          <ToggleGroupItem
            key={type}
            value={type}
            className="rounded-full h-6 px-2.5 text-xs"
          >
            <span
              aria-hidden
              className={`inline-block size-1.5 rounded-full ${mediaTypeDotClass(type)}`}
            />
            <span className="text-muted-foreground">{LABELS[type] ?? type}</span>
          </ToggleGroupItem>
        ),
      )}
    </ToggleGroup>
  );
}
