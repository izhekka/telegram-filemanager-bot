export type BotCommand = {
  name: "login" | "logout";
  chatId: number;
  fromId?: number;
  /** Anonymous group admin: Telegram sets sender_chat to the group itself. */
  anonymousAdmin: boolean;
  threadId?: number;
};

type Msg = {
  text?: string;
  from?: { id: number };
  chat?: { id: number };
  sender_chat?: { id: number };
  message_thread_id?: number;
};

const COMMAND = /^\/(login|logout)(?:@\w+)?(?:\s|$)/i;

export function extractCommand(update: unknown): BotCommand | null {
  const m = (update as { message?: Msg } | null)?.message;
  if (!m?.text || !m.chat) return null;
  const hit = COMMAND.exec(m.text);
  if (!hit) return null;
  return {
    name: hit[1].toLowerCase() as "login" | "logout",
    chatId: m.chat.id,
    fromId: m.from?.id,
    anonymousAdmin: m.sender_chat?.id === m.chat.id,
    threadId: m.message_thread_id,
  };
}

/** Chat id the bot was removed from (left/kicked), else null. */
export function extractBotRemoval(update: unknown): number | null {
  const u = (
    update as {
      my_chat_member?: { chat?: { id: number }; new_chat_member?: { status?: string } };
    } | null
  )?.my_chat_member;
  const status = u?.new_chat_member?.status;
  return u?.chat && (status === "left" || status === "kicked") ? u.chat.id : null;
}
