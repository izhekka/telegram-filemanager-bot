import { verifyBearerToken } from "@/lib/auth";
import { ConfigResponseSchema } from "@tgarchive/shared";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  if (!verifyBearerToken(req.headers.get("authorization"), process.env.DESKTOP_API_KEY ?? "")) {
    return Response.json(
      { error: { code: "unauthorized", message: "Missing or invalid bearer token" } },
      { status: 401 },
    );
  }

  const apiId = process.env.TELEGRAM_API_ID;
  const apiHash = process.env.TELEGRAM_API_HASH;
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!apiId || !apiHash || !botToken || !webhookSecret) {
    return Response.json(
      {
        error: {
          code: "config_missing",
          message: "Server Telegram credentials are not configured",
        },
      },
      { status: 500 },
    );
  }

  const parsed = ConfigResponseSchema.safeParse({
    api_id: Number(apiId),
    api_hash: apiHash,
    bot_token: botToken,
    webhook_secret: webhookSecret,
  });
  // Non-numeric TELEGRAM_API_ID etc. still gets the error envelope.
  if (!parsed.success) {
    return Response.json(
      {
        error: {
          code: "config_missing",
          message: "Server Telegram credentials are invalid (check api_id)",
        },
      },
      { status: 500 },
    );
  }
  return Response.json(parsed.data);
}
