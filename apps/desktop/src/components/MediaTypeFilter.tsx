import { MEDIA_TYPES } from "@tgarchive/shared";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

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
      {MEDIA_TYPES.map((type) => (
        <ToggleGroupItem key={type} value={type}>
          {type}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
