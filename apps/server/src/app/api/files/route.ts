import { verifyBearerToken } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { FilesResponseSchema, MEDIA_TYPES } from "@tgarchive/shared";

export const dynamic = "force-dynamic";

function unauthorized(): Response {
  return Response.json(
    { error: { code: "unauthorized", message: "Missing or invalid bearer token" } },
    { status: 401 },
  );
}

function badRequest(message: string): Response {
  return Response.json({ error: { code: "invalid_query", message } }, { status: 400 });
}

function intParam(params: URLSearchParams, name: string, fallback: number): number | null {
  const raw = params.get(name);
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw)) return null; // null => invalid
  return Number(raw);
}

export async function GET(req: Request): Promise<Response> {
  if (!verifyBearerToken(req.headers.get("authorization"), process.env.DESKTOP_API_KEY ?? "")) {
    return unauthorized();
  }

  const params = new URL(req.url).searchParams;

  const mediaTypeRaw = params.get("media_type");
  let mediaType: string | undefined;
  if (mediaTypeRaw !== null) {
    if (!(MEDIA_TYPES as readonly string[]).includes(mediaTypeRaw)) {
      return badRequest(`media_type must be one of: ${MEDIA_TYPES.join(", ")}`);
    }
    mediaType = mediaTypeRaw;
  }

  // Optional visibility filter from the desktop's settings (spec
  // 2026-12-11-links-and-settings): comma-separated MEDIA_TYPES values.
  const typesRaw = params.get("types");
  let types: string[] | undefined;
  if (typesRaw !== null) {
    types = [...new Set(typesRaw.split(",").map((t) => t.trim()).filter(Boolean))];
    const valid = types.every((t) => (MEDIA_TYPES as readonly string[]).includes(t));
    if (!valid || types.length === 0) {
      return badRequest(`types must be a comma-separated list of: ${MEDIA_TYPES.join(", ")}`);
    }
  }

  const chatIdRaw = params.get("chat_id");
  let chatId: number | undefined;
  if (chatIdRaw !== null) {
    if (!/^-?\d+$/.test(chatIdRaw)) return badRequest("chat_id must be an integer");
    chatId = Number(chatIdRaw);
  }

  const limit = intParam(params, "limit", 50);
  const offset = intParam(params, "offset", 0);
  if (limit === null || offset === null) {
    return badRequest("limit and offset must be non-negative integers");
  }
  if (limit === 0) return badRequest("limit must be a positive integer");
  const clampedLimit = Math.min(limit, 100);

  const qRaw = params.get("q");
  const q = qRaw === null ? undefined : qRaw.trim().replace(/[(),]/g, "");
  const search = q && q.length > 0 ? q : undefined;

  let query = getSupabaseAdmin().from("media_files").select("*", { count: "exact" });
  if (search) query = query.or(`file_name.ilike.%${search}%,caption.ilike.%${search}%`);
  if (mediaType) query = query.eq("media_type", mediaType);
  if (types) query = query.in("media_type", types);
  if (chatId !== undefined) query = query.eq("chat_id", chatId);
  query = query
    .order("message_date", { ascending: false })
    .order("message_id", { ascending: false })
    .range(offset, offset + clampedLimit - 1);

  const { data, error, count } = await query;
  if (error) {
    console.error("files: query failed:", error.message);
    return Response.json(
      { error: { code: "internal", message: "Catalog unavailable" } },
      { status: 500 },
    );
  }

  const parsed = FilesResponseSchema.safeParse({
    data: data ?? [],
    pagination: { total: count ?? 0, limit: clampedLimit, offset },
  });
  // Rows come from our own constrained inserts; a parse failure is a server fault.
  if (!parsed.success) {
    return Response.json(
      { error: { code: "internal", message: "Catalog unavailable" } },
      { status: 500 },
    );
  }
  return Response.json(parsed.data);
}
