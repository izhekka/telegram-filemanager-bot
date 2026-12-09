import { ArrowUpDown } from "lucide-react";
import type { SortMode } from "../catalog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const SORT_LABELS: Record<SortMode, string> = {
  default: "Sort",
  name: "Name",
  size: "Size",
  date: "Date",
};

const ITEMS: Array<{ value: SortMode; label: string }> = [
  { value: "default", label: "Default" },
  { value: "name", label: "Name" },
  { value: "size", label: "Size" },
  { value: "date", label: "Date" },
];

interface Props {
  mode: SortMode;
  onChange: (mode: SortMode) => void;
}

/** Sort selector: ghost button trigger opening a radio-item menu. */
export default function SortMenu({ mode, onChange }: Props) {
  const label = SORT_LABELS[mode];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            title={`Sort: ${label}`}
            aria-label={`Sort: ${label}`}
          />
        }
      >
        <ArrowUpDown className="size-3.5" />
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={mode}
          onValueChange={(v) => onChange(v as SortMode)}
        >
          {ITEMS.map((item) => (
            <DropdownMenuRadioItem
              key={item.value}
              value={item.value}
              // Base UI menus stay open on select by default; keep the
              // Radix-era behavior (pick closes the menu).
              closeOnClick
            >
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
