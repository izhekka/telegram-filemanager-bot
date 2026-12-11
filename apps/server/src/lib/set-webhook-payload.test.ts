import { buildSetWebhookPayload } from "./set-webhook-payload";

test("payload matches the spec's setWebhook contract", () => {
  expect(buildSetWebhookPayload("https://tg.example.com", "s".repeat(32))).toEqual({
    url: "https://tg.example.com/api/webhook",
    secret_token: "s".repeat(32),
    allowed_updates: ["message", "edited_message", "channel_post", "edited_channel_post", "my_chat_member"],
    drop_pending_updates: false,
    max_connections: 40,
  });
});

test("trailing slash on baseUrl is normalized", () => {
  expect(buildSetWebhookPayload("https://tg.example.com/", "x").url).toBe(
    "https://tg.example.com/api/webhook",
  );
});
