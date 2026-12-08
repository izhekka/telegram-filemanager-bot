import { MEDIA_TYPES } from "@tgarchive/shared";

interface Props {
  active: string | null;
  onFilter: (type: string | null) => void;
}

export default function MediaTypeFilter({ active, onFilter }: Props) {
  return (
    <div className="media-filter">
      {MEDIA_TYPES.map((type) => (
        <button
          key={type}
          className={active === type ? "chip active" : "chip"}
          onClick={() => onFilter(active === type ? null : type)}
        >
          {type}
        </button>
      ))}
    </div>
  );
}
