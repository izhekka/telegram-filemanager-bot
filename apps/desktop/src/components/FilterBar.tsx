import { PanelLeft, PanelRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import MediaTypeFilter from "./MediaTypeFilter";

interface Props {
  active: string | null;
  onFilter: (type: string | null) => void;
  /** Which types render as chips; undefined = all (settings). */
  visibleTypes?: string[];
  onToggleSidebar: () => void;
  onToggleDownloads?: () => void;
}

/**
 * Top filter row (ZCode style): the pane toggles live at its edges — sidebar
 * toggle far left, downloads toggle far right — on the same line as the
 * filters.
 */
export default function FilterBar({
  active,
  onFilter,
  visibleTypes,
  onToggleSidebar,
  onToggleDownloads,
}: Props) {
  return (
    <div className="flex w-full items-center gap-3">
      <Button
        variant="outline"
        size="icon-sm"
        title="Toggle sidebar"
        aria-label="Toggle sidebar"
        onClick={onToggleSidebar}
      >
        <PanelLeft className="size-3.5" />
      </Button>
      <MediaTypeFilter active={active} onFilter={onFilter} visibleTypes={visibleTypes} />
      {onToggleDownloads && (
        <Button
          variant="outline"
          size="icon-sm"
          title="Toggle downloads"
          aria-label="Toggle downloads"
          className="ml-auto"
          onClick={onToggleDownloads}
        >
          <PanelRight className="size-3.5" />
        </Button>
      )}
    </div>
  );
}
