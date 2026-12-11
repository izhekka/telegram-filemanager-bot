import { redeemCode } from "@/lib/chat-login";
import { LoginRequestSchema, LoginResponseSchema } from "@tgarchive/shared";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    // falls through to the 400 below
  }
  const parsed = LoginRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: { code: "invalid_query", message: 'Body must be {"code": string}' } },
      { status: 400 },
    );
  }

  const result = await redeemCode(parsed.data.code);
  if (!result) {
    return Response.json(
      { error: { code: "invalid_code", message: "Invalid or expired code" } },
      { status: 401 },
    );
  }
  return Response.json(LoginResponseSchema.parse(result));
}
