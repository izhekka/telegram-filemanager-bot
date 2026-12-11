import { verifyTelegramSecret } from "@/lib/auth";
import { extractBotRemoval, extractCommand } from "@/lib/bot-commands";
import { handleCommand, purgeChat } from "@/lib/chat-login";
import { getSupabaseAdmin } from "@/lib/supabase";
import { extractChatStructure, extractLinks, extractMediaFile } from "@/lib/telegram";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  const secretOk = verifyTelegramSecret(
    req.headers.get("x-telegram-bot-api-secret-token"),
    process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
  );
  if (!secretOk) {
    // Empty body; nothing else happens.
    return new Response(null, { status: 401 });
  }

  let update: unknown;
  try {
    update = JSON.parse(await req.text());
  } catch {
    console.warn("webhook: unparseable body");
    return Response.json({ ok: true });
  }

  // Bot removed from a group: drop everything stored for it.
  const removedFrom = extractBotRemoval(update);
  if (removedFrom !== null) {
    try {
      await purgeChat(removedFrom);
    } catch (e) {
      console.error("webhook: purge failed:", (e as Error).message);
    }
    return Response.json({ ok: true });
  }

  // /login, /logout. The message is still ingested below (it teaches the
  // group title). A failure here must never fail the webhook.
  const command = extractCommand(update);
  if (command) {
    try {
      await handleCommand(command);
    } catch (e) {
      console.error("webhook: command failed:", (e as Error).message);
    }
  }

  // Groups, supergroups and channels have negative Bot-API chat ids; private
  // chats are positive and never archived.
  // Media row (if any) plus every link row, in one upsert under the widened
  // dedup key — sibling link rows of one message must all survive.
  const rows = [extractMediaFile(update), ...extractLinks(update)].filter(
    (r): r is NonNullable<typeof r> => r !== null && r.chat_id < 0,
  );
  if (rows.length > 0) {
    const { error } = await getSupabaseAdmin()
      .from("media_files")
      .upsert(rows, { onConflict: "chat_id,message_id,file_unique_id" });
    if (error) {
      // Never fail the webhook: Telegram would retry a successful ingest.
      console.error("webhook: upsert failed:", error.message);
    }
  }

  // Group/topic structure — same rule, same never-fail rule.
  for (const write of extractChatStructure(update)) {
    if (write.chat_id >= 0) continue;
    const { error } = await getSupabaseAdmin()
      .from("chats")
      .upsert(write.row, {
        onConflict: "id,parent_id",
        // Only placeholders need it: never clobber a learned name.
        ...(write.ignoreDuplicates ? { ignoreDuplicates: true } : {}),
      });
    if (error) {
      console.error("webhook: chats upsert failed:", error.message);
    }
  }

  return Response.json({ ok: true });
}
