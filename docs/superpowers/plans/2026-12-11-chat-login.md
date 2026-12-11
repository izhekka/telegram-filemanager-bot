# Chat login (per-chat access tokens) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the shared `DESKTOP_API_KEY` with per-chat access tokens issued by a bot `/login` code, and make the desktop app connect to chats with that code.

**Architecture:** The webhook handles `/login` and `/logout` (admins only), stores 2-minute single-use codes and hashed access tokens in Supabase, and purges a chat's data when the bot is removed. `POST /api/login` swaps a code for a token. Every catalog route authenticates by token and filters to that token's chat. The desktop keeps one saved entry per connected chat (same `settings.json`, same entry list), shows one chat at a time, and sends that entry's token.

**Tech Stack:** Next.js 16 route handlers + vitest 5, Supabase (PostgREST), zod 3 (`@tgarchive/shared`), Tauri 2 (Rust, reqwest, axum for tests), React 19 + vitest + Testing Library.

## Global Constraints

Copied from `docs/superpowers/specs/2026-12-11-chat-login-design.md`:

- `DESKTOP_API_KEY` is removed. `TEAM_CHAT_IDS` is removed.
- Only group admins (`creator` / `administrator` via `getChatMember`) can run `/login` and `/logout`.
- Code: 6 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, shown `XXX-XXX`, valid 2 minutes, single use; a new `/login` replaces that chat's older code; input case-insensitive, dash ignored.
- Tokens never expire; `/logout` deletes all of a chat's tokens; several tokens per chat allowed.
- Bot removed from a group (`my_chat_member` → `left` / `kicked`) deletes that chat's `media_files`, `chats`, `access_tokens`, `login_codes`.
- Wire contract is additive-only: new schemas only, nothing removed or renamed in `packages/shared`.
- Route handlers use plain `Response.json(...)`, never import from `next/server`. Error envelope `{ error: { code, message } }`. Never log tokens or keys.
- No guess rate limiting (out of scope). `/api/config` still returns bot credentials to any valid token.
- Conventional commits, one commit per task. Never merge or push without the owner's approval. Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Work on branch `feature/chat-login`.

## File Structure

Server (`apps/server`):

| File | Responsibility |
|---|---|
| `supabase/migrations/0004_chat_login.sql` (new) | `login_codes`, `access_tokens` tables |
| `src/lib/login-code.ts` (new) | pure: code alphabet/generate/normalize/format, token generate/hash |
| `src/lib/test-supabase.ts` (new) | test helper: fake supabase client that records calls |
| `src/lib/tokens.ts` (new) | `authenticate(req)` → `{chatId}` or null |
| `src/lib/chat-login.ts` (new) | DB + bot flows: `issueCode`, `redeemCode`, `handleCommand`, `purgeChat` |
| `src/lib/bot-api.ts` (new) | Telegram Bot API: `sendMessage`, `isChatAdmin` |
| `src/lib/bot-commands.ts` (new) | pure update parsing: `extractCommand`, `extractBotRemoval` |
| `src/app/api/login/route.ts` (new) | `POST /api/login` |
| `src/lib/auth.ts` (modify) | keep `verifyTelegramSecret` only |
| `src/app/api/{files,chats,config}/route.ts` (modify) | token auth + chat filter |
| `src/app/api/webhook/route.ts` (modify) | commands, bot removal, no allowlist |
| `src/lib/set-webhook-payload.ts` (modify) | add `my_chat_member` |

Shared: `packages/shared/src/schemas.ts` (add login schemas).

Desktop (`apps/desktop`): `src-tauri/src/{settings,types,api,commands,lib}.rs`, `src/lib/tauri.ts`, `src/components/CodeInput.tsx` (new), `src/components/ConnectChatScreen.tsx` (new, replaces `ServerFormScreen.tsx`), `FirstRunGate.tsx`, `AppSidebar.tsx`, `App.tsx`, `src/mocks/mockRuntime.ts`.

Test commands: server `pnpm --filter server test`; shared `pnpm --filter @tgarchive/shared test`; desktop frontend `pnpm --filter desktop test`; Rust `cd apps/desktop/src-tauri && cargo test`.

---

### Task 1: Migration and shared login schemas

**Files:**
- Create: `apps/server/supabase/migrations/0004_chat_login.sql`
- Modify: `packages/shared/src/schemas.ts` (append)
- Test: `packages/shared/src/schemas.test.ts` (append)

**Interfaces:**
- Produces: `LoginRequestSchema` (`{code: string}`), `LoginResponseSchema` (`{token: string, chat: {id: number, title: string}}`), types `LoginRequest`, `LoginResponse`; tables `login_codes(code pk, chat_id unique, expires_at)`, `access_tokens(token_hash pk, chat_id, created_at)`.

- [ ] **Step 1: Write the failing test** — append to `packages/shared/src/schemas.test.ts`:

```ts
import { LoginRequestSchema, LoginResponseSchema } from "./schemas";

test("login request needs a non-empty code", () => {
  expect(LoginRequestSchema.safeParse({ code: "ABC-DEF" }).success).toBe(true);
  expect(LoginRequestSchema.safeParse({ code: "" }).success).toBe(false);
  expect(LoginRequestSchema.safeParse({}).success).toBe(false);
});

test("login response carries token and chat", () => {
  const ok = { token: "t", chat: { id: -1001, title: "Team" } };
  expect(LoginResponseSchema.safeParse(ok).success).toBe(true);
  expect(LoginResponseSchema.safeParse({ token: "t" }).success).toBe(false);
});
```

(If the file already imports from `./schemas`, merge the import instead of duplicating it.)

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @tgarchive/shared test`
Expected: FAIL — `LoginRequestSchema` is not exported.

- [ ] **Step 3: Implement** — append to `packages/shared/src/schemas.ts`:

```ts
export const LoginRequestSchema = z.object({ code: z.string().min(1).max(32) });
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const LoginResponseSchema = z.object({
  token: z.string(),
  chat: z.object({ id: z.number().int(), title: z.string() }),
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;
```

Create `apps/server/supabase/migrations/0004_chat_login.sql`:

```sql
-- Chat login: short-lived login codes and per-chat access tokens.
-- Additive. Deny-by-default RLS (no policies), like the other tables.

create table if not exists public.login_codes (
  code        text         primary key,          -- 6 chars, uppercase, no dash
  chat_id     bigint       not null unique,      -- one live code per chat
  expires_at  timestamptz  not null
);

create table if not exists public.access_tokens (
  token_hash  text         primary key,          -- sha256 hex; the token itself is never stored
  chat_id     bigint       not null,
  created_at  timestamptz  not null default now()
);

create index if not exists access_tokens_chat_idx
  on public.access_tokens (chat_id);

alter table public.login_codes   enable row level security;
alter table public.access_tokens enable row level security;
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter @tgarchive/shared test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/supabase/migrations/0004_chat_login.sql packages/shared/src
git commit -m "feat(shared): login schemas and chat-login migration

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Pure code and token helpers + fake supabase test helper

**Files:**
- Create: `apps/server/src/lib/login-code.ts`, `apps/server/src/lib/test-supabase.ts`
- Test: `apps/server/src/lib/login-code.test.ts`

**Interfaces:**
- Produces (`login-code.ts`):
  - `CODE_TTL_MS: number` (120000)
  - `generateCode(): string` — 6 chars from the alphabet
  - `normalizeCode(input: string): string | null` — uppercase, strip non-alphanumerics, return the 6-char code or `null` if not a valid code
  - `formatCode(code: string): string` — `ABC-DEF`
  - `generateToken(): string` — 32 random bytes, base64url
  - `hashToken(token: string): string` — sha256 hex
- Produces (`test-supabase.ts`): `fakeSupabase(results?)` → `{ from, calls }`. `results[table]` is one `{data, error}` result, or an array consumed one per `from(table)` call (last one repeats). `calls` is `{table, ops: [method, args][]}[]`.

- [ ] **Step 1: Write the failing test** — `apps/server/src/lib/login-code.test.ts`:

```ts
import {
  CODE_TTL_MS,
  formatCode,
  generateCode,
  generateToken,
  hashToken,
  normalizeCode,
} from "./login-code";

test("codes are 6 chars from the safe alphabet", () => {
  for (let i = 0; i < 200; i++) {
    expect(generateCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  }
});

test("ttl is 2 minutes", () => {
  expect(CODE_TTL_MS).toBe(120_000);
});

test("normalize is case-insensitive and ignores dash and spaces", () => {
  expect(normalizeCode("abc-def")).toBe("ABCDEF");
  expect(normalizeCode(" a b c d e f ")).toBe("ABCDEF");
});

test("normalize rejects wrong length or ambiguous characters", () => {
  expect(normalizeCode("ABCDE")).toBeNull();
  expect(normalizeCode("ABCDEFG")).toBeNull();
  expect(normalizeCode("ABC-DE0")).toBeNull(); // 0 is not in the alphabet
  expect(normalizeCode("")).toBeNull();
});

test("format inserts the dash", () => {
  expect(formatCode("ABCDEF")).toBe("ABC-DEF");
});

test("tokens are long, unique, url-safe; hash is stable sha256 hex", () => {
  const a = generateToken();
  const b = generateToken();
  expect(a).not.toBe(b);
  expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(hashToken("x")).toBe(hashToken("x"));
  expect(hashToken("x")).toMatch(/^[0-9a-f]{64}$/);
  expect(hashToken("x")).not.toBe(hashToken("y"));
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter server test -- login-code`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** — `apps/server/src/lib/login-code.ts`:

```ts
import { createHash, randomBytes, randomInt } from "node:crypto";

export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 symbols, no 0/O/1/I
export const CODE_LENGTH = 6;
export const CODE_TTL_MS = 2 * 60 * 1000;

export function generateCode(): string {
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** User input -> canonical code, or null when it cannot be a valid code. */
export function normalizeCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(code) ? code : null;
}

export function formatCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
```

`apps/server/src/lib/test-supabase.ts`:

```ts
/* Test helper only. A fake supabase-js client: every chained call is recorded,
 * awaiting the chain yields the configured result for that table. */
type Result = { data?: unknown; error?: unknown };
export type Call = { table: string; ops: [string, unknown[]][] };

export function fakeSupabase(results: Record<string, Result | Result[]> = {}) {
  const calls: Call[] = [];
  const used: Record<string, number> = {};
  const from = (table: string) => {
    const call: Call = { table, ops: [] };
    calls.push(call);
    const n = used[table] ?? 0;
    used[table] = n + 1;
    const cfg = results[table];
    const result: Result = Array.isArray(cfg)
      ? (cfg[Math.min(n, cfg.length - 1)] ?? { data: null, error: null })
      : (cfg ?? { data: null, error: null });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === "then") {
            return (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
              Promise.resolve({ data: null, error: null, ...result }).then(ok, err);
          }
          return (...args: unknown[]) => {
            call.ops.push([String(prop), args]);
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { from, calls };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter server test -- login-code`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/lib/login-code.ts apps/server/src/lib/login-code.test.ts apps/server/src/lib/test-supabase.ts
git commit -m "feat(server): login code and token helpers

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Token authentication

**Files:**
- Create: `apps/server/src/lib/tokens.ts`
- Test: `apps/server/src/lib/tokens.test.ts`

**Interfaces:**
- Consumes: `hashToken` (Task 2), `getSupabaseAdmin`, `fakeSupabase`.
- Produces: `authenticate(req: Request): Promise<{ chatId: number } | null>` — reads `Authorization: Bearer <token>`, looks up `access_tokens.token_hash`.

- [ ] **Step 1: Write the failing test** — `apps/server/src/lib/tokens.test.ts`:

```ts
import { vi } from "vitest";
import { fakeSupabase } from "./test-supabase";
import { hashToken } from "./login-code";

const mocks = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => mocks.db }));

import { authenticate } from "./tokens";

const req = (auth?: string) =>
  new Request("http://localhost/x", { headers: auth ? { authorization: auth } : {} });

test("no header or wrong scheme: null, no DB call", async () => {
  const fake = fakeSupabase();
  mocks.db = fake;
  expect(await authenticate(req())).toBeNull();
  expect(await authenticate(req("Basic abc"))).toBeNull();
  expect(await authenticate(req("Bearer "))).toBeNull();
  expect(fake.calls).toHaveLength(0);
});

test("known token: returns its chat id, looked up by hash", async () => {
  const fake = fakeSupabase({ access_tokens: { data: { chat_id: -1001 } } });
  mocks.db = fake;
  expect(await authenticate(req("Bearer tok123"))).toEqual({ chatId: -1001 });
  expect(fake.calls[0].table).toBe("access_tokens");
  expect(fake.calls[0].ops).toContainEqual(["eq", ["token_hash", hashToken("tok123")]]);
});

test("unknown token or DB error: null", async () => {
  mocks.db = fakeSupabase({ access_tokens: { data: null } });
  expect(await authenticate(req("Bearer nope"))).toBeNull();
  mocks.db = fakeSupabase({ access_tokens: { error: new Error("boom") } });
  expect(await authenticate(req("Bearer x"))).toBeNull();
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter server test -- tokens`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** — `apps/server/src/lib/tokens.ts`:

```ts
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
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter server test -- tokens`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/lib/tokens.ts apps/server/src/lib/tokens.test.ts
git commit -m "feat(server): authenticate requests by per-chat access token

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Bot API client, command parsing, chat-login flows

**Files:**
- Create: `apps/server/src/lib/bot-api.ts`, `apps/server/src/lib/bot-commands.ts`, `apps/server/src/lib/chat-login.ts`
- Test: `apps/server/src/lib/bot-commands.test.ts`, `apps/server/src/lib/bot-api.test.ts`, `apps/server/src/lib/chat-login.test.ts`

**Interfaces:**
- Consumes: `generateCode`, `normalizeCode`, `formatCode`, `generateToken`, `hashToken`, `CODE_TTL_MS` (Task 2); `fakeSupabase`.
- Produces:
  - `bot-commands.ts`: `type BotCommand = { name: "login" | "logout"; chatId: number; fromId?: number; anonymousAdmin: boolean; threadId?: number }`; `extractCommand(update: unknown): BotCommand | null`; `extractBotRemoval(update: unknown): number | null`.
  - `bot-api.ts`: `sendMessage(chatId: number, text: string, threadId?: number): Promise<void>` (never throws); `isChatAdmin(chatId: number, userId: number): Promise<boolean>` (false on any failure).
  - `chat-login.ts`: `issueCode(chatId): Promise<string | null>`; `redeemCode(raw: string): Promise<{token: string; chat: {id: number; title: string}} | null>`; `handleCommand(cmd: BotCommand): Promise<void>`; `purgeChat(chatId: number): Promise<void>`.

- [ ] **Step 1: Write the failing tests**

`apps/server/src/lib/bot-commands.test.ts`:

```ts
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
```

`apps/server/src/lib/bot-api.test.ts`:

```ts
import { afterEach, beforeEach, vi } from "vitest";
import { isChatAdmin, sendMessage } from "./bot-api";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "BOT:TOKEN");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

test("isChatAdmin: creator and administrator are admins", async () => {
  fetchMock.mockResolvedValueOnce(json({ result: { status: "administrator" } }));
  expect(await isChatAdmin(-1001, 7)).toBe(true);
  fetchMock.mockResolvedValueOnce(json({ result: { status: "creator" } }));
  expect(await isChatAdmin(-1001, 7)).toBe(true);
  expect(fetchMock.mock.calls[0][0]).toContain("/botBOT:TOKEN/getChatMember?chat_id=-1001&user_id=7");
});

test("isChatAdmin: member, HTTP error and network error are not admins", async () => {
  fetchMock.mockResolvedValueOnce(json({ result: { status: "member" } }));
  expect(await isChatAdmin(-1001, 7)).toBe(false);
  fetchMock.mockResolvedValueOnce(json({}, false));
  expect(await isChatAdmin(-1001, 7)).toBe(false);
  fetchMock.mockRejectedValueOnce(new Error("down"));
  expect(await isChatAdmin(-1001, 7)).toBe(false);
});

test("sendMessage posts chat_id, text and topic id; never throws", async () => {
  fetchMock.mockResolvedValueOnce(json({ ok: true }));
  await sendMessage(-1001, "hi", 5);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toContain("/botBOT:TOKEN/sendMessage");
  expect(JSON.parse(init.body)).toEqual({ chat_id: -1001, text: "hi", message_thread_id: 5 });
  fetchMock.mockRejectedValueOnce(new Error("down"));
  await expect(sendMessage(-1001, "hi")).resolves.toBeUndefined();
});
```

`apps/server/src/lib/chat-login.test.ts`:

```ts
import { beforeEach, vi } from "vitest";
import { fakeSupabase } from "./test-supabase";
import { hashToken } from "./login-code";

const mocks = vi.hoisted(() => ({
  db: null as unknown,
  sendMessage: vi.fn(),
  isChatAdmin: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => mocks.db }));
vi.mock("@/lib/bot-api", () => ({
  sendMessage: mocks.sendMessage,
  isChatAdmin: mocks.isChatAdmin,
}));

import { handleCommand, issueCode, purgeChat, redeemCode } from "./chat-login";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = fakeSupabase();
});

const cmd = (over: Record<string, unknown> = {}) =>
  ({ name: "login", chatId: -1001, fromId: 7, anonymousAdmin: false, ...over }) as never;

test("issueCode upserts one code per chat with a 2-minute expiry", async () => {
  const fake = fakeSupabase({ login_codes: { error: null } });
  mocks.db = fake;
  const before = Date.now();
  const code = await issueCode(-1001);
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  const [op, args] = fake.calls[0].ops[0];
  expect(op).toBe("upsert");
  const row = args[0] as { code: string; chat_id: number; expires_at: string };
  expect(row.code).toBe(code);
  expect(row.chat_id).toBe(-1001);
  expect(Date.parse(row.expires_at) - before).toBeGreaterThan(119_000);
  expect(Date.parse(row.expires_at) - before).toBeLessThanOrEqual(121_000);
  expect(args[1]).toEqual({ onConflict: "chat_id" });
});

test("issueCode retries a code collision, gives up on other errors", async () => {
  mocks.db = fakeSupabase({
    login_codes: [{ error: { code: "23505", message: "dup" } }, { error: null }],
  });
  expect(await issueCode(-1001)).not.toBeNull();
  mocks.db = fakeSupabase({ login_codes: { error: { code: "XX", message: "boom" } } });
  expect(await issueCode(-1001)).toBeNull();
});

test("redeemCode: valid code is deleted (single use) and a hashed token is stored", async () => {
  const fake = fakeSupabase({
    login_codes: { data: { chat_id: -1001 } },
    chats: { data: { name: "Design Team" } },
    access_tokens: { error: null },
  });
  mocks.db = fake;
  const res = await redeemCode("abc-def");
  expect(res).not.toBeNull();
  expect(res!.chat).toEqual({ id: -1001, title: "Design Team" });
  const del = fake.calls.find((c) => c.table === "login_codes")!;
  expect(del.ops.map((o) => o[0])).toEqual(["delete", "eq", "gt", "select", "maybeSingle"]);
  expect(del.ops[1][1]).toEqual(["code", "ABCDEF"]);
  const ins = fake.calls.find((c) => c.table === "access_tokens")!;
  expect(ins.ops[0][0]).toBe("insert");
  expect((ins.ops[0][1][0] as { token_hash: string }).token_hash).toBe(hashToken(res!.token));
});

test("redeemCode: falls back to the chat id as title", async () => {
  mocks.db = fakeSupabase({
    login_codes: { data: { chat_id: -1001 } },
    chats: { data: null },
    access_tokens: { error: null },
  });
  expect((await redeemCode("ABCDEF"))!.chat.title).toBe("-1001");
});

test("redeemCode: bad format, unknown/expired/used code: null, no token inserted", async () => {
  const fake = fakeSupabase({ login_codes: { data: null } });
  mocks.db = fake;
  expect(await redeemCode("nope")).toBeNull();
  expect(fake.calls).toHaveLength(0); // bad format never touches the DB
  expect(await redeemCode("ABCDEF")).toBeNull();
  expect(fake.calls.some((c) => c.table === "access_tokens")).toBe(false);
});

test("/login by an admin: code posted in the same topic", async () => {
  mocks.isChatAdmin.mockResolvedValue(true);
  mocks.db = fakeSupabase({ login_codes: { error: null } });
  await handleCommand(cmd({ threadId: 5 }));
  const [chatId, text, thread] = mocks.sendMessage.mock.calls[0];
  expect(chatId).toBe(-1001);
  expect(text).toMatch(/^Login code: [A-Z2-9]{3}-[A-Z2-9]{3} \(valid 2 min\)$/);
  expect(thread).toBe(5);
});

test("/login by a non-admin: refused, no code stored", async () => {
  mocks.isChatAdmin.mockResolvedValue(false);
  const fake = fakeSupabase();
  mocks.db = fake;
  await handleCommand(cmd());
  expect(mocks.sendMessage.mock.calls[0][1]).toBe("Admins only.");
  expect(fake.calls).toHaveLength(0);
});

test("anonymous admin skips the getChatMember check", async () => {
  mocks.db = fakeSupabase({ login_codes: { error: null } });
  await handleCommand(cmd({ anonymousAdmin: true, fromId: undefined }));
  expect(mocks.isChatAdmin).not.toHaveBeenCalled();
  expect(mocks.sendMessage.mock.calls[0][1]).toMatch(/^Login code:/);
});

test("/login in a private chat: told to use a group", async () => {
  await handleCommand(cmd({ chatId: 123 }));
  expect(mocks.sendMessage.mock.calls[0][1]).toBe("Use this command in a group.");
  expect(mocks.isChatAdmin).not.toHaveBeenCalled();
});

test("/logout by an admin deletes the chat's tokens", async () => {
  mocks.isChatAdmin.mockResolvedValue(true);
  const fake = fakeSupabase({ access_tokens: { error: null } });
  mocks.db = fake;
  await handleCommand(cmd({ name: "logout" }));
  expect(fake.calls[0].table).toBe("access_tokens");
  expect(fake.calls[0].ops).toEqual([["delete", []], ["eq", ["chat_id", -1001]]]);
  expect(mocks.sendMessage.mock.calls[0][1]).toBe("Logged out all apps.");
});

test("purgeChat clears tokens, codes, media and structure of that chat", async () => {
  const fake = fakeSupabase();
  mocks.db = fake;
  await purgeChat(-1001);
  expect(fake.calls.map((c) => c.table)).toEqual([
    "access_tokens",
    "login_codes",
    "media_files",
    "chats",
  ]);
  const chats = fake.calls.find((c) => c.table === "chats")!;
  expect(chats.ops).toContainEqual(["or", ["id.eq.-1001,parent_id.eq.-1001"]]);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter server test -- bot-commands bot-api chat-login`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`apps/server/src/lib/bot-commands.ts`:

```ts
export type BotCommand = {
  name: "login" | "logout";
  chatId: number;
  fromId?: number;
  /** Anonymous group admin: Telegram sets sender_chat to the group itself. */
  anonymousAdmin: boolean;
  threadId?: number;
};

type Msg = {
  text?: string;
  from?: { id: number };
  chat?: { id: number };
  sender_chat?: { id: number };
  message_thread_id?: number;
};

const COMMAND = /^\/(login|logout)(?:@\w+)?(?:\s|$)/i;

export function extractCommand(update: unknown): BotCommand | null {
  const m = (update as { message?: Msg } | null)?.message;
  if (!m?.text || !m.chat) return null;
  const hit = COMMAND.exec(m.text);
  if (!hit) return null;
  return {
    name: hit[1].toLowerCase() as "login" | "logout",
    chatId: m.chat.id,
    fromId: m.from?.id,
    anonymousAdmin: m.sender_chat?.id === m.chat.id,
    threadId: m.message_thread_id,
  };
}

/** Chat id the bot was removed from (left/kicked), else null. */
export function extractBotRemoval(update: unknown): number | null {
  const u = (
    update as {
      my_chat_member?: { chat?: { id: number }; new_chat_member?: { status?: string } };
    } | null
  )?.my_chat_member;
  const status = u?.new_chat_member?.status;
  return u?.chat && (status === "left" || status === "kicked") ? u.chat.id : null;
}
```

`apps/server/src/lib/bot-api.ts`:

```ts
// Telegram Bot API calls. The bot token is in the URL — never log URLs.
const url = (method: string) =>
  `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN ?? ""}/${method}`;

/** Best effort: failures are logged, never thrown (the webhook must not fail). */
export async function sendMessage(chatId: number, text: string, threadId?: number): Promise<void> {
  try {
    const res = await fetch(url("sendMessage"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        ...(threadId ? { message_thread_id: threadId } : {}),
      }),
    });
    if (!res.ok) console.error("bot-api: sendMessage HTTP", res.status);
  } catch (e) {
    console.error("bot-api: sendMessage failed:", (e as Error).message);
  }
}

/** creator / administrator => true. Any failure => false (fail closed). */
export async function isChatAdmin(chatId: number, userId: number): Promise<boolean> {
  try {
    const res = await fetch(`${url("getChatMember")}?chat_id=${chatId}&user_id=${userId}`);
    if (!res.ok) return false;
    const body = (await res.json()) as { result?: { status?: string } };
    const status = body.result?.status;
    return status === "creator" || status === "administrator";
  } catch {
    return false;
  }
}
```

`apps/server/src/lib/chat-login.ts`:

```ts
import { isChatAdmin, sendMessage } from "@/lib/bot-api";
import type { BotCommand } from "@/lib/bot-commands";
import {
  CODE_TTL_MS,
  formatCode,
  generateCode,
  generateToken,
  hashToken,
  normalizeCode,
} from "@/lib/login-code";
import { getSupabaseAdmin } from "@/lib/supabase";

/** New code for the chat (replaces its old one). null on failure. */
export async function issueCode(chatId: number): Promise<string | null> {
  const db = getSupabaseAdmin();
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = generateCode();
    const { error } = await db.from("login_codes").upsert(
      { code, chat_id: chatId, expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString() },
      { onConflict: "chat_id" },
    );
    if (!error) return code;
    if (error.code !== "23505") {
      console.error("login: issue code failed:", error.message);
      return null;
    }
    // 23505: that code is live for another chat — draw another.
  }
  return null;
}

/** Valid code -> consume it (single use) and mint a token for its chat. */
export async function redeemCode(
  raw: string,
): Promise<{ token: string; chat: { id: number; title: string } } | null> {
  const code = normalizeCode(raw);
  if (!code) return null;
  const db = getSupabaseAdmin();

  const { data, error } = await db
    .from("login_codes")
    .delete()
    .eq("code", code)
    .gt("expires_at", new Date().toISOString())
    .select("chat_id")
    .maybeSingle();
  if (error) console.error("login: redeem failed:", error.message);
  if (error || !data) return null;
  const chatId = Number(data.chat_id);

  const { data: chat } = await db
    .from("chats")
    .select("name")
    .eq("id", chatId)
    .eq("parent_id", 0)
    .maybeSingle();

  const token = generateToken();
  const { error: insertError } = await db
    .from("access_tokens")
    .insert({ token_hash: hashToken(token), chat_id: chatId });
  if (insertError) {
    console.error("login: token insert failed:", insertError.message);
    return null;
  }
  return { token, chat: { id: chatId, title: chat?.name ?? String(chatId) } };
}

export async function handleCommand(cmd: BotCommand): Promise<void> {
  const reply = (text: string) => sendMessage(cmd.chatId, text, cmd.threadId);

  if (cmd.chatId >= 0) return reply("Use this command in a group.");
  const admin =
    cmd.anonymousAdmin || (cmd.fromId !== undefined && (await isChatAdmin(cmd.chatId, cmd.fromId)));
  if (!admin) return reply("Admins only.");

  if (cmd.name === "login") {
    const code = await issueCode(cmd.chatId);
    return reply(
      code ? `Login code: ${formatCode(code)} (valid 2 min)` : "Could not create a code. Try again.",
    );
  }

  const { error } = await getSupabaseAdmin().from("access_tokens").delete().eq("chat_id", cmd.chatId);
  if (error) console.error("logout: delete failed:", error.message);
  return reply(error ? "Could not log out. Try again." : "Logged out all apps.");
}

/** The bot left/was kicked: drop everything stored for that chat. */
export async function purgeChat(chatId: number): Promise<void> {
  const db = getSupabaseAdmin();
  const steps = [
    db.from("access_tokens").delete().eq("chat_id", chatId), // access first
    db.from("login_codes").delete().eq("chat_id", chatId),
    db.from("media_files").delete().eq("chat_id", chatId),
    db.from("chats").delete().or(`id.eq.${chatId},parent_id.eq.${chatId}`),
  ];
  for (const step of steps) {
    const { error } = await step;
    if (error) console.error("purge: delete failed:", error.message);
  }
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter server test -- bot-commands bot-api chat-login`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/lib/bot-api.ts apps/server/src/lib/bot-api.test.ts apps/server/src/lib/bot-commands.ts apps/server/src/lib/bot-commands.test.ts apps/server/src/lib/chat-login.ts apps/server/src/lib/chat-login.test.ts
git commit -m "feat(server): login/logout commands, code redeem, chat purge

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: `POST /api/login`

**Files:**
- Create: `apps/server/src/app/api/login/route.ts`
- Test: `apps/server/src/app/api/login/route.test.ts`

**Interfaces:**
- Consumes: `redeemCode` (Task 4), `LoginRequestSchema`, `LoginResponseSchema` (Task 1).
- Produces: `POST /api/login` — `200 {token, chat:{id,title}}`; `401 invalid_code`; `400 invalid_query`.

- [ ] **Step 1: Write the failing test** — `apps/server/src/app/api/login/route.test.ts`:

```ts
import { beforeEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({ redeemCode: vi.fn() }));
vi.mock("@/lib/chat-login", () => ({ redeemCode: mocks.redeemCode }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => mocks.redeemCode.mockReset());

test("valid code: 200 with token and chat", async () => {
  mocks.redeemCode.mockResolvedValue({ token: "tok", chat: { id: -1001, title: "Team" } });
  const res = await post({ code: "abc-def" });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ token: "tok", chat: { id: -1001, title: "Team" } });
  expect(mocks.redeemCode).toHaveBeenCalledWith("abc-def");
});

test("wrong or expired code: 401 invalid_code", async () => {
  mocks.redeemCode.mockResolvedValue(null);
  const res = await post({ code: "ZZZ-ZZZ" });
  expect(res.status).toBe(401);
  expect((await res.json()).error.code).toBe("invalid_code");
});

test("bad body: 400 invalid_query, code never checked", async () => {
  for (const body of ["not json", {}, { code: "" }, { code: 5 }]) {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_query");
  }
  expect(mocks.redeemCode).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter server test -- api/login`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** — `apps/server/src/app/api/login/route.ts`:

```ts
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
```

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm --filter server test -- api/login`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/app/api/login
git commit -m "feat(server): POST /api/login swaps a code for an access token

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Token auth + per-chat filter on files, chats, config; drop the old key

**Files:**
- Modify: `apps/server/src/app/api/files/route.ts`, `apps/server/src/app/api/chats/route.ts`, `apps/server/src/app/api/config/route.ts`, `apps/server/src/lib/auth.ts`
- Modify tests: `apps/server/src/app/api/{files,chats,config}/route.test.ts`, `apps/server/src/lib/auth.test.ts`

**Interfaces:**
- Consumes: `authenticate` (Task 3).
- Produces: all three routes → `401 unauthorized` without a valid token; `/api/files` and `/api/chats` return only the token's chat. `auth.ts` exports only `verifyTelegramSecret`.

- [ ] **Step 1: Update the tests first (they must fail against the old code)**

In each of the three route tests, replace the `DESKTOP_API_KEY` setup with a mocked `authenticate`. At the top of each file (below the existing `vi.hoisted` supabase mock, add a second mock):

```ts
const auth = vi.hoisted(() => ({ authenticate: vi.fn() }));
vi.mock("@/lib/tokens", () => ({ authenticate: auth.authenticate }));
const CHAT = -1001234567890;
```

In `beforeEach`, delete `vi.stubEnv("DESKTOP_API_KEY", KEY)` and add `auth.authenticate.mockResolvedValue({ chatId: CHAT });`. Keep the existing `Authorization` headers in the helper `get()` (any string; `authenticate` is mocked).

Rewrite each file's "401 without bearer" test so it makes `auth.authenticate.mockResolvedValue(null)` and asserts 401 plus zero supabase calls.

Add to `chats/route.test.ts`: add `chain.or = vi.fn(() => chain);` to the mock chain and

```ts
test("only the token's chat: group row and its topics", async () => {
  await get();
  expect(mocks.chain.or).toHaveBeenCalledWith(
    `and(id.eq.${CHAT},parent_id.eq.0),parent_id.eq.${CHAT}`,
  );
});
```

Add to `files/route.test.ts` (use the file's existing chain-mock/helper names; if its chain has no recorded `eq`, add `chain.eq = vi.fn(() => chain)` like the other builder methods):

```ts
test("always filters to the token's chat, ignoring a chat_id query param", async () => {
  await get("?chat_id=-999"); // adapt to the file's request helper
  expect(mocks.chain.eq).toHaveBeenCalledWith("chat_id", CHAT);
  expect(mocks.chain.eq).not.toHaveBeenCalledWith("chat_id", -999);
});
```

Delete the existing `files` tests that assert `chat_id` validation (400 on a non-integer `chat_id`) or the `.eq("chat_id", <param>)` filter — that parameter no longer exists.

`apps/server/src/lib/auth.test.ts`: remove the `verifyBearerToken` and `parseTeamChatIds` tests and their imports; keep the two `verifyTelegramSecret` tests.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter server test -- api/files api/chats api/config lib/auth`
Expected: FAIL (routes still check `DESKTOP_API_KEY`; `@/lib/tokens` is not used).

- [ ] **Step 3: Implement**

`files/route.ts`: replace the import `verifyBearerToken` with `import { authenticate } from "@/lib/tokens";`. Replace the first lines of `GET`:

```ts
export async function GET(req: Request): Promise<Response> {
  const auth = await authenticate(req);
  if (!auth) return unauthorized();
```

Delete the whole `chatIdRaw` / `chatId` parsing block, and replace

```ts
  if (chatId !== undefined) query = query.eq("chat_id", chatId);
```

with

```ts
  query = query.eq("chat_id", auth.chatId); // the token's chat only
```

`chats/route.ts`: import `authenticate` instead of `verifyBearerToken`; first lines become

```ts
export async function GET(req: Request): Promise<Response> {
  const auth = await authenticate(req);
  if (!auth) {
    return Response.json(
      { error: { code: "unauthorized", message: "Missing or invalid bearer token" } },
      { status: 401 },
    );
  }
```

and add `.or(`and(id.eq.${auth.chatId},parent_id.eq.0),parent_id.eq.${auth.chatId}`)` after `.select("*")` in the query chain.

`config/route.ts`: import `authenticate`; the check becomes `if (!(await authenticate(req))) { …same 401 body… }`.

`auth.ts`: delete `verifyBearerToken` and `parseTeamChatIds`; keep `safeEqual` and `verifyTelegramSecret`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter server test -- api/files api/chats api/config lib/auth`
Expected: PASS. (The webhook test still references `parseTeamChatIds` indirectly through `TEAM_CHAT_IDS` — it is fixed in Task 7; do not run the full suite yet.)

- [ ] **Step 5: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): per-chat token auth on files, chats, config

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Webhook — commands, bot removal, no allowlist; setWebhook payload

**Files:**
- Modify: `apps/server/src/app/api/webhook/route.ts`, `apps/server/src/lib/set-webhook-payload.ts`
- Modify tests: `apps/server/src/app/api/webhook/route.test.ts`, `apps/server/src/lib/set-webhook-payload.test.ts`

**Interfaces:**
- Consumes: `extractCommand`, `extractBotRemoval` (Task 4), `handleCommand`, `purgeChat` (Task 4).
- Produces: webhook ingests every group chat (`chat_id < 0`); `/login`, `/logout` handled; bot removal purges.

- [ ] **Step 1: Update tests first**

`set-webhook-payload.test.ts`: change the expected `allowed_updates` to `["message", "edited_message", "channel_post", "edited_channel_post", "my_chat_member"]`.

`webhook/route.test.ts`: add a mock for the new module next to the supabase mock:

```ts
const chat = vi.hoisted(() => ({ handleCommand: vi.fn(), purgeChat: vi.fn() }));
vi.mock("@/lib/chat-login", () => chat);
```

In `beforeEach`: delete `vi.stubEnv("TEAM_CHAT_IDS", …)` and add `chat.handleCommand.mockReset(); chat.purgeChat.mockReset();`. Delete the existing test(s) about a non-allowlisted chat / empty `TEAM_CHAT_IDS` failing closed. Add:

```ts
test("every group is ingested without an allowlist", async () => {
  await post(videoUpdate); // fixture chat id is negative
  expect(mocks.upsert).toHaveBeenCalled();
});

test("a private chat (positive chat id) is never ingested", async () => {
  const priv = structuredClone(videoUpdate) as { message: { chat: { id: number } } };
  priv.message.chat.id = 555;
  await post(priv);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("/login is handed to the command handler, and the message is still ingested", async () => {
  await post({
    update_id: 1,
    message: {
      message_id: 9,
      date: 1700000000,
      text: "/login",
      chat: { id: -1001234567890, title: "Design Team", type: "supergroup" },
      from: { id: 7, first_name: "A" },
    },
  });
  expect(chat.handleCommand).toHaveBeenCalledWith(
    expect.objectContaining({ name: "login", chatId: -1001234567890, fromId: 7 }),
  );
  expect(mocks.upsert).toHaveBeenCalled(); // group title row is learned
});

test("bot removed from a group: chat purged, nothing ingested", async () => {
  await post({
    update_id: 2,
    my_chat_member: { chat: { id: -1001234567890 }, new_chat_member: { status: "kicked" } },
  });
  expect(chat.purgeChat).toHaveBeenCalledWith(-1001234567890);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("a command handler failure never fails the webhook", async () => {
  chat.handleCommand.mockRejectedValueOnce(new Error("boom"));
  const res = await post({
    update_id: 3,
    message: { message_id: 1, date: 1, text: "/login", chat: { id: -1001234567890, title: "T" }, from: { id: 7 } },
  });
  expect(res.status).toBe(200);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter server test -- webhook set-webhook`
Expected: FAIL.

- [ ] **Step 3: Implement**

`set-webhook-payload.ts`: `allowed_updates: ["message", "edited_message", "channel_post", "edited_channel_post", "my_chat_member"],`

`webhook/route.ts` — new imports and body after the JSON parse:

```ts
import { handleCommand, purgeChat } from "@/lib/chat-login";
import { extractBotRemoval, extractCommand } from "@/lib/bot-commands";
import { verifyTelegramSecret } from "@/lib/auth";
```

(remove `parseTeamChatIds` from the auth import), then replace everything from `const allowed = …` to the end of the function with:

```ts
  // Bot removed from a group: drop everything stored for it.
  const removedFrom = extractBotRemoval(update);
  if (removedFrom !== null) {
    try {
      await purgeChat(removedFrom);
    } catch (e) {
      console.error("webhook: purge failed:", (e as Error).message);
    }
    return Response.json({ ok: true });
  }

  // /login, /logout. The message is still ingested below (it teaches the
  // group title). A failure here must never fail the webhook.
  const command = extractCommand(update);
  if (command) {
    try {
      await handleCommand(command);
    } catch (e) {
      console.error("webhook: command failed:", (e as Error).message);
    }
  }

  // Groups, supergroups and channels have negative Bot-API chat ids; private
  // chats are positive and never archived.
  // Media row (if any) plus every link row, in one upsert under the widened
  // dedup key — sibling link rows of one message must all survive.
  const rows = [extractMediaFile(update), ...extractLinks(update)].filter(
    (r): r is NonNullable<typeof r> => r !== null && r.chat_id < 0,
  );
  if (rows.length > 0) {
    const { error } = await getSupabaseAdmin()
      .from("media_files")
      .upsert(rows, { onConflict: "chat_id,message_id,file_unique_id" });
    if (error) {
      // Never fail the webhook: Telegram would retry a successful ingest.
      console.error("webhook: upsert failed:", error.message);
    }
  }

  // Group/topic structure — same rule, same never-fail rule.
  for (const write of extractChatStructure(update)) {
    if (write.chat_id >= 0) continue;
    const { error } = await getSupabaseAdmin()
      .from("chats")
      .upsert(write.row, {
        onConflict: "id,parent_id",
        // Only placeholders need it: never clobber a learned name.
        ...(write.ignoreDuplicates ? { ignoreDuplicates: true } : {}),
      });
    if (error) {
      console.error("webhook: chats upsert failed:", error.message);
    }
  }

  return Response.json({ ok: true });
}
```

- [ ] **Step 4: Run the whole server suite**

Run: `pnpm --filter server test && pnpm --filter server build`
Expected: all PASS, build succeeds. Fix any remaining reference to the removed helpers the compiler reports.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src
git commit -m "feat(server): webhook handles /login, /logout, bot removal; drop allowlist

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Remove the old key from scripts, env and docs

**Files:**
- Delete: `scripts/new-api-key.ts`
- Modify: root `package.json` (remove the `new-api-key` script), `apps/server/.env.example`, `docs/runbook.md`, `apps/server/docs/architecture.md`, `apps/server/docs/data.md`, `apps/server/README.md`, root `AGENTS.md`, `apps/server/AGENTS.md`, and any other tracked file the check below reports.

- [ ] **Step 1: Find leftovers**

Run (narrowed to doc/config/code file types so the secret-guard hook accepts it):

```bash
grep -rnE --include=*.md --include=*.ts --include=*.tsx --include=*.json --include=*.yml --include=*.rs --include=*.example --exclude-dir=node_modules --exclude-dir=target --exclude-dir=.next --exclude-dir=.git --exclude-dir=superpowers "DESKTOP_API_KEY|TEAM_CHAT_IDS|new-api-key|8 env vars|parseTeamChatIds|verifyBearerToken" apps packages scripts docs package.json AGENTS.md README.md
```

(If the hook still refuses the recursive search, run the same with `rg -g '!{.env*,*.env,*.pem,*.key}'`.)

- [ ] **Step 2: Edit each hit**

- `.env.example`: delete the `TEAM_CHAT_IDS=` and `DESKTOP_API_KEY=` lines (6 vars remain: `TELEGRAM_WEBHOOK_SECRET`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_BOT_TOKEN`).
- Every "8 env vars" mention becomes "6 env vars".
- `architecture.md`: rewrite the routes table rows for `/api/files`, `/api/chats`, `/api/config` (auth = "Bearer access token → chat", responses filtered to that chat; `chat_id` param ignored), add rows for `POST /api/login` and the webhook commands (`/login`, `/logout`, `my_chat_member` purge), drop `TEAM_CHAT_IDS` from the webhook row and the integrations table, add `tokens.ts`, `login-code.ts`, `chat-login.ts`, `bot-api.ts`, `bot-commands.ts` to the lib table, remove `parseTeamChatIds` / `verifyBearerToken` from `auth.ts`, remove `pnpm new-api-key` from ops scripts, add error code `invalid_code`.
- `data.md`: document `login_codes` and `access_tokens` (RLS deny-all, hash-only tokens, one live code per chat).
- `runbook.md`: remove `DESKTOP_API_KEY` / `TEAM_CHAT_IDS` steps; add: apply migration `0004_chat_login.sql`; re-run `pnpm set-webhook` (adds `my_chat_member`); first-launch = run `/login` in the group as an admin and use "Connect chat"; secret rotation = `/logout`; recommended (not required) Vercel Firewall rate-limit rule on `/api/login`; bot-removal deletes the chat's data.
- `package.json`: delete the `"new-api-key"` script; `git rm scripts/new-api-key.ts`.
- Re-run the Step 1 grep; expected: no hits outside `docs/superpowers/`.

- [ ] **Step 3: Verify and commit**

Run: `pnpm build && pnpm --filter server test`
Expected: PASS.

```bash
git add -A
git commit -m "docs(server): remove DESKTOP_API_KEY/TEAM_CHAT_IDS, document chat login

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Desktop Rust — login client and `connect_chat` command

**Files:**
- Modify: `apps/desktop/src-tauri/src/settings.rs`, `types.rs`, `api.rs`, `commands.rs`, `lib.rs`

**Interfaces:**
- Produces:
  - `ServerEntry` gains `chat_id: Option<i64>`, `chat_title: Option<String>` (both `#[serde(default)]`; `bearer_key` keeps its name and now holds the access token, so existing `settings.json` files still load).
  - `ApiError::InvalidCode` (`401` + code `invalid_code`).
  - `ArchiveClient::login(&self, code: &str) -> Result<LoginResponse, ApiError>`; `LoginResponse { token: String, chat: LoginChat { id: i64, title: String } }`.
  - Tauri commands: `connect_chat(api_base_url: String, code: String) -> Result<String, String>` (returns the new entry id); `list_servers` view gains `chat_title: Option<String>`. Removed: `add_server`, `update_server`, `test_connection`.

- [ ] **Step 1: Write the failing tests**

`types.rs` tests module — add:

```rust
    #[test]
    fn invalid_code_is_distinct_from_plain_unauthorized() {
        let body = r#"{"error":{"code":"invalid_code","message":"Invalid or expired code"}}"#;
        assert!(matches!(ApiError::from_status(401, body), ApiError::InvalidCode));
        assert!(matches!(
            ApiError::from_status(401, r#"{"error":{"code":"unauthorized","message":"x"}}"#),
            ApiError::Unauthorized
        ));
    }
```

`api.rs` tests module — add (uses the file's existing `spawn_server`, `route_get`; add `use axum::routing::post as route_post;` beside it):

```rust
    #[tokio::test]
    async fn login_returns_token_and_chat() {
        let routes = Router::new().route(
            "/api/login",
            route_post(|axum::Json(body): axum::Json<serde_json::Value>| async move {
                assert_eq!(body["code"], "ABC-DEF");
                axum::Json(serde_json::json!({
                    "token": "tok", "chat": { "id": -1001, "title": "Team" }
                }))
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "").unwrap();
        let res = client.login("ABC-DEF").await.unwrap();
        assert_eq!(res.token, "tok");
        assert_eq!(res.chat.id, -1001);
        assert_eq!(res.chat.title, "Team");
    }

    #[tokio::test]
    async fn login_with_a_bad_code_is_invalid_code() {
        let routes = Router::new().route(
            "/api/login",
            route_post(|| async {
                (
                    axum::http::StatusCode::UNAUTHORIZED,
                    axum::Json(serde_json::json!({
                        "error": { "code": "invalid_code", "message": "Invalid or expired code" }
                    })),
                )
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "").unwrap();
        assert!(matches!(client.login("AAA-AAA").await, Err(ApiError::InvalidCode)));
    }
```

`settings.rs` tests module — add:

```rust
    #[test]
    fn old_entries_without_chat_fields_still_load() {
        let (_t, dir) = app_data();
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            settings_path(&dir),
            r#"{"servers":[{"id":"a","api_base_url":"https://x.example.com","bearer_key":"k"}]}"#,
        )
        .unwrap();
        let s = load_settings(&dir).unwrap().unwrap();
        assert_eq!(s.servers[0].chat_id, None);
        assert_eq!(s.servers[0].chat_title, None);
    }
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/desktop/src-tauri && cargo test`
Expected: compile FAIL (`InvalidCode`, `login`, `chat_id` don't exist).

- [ ] **Step 3: Implement**

`settings.rs` — in `ServerEntry`:

```rust
pub struct ServerEntry {
    pub id: String,
    pub api_base_url: String,
    /// Holds the chat access token (field name kept for settings.json compatibility).
    pub bearer_key: String,
    #[serde(default)]
    pub chat_id: Option<i64>,
    #[serde(default)]
    pub chat_title: Option<String>,
}
```

Fix every `ServerEntry { … }` literal the compiler flags (settings.rs legacy migration and test helper `entry()`, and the three test literals in commands.rs) by adding `chat_id: None, chat_title: None,`.

`types.rs` — add the variant and mapping:

```rust
    #[error("invalid or expired login code")]
    InvalidCode,
```

and in `from_status`, before `(401, _)`: `(401, Some("invalid_code")) => ApiError::InvalidCode,`. Change the `Unauthorized` message to `"unauthorized: access token rejected — reconnect the chat"` and update any test asserting the old text.

`api.rs` — add types and method:

```rust
#[derive(Debug, Clone, Deserialize)]
pub struct LoginChat {
    pub id: i64,
    pub title: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LoginResponse {
    pub token: String,
    pub chat: LoginChat,
}
```

inside `impl ArchiveClient`:

```rust
    /// Swap a login code for an access token (`POST /api/login`, no auth).
    pub async fn login(&self, code: &str) -> Result<LoginResponse, ApiError> {
        let res = self
            .http
            .post(format!("{}/api/login", self.base))
            .json(&serde_json::json!({ "code": code }))
            .send()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        let status = res.status().as_u16();
        let body = res
            .text()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        if !(200..300).contains(&status) {
            return Err(ApiError::from_status(status, &body));
        }
        serde_json::from_str(&body)
            .map_err(|e| ApiError::Server(format!("bad JSON from server: {e}")))
    }
```

`commands.rs`:
- Delete `add_server`, `update_server`, `test_connection`.
- `ServerView` gains `pub chat_title: Option<String>,` and `list_servers` fills it with `s.chat_title.clone()`.
- Add:

```rust
/// Connect a chat: swap the login code for a token and save it as a new entry.
/// Connecting the same chat on the same server again replaces the old entry.
#[tauri::command(rename_all = "snake_case")]
pub async fn connect_chat(
    app: AppHandle,
    state: State<'_, AppState>,
    api_base_url: String,
    code: String,
) -> Result<String, String> {
    let client = ArchiveClient::new(&api_base_url, "").map_err(|e| e.to_string())?;
    let res = client.login(&code).await.map_err(|e| e.to_string())?;
    let entry = ServerEntry {
        id: uuid::Uuid::new_v4().to_string(),
        api_base_url,
        bearer_key: res.token,
        chat_id: Some(res.chat.id),
        chat_title: Some(res.chat.title),
    };
    entry.validate().map_err(|e| e.to_string())?;

    let norm = |u: &str| u.trim().trim_end_matches('/').to_string();
    let mut new_servers = state.settings.lock().unwrap().clone();
    let replaced: Vec<String> = new_servers
        .iter()
        .filter(|s| norm(&s.api_base_url) == norm(&entry.api_base_url) && s.chat_id == entry.chat_id)
        .map(|s| s.id.clone())
        .collect();
    new_servers.retain(|s| !replaced.contains(&s.id));
    new_servers.push(entry.clone());
    persist_servers(&app, &new_servers)?;
    *state.settings.lock().unwrap() = new_servers;
    for id in replaced {
        state.engines.lock().await.remove(&id);
        remove_session_file(&app, &id);
    }
    Ok(entry.id)
}
```

`lib.rs` — in `generate_handler!` remove `add_server`, `update_server`, `test_connection`; add `crate::commands::connect_chat,`.

- [ ] **Step 4: Run to verify they pass**

Run: `cd apps/desktop/src-tauri && cargo test`
Expected: PASS (fix any now-unused imports the compiler warns about).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri
git commit -m "feat(desktop): connect_chat command and login client

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Desktop UI — code input and Connect chat screen

**Files:**
- Create: `apps/desktop/src/components/CodeInput.tsx`, `apps/desktop/src/components/CodeInput.test.tsx`, `apps/desktop/src/components/ConnectChatScreen.tsx`, `apps/desktop/src/components/ConnectChatScreen.test.tsx`
- Delete: `apps/desktop/src/components/ServerFormScreen.tsx`, `ServerFormScreen.test.tsx`
- Modify: `apps/desktop/src/lib/tauri.ts`, `FirstRunGate.tsx` (+ its test if it mocks `ServerFormScreen`), `AppSidebar.tsx` (+ test), `App.tsx` (+ test), `apps/desktop/src/mocks/mockRuntime.ts`

**Interfaces:**
- Consumes: Tauri command `connect_chat` (Task 9).
- Produces:
  - `connectChat(api_base_url: string, code: string): Promise<string>` (new entry id) in `tauri.ts`; `ServerInfo` gains `chat_title?: string | null`; `addServer`, `updateServer`, `testConnection` removed.
  - `<CodeInput onChange={(code: string) => void} />` — 6 boxes + dash, owns its state, emits the joined uppercase string (shorter than 6 while incomplete).
  - `<ConnectChatScreen onSaved={(id: string) => void} onClose?={() => void} />`.

- [ ] **Step 1: Write the failing tests**

`CodeInput.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import CodeInput from "./CodeInput";

const boxes = () => screen.getAllByRole("textbox") as HTMLInputElement[];

test("renders six boxes with a dash between 3 and 3", () => {
  render(<CodeInput onChange={vi.fn()} />);
  expect(boxes()).toHaveLength(6);
  expect(screen.getByText("–")).toBeInTheDocument();
});

test("typing uppercases and moves focus to the next box", async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(<CodeInput onChange={onChange} />);
  await user.click(boxes()[0]);
  await user.keyboard("ab3");
  expect(boxes().map((b) => b.value).join("")).toBe("AB3");
  expect(boxes()[3]).toHaveFocus();
  expect(onChange).toHaveBeenLastCalledWith("AB3");
});

test("pasting a full code fills every box", async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(<CodeInput onChange={onChange} />);
  await user.click(boxes()[0]);
  await user.paste("abc-d4f");
  expect(boxes().map((b) => b.value).join("")).toBe("ABCD4F");
  expect(onChange).toHaveBeenLastCalledWith("ABCD4F");
});

test("backspace in an empty box goes back and clears the previous one", async () => {
  const user = userEvent.setup();
  render(<CodeInput onChange={vi.fn()} />);
  await user.click(boxes()[0]);
  await user.keyboard("AB");
  expect(boxes()[2]).toHaveFocus();
  await user.keyboard("{Backspace}");
  expect(boxes()[1]).toHaveFocus();
  expect(boxes()[1].value).toBe("");
});
```

`ConnectChatScreen.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, vi } from "vitest";
import ConnectChatScreen from "./ConnectChatScreen";
import * as tauri from "../lib/tauri";

vi.mock("../lib/tauri", () => ({ connectChat: vi.fn() }));
const mocked = vi.mocked(tauri);
beforeEach(() => vi.clearAllMocks());

const url = () => screen.getByPlaceholderText("https://your-app.vercel.app");

test("Connect is disabled until the URL and all 6 code characters are set", async () => {
  const user = userEvent.setup();
  render(<ConnectChatScreen onSaved={vi.fn()} />);
  const btn = screen.getByRole("button", { name: "Connect" });
  expect(btn).toBeDisabled();
  await user.type(url(), "https://x");
  await user.click(screen.getAllByRole("textbox")[1]); // first code box (URL is index 0)
  await user.paste("abcdef");
  expect(btn).toBeEnabled();
});

test("connect calls connectChat with the url and the code, then reports the id", async () => {
  mocked.connectChat.mockResolvedValue("srv-new");
  const onSaved = vi.fn();
  const user = userEvent.setup();
  render(<ConnectChatScreen onSaved={onSaved} />);
  await user.type(url(), "https://x");
  await user.click(screen.getAllByRole("textbox")[1]);
  await user.paste("abcdef");
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(mocked.connectChat).toHaveBeenCalledWith("https://x", "ABCDEF");
  expect(onSaved).toHaveBeenCalledWith("srv-new");
});

test("a rejected code shows the error and does not report saved", async () => {
  mocked.connectChat.mockRejectedValue("invalid or expired login code");
  const onSaved = vi.fn();
  const user = userEvent.setup();
  render(<ConnectChatScreen onSaved={onSaved} />);
  await user.type(url(), "https://x");
  await user.click(screen.getAllByRole("textbox")[1]);
  await user.paste("abcdef");
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(await screen.findByText(/invalid or expired login code/)).toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter desktop test -- CodeInput ConnectChatScreen`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`CodeInput.tsx`:

```tsx
import { useRef, useState } from "react";
import { Input } from "@/components/ui/input";

const LEN = 6;
const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

interface Props {
  onChange: (code: string) => void;
}

/** Six single-character boxes shown XXX – XXX. Typing and pasting fill forward
 * and move focus; Backspace in an empty box steps back. */
export default function CodeInput({ onChange }: Props) {
  const [chars, setChars] = useState<string[]>(() => Array(LEN).fill(""));
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const commit = (next: string[]) => {
    setChars(next);
    onChange(next.join(""));
  };

  const onInput = (i: number, raw: string) => {
    const text = clean(raw);
    const next = [...chars];
    if (text === "") {
      next[i] = "";
      commit(next);
      return;
    }
    let last = i;
    for (const ch of text) {
      if (last >= LEN) break;
      next[last] = ch;
      last += 1;
    }
    commit(next);
    refs.current[Math.min(last, LEN - 1)]?.focus();
  };

  const onKeyDown = (i: number, key: string) => {
    if (key === "Backspace" && chars[i] === "" && i > 0) {
      const next = [...chars];
      next[i - 1] = "";
      commit(next);
      refs.current[i - 1]?.focus();
    }
  };

  return (
    <div className="flex items-center gap-2">
      {chars.map((ch, i) => (
        <span key={i} className="flex items-center gap-2">
          {i === 3 && <span aria-hidden>–</span>}
          <Input
            ref={(el) => {
              refs.current[i] = el;
            }}
            aria-label={`Code character ${i + 1}`}
            className="size-10 px-0 text-center font-mono text-lg uppercase"
            autoComplete="off"
            value={ch}
            onChange={(e) => onInput(i, e.target.value)}
            onKeyDown={(e) => onKeyDown(i, e.key)}
            onFocus={(e) => e.target.select()}
          />
        </span>
      ))}
    </div>
  );
}
```

(If `Input` is not a ref-forwarding component in this React 19 setup, it is — React 19 passes `ref` as a prop; verify with `pnpm --filter desktop exec tsc --noEmit`.)

`ConnectChatScreen.tsx`:

```tsx
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { connectChat } from "../lib/tauri";
import CodeInput from "./CodeInput";

interface Props {
  /** Saved: the new connection's id. */
  onSaved: (id: string) => void;
  onClose?: () => void; // re-entry from the main UI: cancel without saving
}

/** Connect a chat: server URL + the code the bot posted for `/login`. */
export default function ConnectChatScreen({ onSaved, onClose }: Props) {
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await connectChat(apiBaseUrl.trim(), code));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-xl flex flex-col gap-4 py-16">
      <Card>
        <CardHeader>
          <CardTitle>TG Archive — Connect chat</CardTitle>
          <CardDescription>
            Ask a group admin to send /login in the chat. Enter the server address and the
            code the bot posts (valid for 2 minutes).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="api-base-url">Server</Label>
            <Input
              id="api-base-url"
              type="text"
              placeholder="https://your-app.vercel.app"
              value={apiBaseUrl}
              onChange={(e) => setApiBaseUrl(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Verification code</Label>
            <CodeInput onChange={setCode} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={() => void onConnect()}
              disabled={busy || apiBaseUrl.trim() === "" || code.length !== 6}
            >
              Connect
            </Button>
            {onClose && (
              <Button variant="outline" onClick={onClose} disabled={busy}>
                Close
              </Button>
            )}
            {error && <Badge variant="destructive">{error}</Badge>}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
```

`tauri.ts`: delete `addServer`, `updateServer`, `testConnection`; add `chat_title?: string | null;` to `ServerInfo` (and update its doc comment to "id + base URL + chat title, never the token"); add:

```ts
/** Swap the bot's /login code for an access token; returns the new connection id. */
export const connectChat = (api_base_url: string, code: string): Promise<string> =>
  invoke("connect_chat", { api_base_url, code });
```

`FirstRunGate.tsx`: import `ConnectChatScreen` instead of `ServerFormScreen`; render `<ConnectChatScreen onSaved={() => setConfigured(true)} />`; update the doc comment ("no chat connected"). Fix `FirstRunGate.test.tsx` mocks/expectations to match (text "Connect chat").

`AppSidebar.tsx`: remove the `Pencil` button block, the `onEditServer` prop and its destructuring and the `Pencil` import; show `s.chat_title ?? host` as the row label (`title` attr keeps `host — status`); change the bottom button `title="Add server"` / text `Add server` to `Connect chat`; update `AppSidebar.test.tsx` (remove `onEditServer` props at lines ~27 and ~155 and the edit-click assertion at ~63; change "Add server" expectations).

`App.tsx`: replace the form state with a boolean and drop edit handling:
- `const [formMode, setFormMode] = useState<null | "add" | "edit">(null);` → `const [showConnect, setShowConnect] = useState(false);` and delete `editingId`/`setEditingId`.
- Delete `onEditServer`. `onOpenAddServer` becomes `useCallback(() => setShowConnect(true), [])`.
- In `onFormSaved` replace `setFormMode(null); setEditingId(null);` with `setShowConnect(false);`.
- Replace the whole `if (formMode !== null) { … }` block with:

```tsx
  if (showConnect) {
    return <ConnectChatScreen onSaved={onFormSaved} onClose={() => setShowConnect(false)} />;
  }
```

- Swap the `ServerFormScreen` import for `ConnectChatScreen`, remove the `onEditServer` prop passed to `AppSidebar`, and change the confirm text in `onDeleteServer` to `"Remove this chat from the list?"` with title `"Remove chat"`. Update `App.test.tsx` for the renames (button "Connect chat", no edit action).

`mockRuntime.ts`: `list_servers` returns `{ id, api_base_url, chat_title }` (add a `chat_title` string to each mock server, e.g. "Design Team" / "Dev Chat"); replace the `add_server` case with:

```ts
        case "connect_chat": {
          const id = `srv-${nextServerNum++}`;
          servers.push({ id, api_base_url: args.api_base_url, chat_title: "New chat", ok: true });
          return Promise.resolve(id);
        }
```

delete the `update_server` and `test_connection` cases, and add `chat_title: string` to `MockServer`.

Then `git rm apps/desktop/src/components/ServerFormScreen.tsx apps/desktop/src/components/ServerFormScreen.test.tsx`.

- [ ] **Step 4: Run to verify everything passes**

Run: `pnpm --filter desktop exec tsc --noEmit && pnpm --filter desktop test && pnpm --filter desktop build`
Expected: no type errors, all tests PASS, build succeeds.

- [ ] **Step 5: Commit**

```bash
git add -A apps/desktop
git commit -m "feat(desktop): Connect chat dialog with 6-box verification code

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Desktop docs and final verification

**Files:**
- Modify: `apps/desktop/AGENTS.md` and `apps/desktop/docs/*.md` where they mention add/edit server, `DESKTOP_API_KEY`, or the API key form.

- [ ] **Step 1: Find and fix doc mentions**

Run: `grep -rnEi --include=*.md "api key|bearer|add server|edit server|server form|ServerFormScreen|add_server|update_server|test_connection" apps/desktop/AGENTS.md apps/desktop/docs`
Edit each hit: connections are chats added with "Connect chat" (server URL + `/login` code); the stored `bearer_key` field is the access token; no edit action (reconnect instead); commands are `connect_chat` / `delete_server`.

- [ ] **Step 2: Full verification**

Run each and confirm green:

```bash
pnpm build
pnpm test
cd apps/desktop/src-tauri && cargo test
```

Expected: all PASS. If any fail, fix before continuing (superpowers:verification-before-completion).

- [ ] **Step 3: Commit**

```bash
git add -A
git commit -m "docs(desktop): document Connect chat flow

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 4: Stop for the owner**

Do not push or merge. Report: tasks done, test output, the manual deploy steps (apply migration `0004`, redeploy, `pnpm set-webhook`, remove `DESKTOP_API_KEY`/`TEAM_CHAT_IDS` from Vercel), and ask the owner how to finish (merge / push / keep branch).
