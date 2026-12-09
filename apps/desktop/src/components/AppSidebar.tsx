import { Settings as SettingsIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  collapsed: boolean;
  /** Width in px when expanded (driven by the pane resizer). */
  width: number;
  /** While the drag handle is active the width follows the pointer directly. */
  sliding?: boolean;
  onOpenSettings: () => void;
}

/**
 * Left navigation column (ZCode style): the lighter window background showing
 * through (no card, no border). Width slides on collapse and follows the pane
 * resizer; collapsed pins to the 40px icon rail.
 */
export default function AppSidebar({
  collapsed,
  width,
  sliding = false,
  onOpenSettings,
}: Props) {
  const w = collapsed ? 40 : width;
  return (
    <aside
      style={{ width: w }}
      className={`flex shrink-0 flex-col justify-end overflow-hidden ${
        sliding ? "" : "transition-[width] duration-200 ease-in-out"
      }`}
    >
      <div className="p-1" style={{ width: w }}>
        <Button
          variant="ghost"
          size="xs"
          className={collapsed ? "w-full justify-center px-0" : "w-full justify-start"}
          title="Settings"
          onClick={onOpenSettings}
        >
          <SettingsIcon className="size-3.5 shrink-0" />
          {!collapsed && <span className="truncate">Settings</span>}
        </Button>
      </div>
    </aside>
  );
}
