import { extractBotRemoval, extractCommand } from "./bot-commands";

const msg = (text: string, extra: Record<string, unknown> = {}) => ({
  message: { text, chat: { id: -1001 }, from: { id: 7 }, ...extra },
});

test("parses /login and /logout, with bot suffix and arguments", () => {
  expect(extractCommand(msg("/login"))).toMatchObject({ name: "login", chatId: -1001, fromId: 7 });
  expect(extractCommand(msg("/login@MyBot"))?.name).toBe("login");
  expect(extractCommand(msg("/logout now"))?.name).toBe("logout");
  expect(extractCommand(msg("/LOGIN"))?.name).toBe("login");
});

test("ignores other text, commands with a suffix word, and non-messages", () => {
  expect(extractCommand(msg("hello"))).toBeNull();
  expect(extractCommand(msg("/loginx"))).toBeNull();
  expect(extractCommand(msg("please /login"))).toBeNull();
  expect(extractCommand({})).toBeNull();
  expect(extractCommand(null)).toBeNull();
});

test("keeps topic id and flags anonymous admins (sender_chat = the group)", () => {
  const c = extractCommand(msg("/login", { message_thread_id: 5, sender_chat: { id: -1001 } }));
  expect(c).toMatchObject({ threadId: 5, anonymousAdmin: true });
  expect(extractCommand(msg("/login"))?.anonymousAdmin).toBe(false);
});

test("bot removal: only left/kicked", () => {
  const upd = (status: string) => ({
    my_chat_member: { chat: { id: -1001 }, new_chat_member: { status } },
  });
  expect(extractBotRemoval(upd("kicked"))).toBe(-1001);
  expect(extractBotRemoval(upd("left"))).toBe(-1001);
  expect(extractBotRemoval(upd("member"))).toBeNull();
  expect(extractBotRemoval({})).toBeNull();
});
