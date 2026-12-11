import { Pencil, Plus, Settings, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ChatRow, ServerInfo } from "../lib/tauri";

export type ChatsState = Record<string, ChatRow[] | "loading" | "failed">;

interface Props {
  collapsed: boolean;
  /** Width in px when expanded (driven by the pane resizer). */
  width: number;
  /** While the drag handle is active the width follows the pointer directly. */
  sliding?: boolean;
  servers: ServerInfo[];
  /** Last probe result per server id; undefined = not probed yet. */
  statusById: Record<string, boolean | undefined>;
  chatsByServer: ChatsState;
  selectedServerId: string | null;
  selectedChatId: number | null;
  expandedIds: string[];
  /** ZCode-projects interaction: row click selects the server and toggles
   * its expansion (no separate chevron). */
  onServerRowClick: (id: string) => void;
  onSelectChat: (serverId: string, chatId: number) => void;
  onEditServer: (id: string) => void;
  onDeleteServer: (id: string) => void;
  onOpenAddServer: () => void;
  onOpenSettings: () => void;
}

/** Server label: the URL host (no stored name field). */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Left navigation column (ZCode style): the lighter window background showing
 * through (no card, no border). A tree of servers — status dot, host, hover
 * edit/delete — with group names as children. Width slides on collapse and
 * follows the pane resizer; collapsed pins to the 40px icon rail.
 */
export default function AppSidebar({
  collapsed,
  width,
  sliding = false,
  servers,
  statusById,
  chatsByServer,
  selectedServerId,
  selectedChatId,
  expandedIds,
  onServerRowClick,
  onSelectChat,
  onEditServer,
  onDeleteServer,
  onOpenAddServer,
  onOpenSettings,
}: Props) {
  const w = collapsed ? 40 : width;
  return (
    <aside
      style={{ width: w }}
      className={`flex min-h-0 shrink-0 flex-col overflow-hidden ${
        sliding ? "" : "transition-[width] duration-200 ease-in-out"
      }`}
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-1" style={{ width: w }}>
        {servers.length === 0 && !collapsed && (
          <p className="px-2 py-1 text-xs text-muted-foreground">No servers yet.</p>
        )}
        {servers.map((s) => {
          const expanded = expandedIds.includes(s.id);
          const status = statusById[s.id];
          const dot =
            status === true
              ? "bg-success"
              : status === false
                ? "bg-destructive"
                : "bg-muted-foreground";
          const statusWord =
            status === true ? "connected" : status === false ? "unreachable" : "checking…";
          const host = hostOf(s.api_base_url);
          const chats = chatsByServer[s.id];
          const selected = selectedServerId === s.id;
          return (
            <div key={s.id}>
              {/* Server rows never show a persistent selection pill: clicking
                  only toggles expansion; the hover pill is transient. */}
              <div className="group flex w-full items-center rounded-lg hover:bg-selected/50">
                <button
                  className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left"
                  title={`${host} — ${statusWord}`}
                  onClick={() => onServerRowClick(s.id)}
                >
                  {/* The status circle doubles as the row icon (ZCode projects
                      style) — no separate server icon. */}
                  <span
                    data-testid={`dot-${s.id}`}
                    title={`${host} — ${statusWord}`}
                    className={`size-2.5 shrink-0 rounded-full ${dot}`}
                  />
                  {!collapsed && (
                    // ZCode projects pattern: server (project) titles are dim,
                    // the group rows under them are brighter.
                    <span className="truncate text-sm text-muted-foreground">{host}</span>
                  )}
                </button>
                {!collapsed && (
                  <span className="flex shrink-0 pr-1 opacity-0 group-hover:opacity-100">
                    <Button
                      variant="ghost"
                      size="xs"
                      title={`Edit ${host}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditServer(s.id);
                      }}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      title={`Delete ${host}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteServer(s.id);
                      }}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </span>
                )}
              </div>
              {expanded && !collapsed && (
                <div className="ml-7">
                  {chats === "loading" && (
                    <p className="px-2.5 py-1 text-sm text-muted-foreground">Loading groups…</p>
                  )}
                  {chats === "failed" && (
                    <p className="px-2.5 py-1 text-sm text-muted-foreground">
                      Failed to load groups.
                    </p>
                  )}
                  {Array.isArray(chats) && (
                    <>
                      {chats.filter((c) => c.parent_id === 0).length === 0 && (
                        <p className="px-2.5 py-1 text-sm text-muted-foreground">
                          No groups yet.
                        </p>
                      )}
                      {chats
                        .filter((c) => c.parent_id === 0)
                        .map((g) => (
                          <button
                            key={`${s.id}-${g.id}`}
                            className={`w-full truncate rounded-lg px-2.5 py-1.5 text-left text-sm ${
                              selected && selectedChatId === g.id
                                ? "bg-selected"
                                : "hover:bg-accent/50"
                            }`}
                            onClick={() => onSelectChat(s.id, g.id)}
                          >
                            {g.name ?? "Unnamed group"}
                          </button>
                        ))}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-col gap-0.5 p-1" style={{ width: w }}>
        <Button
          variant="ghost"
          size="sm"
          className={collapsed ? "w-full justify-center px-0" : "w-full justify-start"}
          title="Add server"
          onClick={onOpenAddServer}
        >
          <Plus className="size-3.5 shrink-0" />
          {!collapsed && <span className="truncate">Add server</span>}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={collapsed ? "w-full justify-center px-0" : "w-full justify-start"}
          title="Settings"
          aria-label="Settings"
          onClick={onOpenSettings}
        >
          <Settings className="size-3.5 shrink-0" />
          {!collapsed && <span className="truncate">Settings</span>}
        </Button>
      </div>
    </aside>
  );
}
