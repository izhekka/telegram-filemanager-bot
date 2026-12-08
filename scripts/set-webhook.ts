// Run: pnpm set-webhook [--dry-run]
// Reads TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, PUBLIC_BASE_URL from .env (repo root).
import "dotenv/config";
import { buildSetWebhookPayload } from "../apps/server/src/lib/set-webhook-payload";

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const baseUrl = process.env.PUBLIC_BASE_URL;
  if (!token || !secret || !baseUrl) {
    console.error(
      "Missing env: need TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, PUBLIC_BASE_URL in .env",
    );
    process.exit(1);
  }

  const payload = buildSetWebhookPayload(baseUrl, secret);

  if (process.argv.includes("--dry-run")) {
    console.log(JSON.stringify({ ...payload, secret_token: "***" }, null, 2));
    return;
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  console.log(res.status, JSON.stringify(await res.json()));
}

void main();
