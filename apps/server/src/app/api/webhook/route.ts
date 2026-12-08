import { verifyTelegramSecret, parseTeamChatIds } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { extractMediaFile } from "@/lib/telegram";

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

  const row = extractMediaFile(update);
  if (row !== null && parseTeamChatIds(process.env.TEAM_CHAT_IDS).has(row.chat_id)) {
    const { error } = await getSupabaseAdmin()
      .from("media_files")
      .upsert(row, { onConflict: "chat_id,message_id" });
    if (error) {
      // Never fail the webhook: Telegram would retry a successful ingest.
      console.error("webhook: upsert failed:", error.message);
    }
  }

  return Response.json({ ok: true });
}
