import type { TopicSection } from "../catalog";
import FileTable from "./FileTable";
import {
  Accordion,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/components/ui/accordion";

export const sectionKey = (chatId: number | null, id: string) => `${chatId}:${id}`;

interface Props {
  chatId: number | null;
  sections: TopicSection[];
  /** Thread id → topic name (from the chats list). */
  topicNames: Map<number, string>;
  /** Closed sections ("<chatId>:<id>"); everything else is open. */
  collapsed: string[];
  onCollapsedChange: (collapsed: string[]) => void;
  table: Omit<React.ComponentProps<typeof FileTable>, "rows">;
}

/** One accordion section (own table) per topic; several can be open. */
export default function TopicSections({
  chatId,
  sections,
  topicNames,
  collapsed,
  onCollapsedChange,
  table,
}: Props) {
  const open = sections
    .map((s) => s.id)
    .filter((id) => !collapsed.includes(sectionKey(chatId, id)));
  const title = (s: TopicSection) =>
    s.threadId === null ? "General" : (topicNames.get(s.threadId) ?? `Topic ${s.threadId}`);
  return (
    <Accordion
      multiple
      value={open}
      onValueChange={(v: unknown[]) => {
        const openIds = new Set(v.map(String));
        // Keep collapsed keys of sections not shown now (other chats).
        const shown = new Set(sections.map((s) => sectionKey(chatId, s.id)));
        onCollapsedChange([
          ...collapsed.filter((k) => !shown.has(k)),
          ...sections
            .filter((s) => !openIds.has(s.id))
            .map((s) => sectionKey(chatId, s.id)),
        ]);
      }}
    >
      {sections.map((s) => (
        <AccordionItem key={s.id} value={s.id}>
          <AccordionTrigger>
            {title(s)}
            <span className="text-xs font-normal text-muted-foreground">{s.rows.length}</span>
          </AccordionTrigger>
          <AccordionPanel>
            <FileTable rows={s.rows} {...table} />
          </AccordionPanel>
        </AccordionItem>
      ))}
    </Accordion>
  );
}
