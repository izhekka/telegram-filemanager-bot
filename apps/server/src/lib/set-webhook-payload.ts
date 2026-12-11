export function buildSetWebhookPayload(baseUrl: string, secret: string) {
  return {
    url: `${baseUrl.replace(/\/+$/, "")}/api/webhook`,
    secret_token: secret,
    allowed_updates: ["message", "edited_message", "channel_post", "edited_channel_post", "my_chat_member"],
    drop_pending_updates: false,
    max_connections: 40,
  };
}
