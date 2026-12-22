import { ArrowLeft } from "lucide-react";
import { MEDIA_TYPES } from "@tgarchive/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { openFolderDialog } from "../lib/tauri";

/** Display labels for the raw media_type keys (mirrors MediaTypeFilter). */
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
  /** Types currently shown; every other type renders unchecked. */
  visibleTypes: string[] | undefined;
  onToggleType: (type: string) => void;
  /** Download destination folder; null until loaded (OS Downloads shown). */
  downloadDir: string | null;
  /** Called with the picked folder; the caller persists it. */
  onDownloadDirChange: (dir: string) => void;
  onClose: () => void;
}

/** Settings screen: horizontal tabs (General ships first), titled groups
 * inside a tab. Deselecting a type hides its filter chip and its rows. */
export default function SettingsScreen({
  visibleTypes,
  onToggleType,
  downloadDir,
  onDownloadDirChange,
  onClose,
}: Props) {
  const visible = new Set(visibleTypes ?? MEDIA_TYPES);
  return (
    <div className="flex h-screen w-screen flex-col bg-shell p-1">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-card">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border/50 px-3">
          <Button variant="ghost" size="icon-sm" title="Back" aria-label="Back" onClick={onClose}>
            <ArrowLeft className="size-3.5" />
          </Button>
          <span className="text-sm font-medium">Settings</span>
        </header>
        <main className="min-h-0 flex-1 overflow-auto p-4">
          <Tabs defaultValue="general" className="flex flex-col gap-3">
            <TabsList className="w-fit">
              <TabsTrigger value="general">General</TabsTrigger>
            </TabsList>
            <TabsContent value="general" className="mt-0">
              <Group title="Content types">
                {/* 2-column grid of type checkboxes (spec sketch). */}
                <div className="grid grid-cols-2 gap-2">
                  {MEDIA_TYPES.map((type) => (
                    <Label
                      key={type}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm font-normal hover:bg-accent/50"
                      // One toggle per click: the checkbox stays purely
                      // controlled; a click on it bubbles here (a handler on
                      // the Checkbox itself would fire twice through the
                      // label's forwarded click).
                      onClick={() => onToggleType(type)}
                    >
                      <Checkbox
                        checked={visible.has(type)}
                        aria-label={LABELS[type] ?? type}
                      />
                      {LABELS[type] ?? type}
                    </Label>
                  ))}
                </div>
              </Group>
              <Group title="Downloads">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm text-muted-foreground">
                    {downloadDir ?? "System Downloads folder"}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      const dir = await openFolderDialog();
                      if (dir) onDownloadDirChange(dir);
                    }}
                  >
                    Browse…
                  </Button>
                </div>
              </Group>
            </TabsContent>
          </Tabs>
        </main>
      </div>
    </div>
  );
}

/** A titled, bordered, rounded group inside a tab. */
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="rounded-xl border border-border p-4">
      <legend className="px-1 text-xs font-medium text-muted-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}
