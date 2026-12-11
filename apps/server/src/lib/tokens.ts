import { hashToken } from "@/lib/login-code";
import { getSupabaseAdmin } from "@/lib/supabase";

/** Bearer token -> the chat it was issued for, or null (missing/unknown/DB error). */
export async function authenticate(req: Request): Promise<{ chatId: number } | null> {
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  if (token.length === 0) return null;

  const { data, error } = await getSupabaseAdmin()
    .from("access_tokens")
    .select("chat_id")
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  if (error) {
    console.error("auth: token lookup failed:", error.message);
    return null;
  }
  return data ? { chatId: Number(data.chat_id) } : null;
}
