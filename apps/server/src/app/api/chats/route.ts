import { verifyBearerToken } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { ChatsResponseSchema } from "@tgarchive/shared";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  if (!verifyBearerToken(req.headers.get("authorization"), process.env.DESKTOP_API_KEY ?? "")) {
    return Response.json(
      { error: { code: "unauthorized", message: "Missing or invalid bearer token" } },
      { status: 401 },
    );
  }

  const { data, error } = await getSupabaseAdmin()
    .from("chats")
    .select("*")
    .order("parent_id", { ascending: true })
    .order("id", { ascending: true });

  if (error) {
    console.error("chats: query failed:", error.message);
    return Response.json(
      { error: { code: "internal", message: "Catalog unavailable" } },
      { status: 500 },
    );
  }

  const parsed = ChatsResponseSchema.safeParse({ data: data ?? [] });
  // Rows come from our own constrained inserts; a parse failure is a server fault.
  if (!parsed.success) {
    return Response.json(
      { error: { code: "internal", message: "Catalog unavailable" } },
      { status: 500 },
    );
  }
  return Response.json(parsed.data);
}
