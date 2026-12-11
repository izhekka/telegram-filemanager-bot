// Telegram Bot API calls. The bot token is in the URL — never log URLs.
const url = (method: string) =>
  `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN ?? ""}/${method}`;

/** Best effort: failures are logged, never thrown (the webhook must not fail). */
export async function sendMessage(chatId: number, text: string, threadId?: number): Promise<void> {
  try {
    const res = await fetch(url("sendMessage"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        ...(threadId ? { message_thread_id: threadId } : {}),
      }),
    });
    if (!res.ok) console.error("bot-api: sendMessage HTTP", res.status);
  } catch (e) {
    console.error("bot-api: sendMessage failed:", (e as Error).message);
  }
}

/** creator / administrator => true. Any failure => false (fail closed). */
export async function isChatAdmin(chatId: number, userId: number): Promise<boolean> {
  try {
    const res = await fetch(`${url("getChatMember")}?chat_id=${chatId}&user_id=${userId}`);
    if (!res.ok) return false;
    const body = (await res.json()) as { result?: { status?: string } };
    const status = body.result?.status;
    return status === "creator" || status === "administrator";
  } catch {
    return false;
  }
}
