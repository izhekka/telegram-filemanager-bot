import { isChatAdmin, sendMessage } from "@/lib/bot-api";
import type { BotCommand } from "@/lib/bot-commands";
import {
  CODE_TTL_MS,
  formatCode,
  generateCode,
  generateToken,
  hashToken,
  normalizeCode,
} from "@/lib/login-code";
import { getSupabaseAdmin } from "@/lib/supabase";

/** New code for the chat (replaces its old one). null on failure. */
export async function issueCode(chatId: number): Promise<string | null> {
  const db = getSupabaseAdmin();
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = generateCode();
    const { error } = await db.from("login_codes").upsert(
      { code, chat_id: chatId, expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString() },
      { onConflict: "chat_id" },
    );
    if (!error) return code;
    if (error.code !== "23505") {
      console.error("login: issue code failed:", error.message);
      return null;
    }
    // 23505: that code is live for another chat — draw another.
  }
  return null;
}

/** Valid code -> consume it (single use) and mint a token for its chat. */
export async function redeemCode(
  raw: string,
): Promise<{ token: string; chat: { id: number; title: string } } | null> {
  const code = normalizeCode(raw);
  if (!code) return null;
  const db = getSupabaseAdmin();

  const { data, error } = await db
    .from("login_codes")
    .delete()
    .eq("code", code)
    .gt("expires_at", new Date().toISOString())
    .select("chat_id")
    .maybeSingle();
  if (error) console.error("login: redeem failed:", error.message);
  if (error || !data) return null;
  const chatId = Number(data.chat_id);

  const { data: chat } = await db
    .from("chats")
    .select("name")
    .eq("id", chatId)
    .eq("parent_id", 0)
    .maybeSingle();

  const token = generateToken();
  const { error: insertError } = await db
    .from("access_tokens")
    .insert({ token_hash: hashToken(token), chat_id: chatId });
  if (insertError) {
    console.error("login: token insert failed:", insertError.message);
    return null;
  }
  return { token, chat: { id: chatId, title: chat?.name ?? String(chatId) } };
}

export async function handleCommand(cmd: BotCommand): Promise<void> {
  const reply = (text: string) => sendMessage(cmd.chatId, text, cmd.threadId);

  if (cmd.chatId >= 0) return reply("Use this command in a group.");
  const admin =
    cmd.anonymousAdmin || (cmd.fromId !== undefined && (await isChatAdmin(cmd.chatId, cmd.fromId)));
  if (!admin) return reply("Admins only.");

  if (cmd.name === "login") {
    const code = await issueCode(cmd.chatId);
    return reply(
      code ? `Login code: ${formatCode(code)} (valid 2 min)` : "Could not create a code. Try again.",
    );
  }

  const { error } = await getSupabaseAdmin().from("access_tokens").delete().eq("chat_id", cmd.chatId);
  if (error) console.error("logout: delete failed:", error.message);
  return reply(error ? "Could not log out. Try again." : "Logged out all apps.");
}

/** The bot left/was kicked: drop everything stored for that chat. */
export async function purgeChat(chatId: number): Promise<void> {
  const db = getSupabaseAdmin();
  const steps = [
    db.from("access_tokens").delete().eq("chat_id", chatId), // access first
    db.from("login_codes").delete().eq("chat_id", chatId),
    db.from("media_files").delete().eq("chat_id", chatId),
    db.from("chats").delete().or(`id.eq.${chatId},parent_id.eq.${chatId}`),
  ];
  for (const step of steps) {
    const { error } = await step;
    if (error) console.error("purge: delete failed:", error.message);
  }
}
