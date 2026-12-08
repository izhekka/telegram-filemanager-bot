# Telegram Media Archiver — Server Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Next.js (App Router) API on Vercel that ingests Telegram media messages via webhook into Supabase and serves a Bearer-protected, searchable catalog API.

**Architecture:** Three route handlers (`POST /api/webhook`, `GET /api/files`, `GET /api/config`) over one Supabase table (`media_files`) keyed `unique(chat_id, message_id)`. The server stores metadata only — file bytes never touch Vercel. All secrets are env vars; RLS is enabled with no policies; the service-role key never leaves the server.

**Tech Stack:** pnpm workspaces monorepo, Next.js 15 (App Router, `src/` dir), TypeScript, zod, `@supabase/supabase-js` v2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md` — §2 schema, §3 API contracts, §5 security/deployment. The plan argues from the spec; read both.

## Global Constraints

- Monorepo: pnpm workspaces; packages `apps/*` and `packages/*`; package names `server`, `desktop`, `@tgarchive/shared`.
- API contract is **additive-only**: fields may be added, never removed, renamed, or repurposed — old desktop binaries must keep working.
- `media_type` values, verbatim: `photo`, `document`, `video`, `audio`, `voice`, `video_note`, `animation`, `sticker`.
- Dedup key: `unique (chat_id, message_id)`; every insert uses `upsert(row, { onConflict: "chat_id,message_id" })`.
- RLS enabled on `media_files` with **no policies** (deny by default); `SUPABASE_SERVICE_ROLE_KEY` is server-only — never in client code, logs, or git.
- All secret comparisons (webhook token, Bearer key) are timing-safe: sha256 digest both sides, then `crypto.timingSafeEqual`.
- Unset `TEAM_CHAT_IDS` means ingest **nothing** (fail closed).
- Error envelope for 4xx/5xx from our routes: `{ "error": { "code": string, "message": string } }`; codes: `unauthorized`, `invalid_query`, `config_missing`, `internal`.
- Never log tokens or keys. Node >= 20. Every task ends with a conventional commit.

## Review Focus

The inputs most likely to bite that no live traffic exercises; each is pinned by a test in its owning task:

1. Telegram re-delivers the same update (retries, edited captions) → must never create duplicate rows or error on conflict → Task 5 asserts `onConflict: "chat_id,message_id"`; Task 4 covers the edited-caption row.
2. `photo` payloads carry no `file_name`/`mime_type` → derived `photo_<file_unique_id>.jpg` / `image/jpeg`, size from the largest array entry → Task 4 fixture.
3. Albums: N updates sharing `media_group_id` → N rows, one per `message_id` → Task 4 fixture pair.
4. Wrong/missing `X-Telegram-Bot-Api-Secret-Token` → 401 and zero DB calls → Task 5.
5. Bad query params (`media_type=bogus`, `limit=abc`, `offset=-1`) → 400 with error envelope, never a 500; out-of-range positive `limit` clamps → Task 6.

## File Structure

```
├─ pnpm-workspace.yaml          # Task 1
├─ package.json                 # Task 1 (root scripts)
├─ .gitignore                   # Task 1
├─ scripts/
│  ├─ set-webhook.ts            # Task 8 (payload builder + sender, --dry-run)
│  └─ new-api-key.ts            # Task 8
├─ packages/
│  └─ shared/
│     ├─ package.json           # name "@tgarchive/shared"
│     ├─ src/index.ts           # re-exports
│     ├─ src/schemas.ts         # zod contract (single source of truth)
│     └─ src/schemas.test.ts    # Task 2
└─ apps/
   └─ server/                   # create-next-app, name "server"
      ├─ .env.example           # Task 3 — all 8 var names, empty values
      ├─ vitest.config.ts        # Task 3 (alias @ → ./src)
      ├─ src/lib/
      │  ├─ supabase.ts         # getSupabaseAdmin() (service-role, server-only)
      │  ├─ auth.ts             # verifyTelegramSecret / verifyBearerToken / parseTeamChatIds
      │  ├─ auth.test.ts
      │  ├─ telegram.ts         # extractMediaFile(update): pure Update → row
      │  └─ telegram.test.ts    # recorded Bot API fixtures
      └─ src/app/api/
         ├─ webhook/route.ts      # + webhook.test.ts
         ├─ files/route.ts      # + files.test.ts
         ├─ config/route.ts     # + config.test.ts
      └─ supabase/
         └─ migrations/0001_media_files.sql   # Task 8
```

---

### Task 1: Monorepo scaffold + git init

**Files:**
- Create: `pnpm-workspace.yaml`, `package.json`, `.gitignore`

**Interfaces:**
- Produces: workspace with package names `server`, `desktop`, `@tgarchive/shared` (later tasks depend on these names and on `pnpm --filter <name>` working).

- [ ] **Step 1: Create workspace files**

`pnpm-workspace.yaml` lists `apps/*` and `packages/*`. Root `package.json`: `"private": true`, `"packageManager": "pnpm@9"`, scripts `build: "pnpm -r build"`, `test: "pnpm -r test"`. `.gitignore`: `node_modules/`, `.next/`, `dist/`, `target/`, `.env`, `.env.local`, `.env.*.local`, `.env.desktop.local`, `*.session`.

- [ ] **Step 2: Verify install**

Run: `pnpm install`
Expected: exit 0; `pnpm-lock.yaml` created.

- [ ] **Step 3: git init + first commit**

```bash
git init && git add -A && git commit -m "chore: pnpm monorepo scaffold"
```

---

### Task 2: Shared API contract (`packages/shared`)

**Files:**
- Create: `packages/shared/package.json`, `src/schemas.ts`, `src/index.ts`, `src/schemas.test.ts`

**Interfaces:**
- Produces (all re-exported from `@tgarchive/shared`):
  - `MEDIA_TYPES: readonly ["photo","document","video","audio","voice","video_note","animation","sticker"]`, type `MediaType`
  - `MediaFileRowSchema` / `MediaFileRow` — fields per spec §2: `id` (uuid string), `chat_id`/`message_id`/`file_size`/`sender_user_id` (number, nullable per §2), `media_type` (enum), `file_unique_id` (string), `file_name`/`mime_type`/`media_group_id`/`sender_name`/`caption` (string nullable), `message_date`/`created_at`/`updated_at` (ISO strings)
  - `MediaFileInsertSchema` — `MediaFileRow` minus `id`/`created_at`/`updated_at`
  - `FilesResponseSchema` = `{ data: MediaFileRow[], pagination: { total: number, limit: number, offset: number } }`
  - `ErrorResponseSchema` = `{ error: { code: string, message: string } }`
  - `ConfigResponseSchema` = `{ api_id: number, api_hash: string, bot_token: string, webhook_secret: string }`

- [ ] **Step 1: Write the failing test**

```ts
// src/schemas.test.ts
import { MEDIA_TYPES, MediaFileRowSchema, MediaFileInsertSchema, ConfigResponseSchema } from "./schemas";

const row = {
  id: "0a1b2c3d-0000-4000-8000-000000000000",
  chat_id: -1001234567890,
  message_id: 4821,
  media_type: "video",
  file_unique_id: "AQADUp8AAavI0Us",
  file_name: "design-review-12.mp4",
  mime_type: "video/mp4",
  file_size: 486400000,
  media_group_id: "1327481290123",
  sender_user_id: 987654321,
  sender_name: "Yauheni",
  caption: "Final cut — v2",
  message_date: "2026-12-05T18:03:11.000Z",
  created_at: "2026-12-05T18:03:12.400Z",
  updated_at: "2026-12-05T18:03:12.400Z",
};

test("MEDIA_TYPES pins the spec's eight values", () => {
  expect([...MEDIA_TYPES]).toEqual([
    "photo", "document", "video", "audio", "voice",
    "video_note", "animation", "sticker",
  ]);
});

test("MediaFileRowSchema accepts the contract row", () => {
  expect(MediaFileRowSchema.safeParse(row).success).toBe(true);
});

test("MediaFileRowSchema rejects unknown media_type", () => {
  expect(MediaFileRowSchema.safeParse({ ...row, media_type: "blob" }).success).toBe(false);
});

test("MediaFileInsertSchema is the row minus id/created_at/updated_at", () => {
  const { id, created_at, updated_at, ...insert } = row;
  expect(MediaFileInsertSchema.safeParse(insert).success).toBe(true);
  expect(MediaFileInsertSchema.safeParse(row).success).toBe(false);
});

test("ConfigResponseSchema includes webhook_secret", () => {
  expect(ConfigResponseSchema.safeParse({
    api_id: 123456, api_hash: "a".repeat(32), bot_token: "1:abc", webhook_secret: "s".repeat(32),
  }).success).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @tgarchive/shared exec vitest run`
Expected: FAIL — cannot resolve `./schemas`.

- [ ] **Step 3: Implement `src/schemas.ts` + `src/index.ts` + `package.json`**

`package.json`: name `@tgarchive/shared`, type module, exports `.` from `./src/index.ts`, devDeps `zod`, `vitest`, script `test: "vitest run"`. `src/index.ts` re-exports everything from `./schemas`. Nullable columns use `.nullable()`; non-null columns per the row above.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @tgarchive/shared exec vitest run`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/ && git commit -m "feat(shared): zod API contract for media files"
```

---

### Task 3: `apps/server` scaffold + Supabase client + auth guards

**Files:**
- Create: `apps/server/**` (create-next-app), `apps/server/.env.example`, `apps/server/vitest.config.ts`, `src/lib/supabase.ts`, `src/lib/auth.ts`, `src/lib/auth.test.ts`

**Interfaces:**
- Produces:
  - `getSupabaseAdmin(): SupabaseClient` — `src/lib/supabase.ts`; reads `process.env.SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` **per call**; throws `Error("SUPABASE_URL is not set")` / `Error("SUPABASE_SERVICE_ROLE_KEY is not set")` when missing.
  - `verifyTelegramSecret(header: string | null, expected: string): boolean` — `src/lib/auth.ts`
  - `verifyBearerToken(header: string | null, expected: string): boolean` — both timing-safe (sha256 digest both sides → `crypto.timingSafeEqual`); empty `expected` → always `false`.
  - `parseTeamChatIds(raw: string | undefined): Set<number>` — comma-separated → `Set<number>`; undefined/empty → empty set (fail closed).

- [ ] **Step 1: Scaffold Next.js**

Run: `pnpm dlx create-next-app@latest apps/server --ts --app --src-dir --no-tailwind --no-eslint --import-alias "@/*" --use-pnpm --turbopack --yes` (from repo root), then `pnpm --filter server add zod @supabase/supabase-js && pnpm --filter server add -D vitest`.

- [ ] **Step 2: Verify scaffold builds**

Run: `pnpm --filter server build`
Expected: exit 0.

- [ ] **Step 3: Write failing tests (`src/lib/auth.test.ts`)**

```ts
import { verifyTelegramSecret, verifyBearerToken, parseTeamChatIds } from "./auth";

test("accepts the correct secret", () => {
  expect(verifyTelegramSecret("s3cret".repeat(6), "s3cret".repeat(6))).toBe(true);
});
test("rejects a wrong secret, a missing header, and an empty expected value", () => {
  expect(verifyTelegramSecret("wrong", "s3cret".repeat(6))).toBe(false);
  expect(verifyTelegramSecret(null, "s3cret".repeat(6))).toBe(false);
  expect(verifyTelegramSecret("anything", "")).toBe(false);
});
test("bearer behaves the same", () => {
  expect(verifyBearerToken("Bearer k".repeat(0) + "Bearer key123", "key123")).toBe(true);
  expect(verifyBearerToken("Bearer nope", "key123")).toBe(false);
  expect(verifyBearerToken(null, "key123")).toBe(false);
  expect(verifyBearerToken("Bearer x", "")).toBe(false);
});
test("parseTeamChatIds fails closed", () => {
  expect(parseTeamChatIds(undefined).size).toBe(0);
  expect(parseTeamChatIds("").size).toBe(0);
  expect(parseTeamChatIds("-1001234567890, -42").has(-1001234567890)).toBe(true);
});
```

(Bearer comparison takes the header value after the `Bearer ` prefix — implement `verifyBearerToken` to strip it.)

- [ ] **Step 4: Run tests to verify they fail**

Run: `pnpm --filter server exec vitest run src/lib/auth.test.ts`
Expected: FAIL — module `./auth` not found. (Also create `vitest.config.ts` with `resolve.alias { "@": path.resolve("./src") }` and a `test` script before this run.)

- [ ] **Step 5: Implement `src/lib/auth.ts` and `src/lib/supabase.ts`**

`getSupabaseAdmin` creates a client with `createClient(url, key, { auth: { persistSession: false } })`. `parseTeamChatIds` splits on `,`, trims, skips non-numeric entries.

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter server exec vitest run`
Expected: PASS.

- [ ] **Step 7: Create `.env.example` and commit**

`apps/server/.env.example` — all eight names with empty values: `TELEGRAM_WEBHOOK_SECRET=`, `TEAM_CHAT_IDS=`, `DESKTOP_API_KEY=`, `SUPABASE_URL=`, `SUPABASE_SERVICE_ROLE_KEY=`, `TELEGRAM_API_ID=`, `TELEGRAM_API_HASH=`, `TELEGRAM_BOT_TOKEN=`.

```bash
git add apps/server && git commit -m "feat(server): scaffold, supabase admin client, timing-safe auth guards"
```

---

### Task 4: Telegram update extractor (pure logic)

**Files:**
- Create: `apps/server/src/lib/telegram.ts`, `apps/server/src/lib/telegram.test.ts`

**Interfaces:**
- Consumes: `MediaFileInsert` from `@tgarchive/shared` (Task 2).
- Produces: `extractMediaFile(update: unknown): MediaFileInsert | null` — pure; no I/O.

Rules this function pins (the whole ingest contract in one place):

- Reads `message` / `edited_message` / `channel_post` / `edited_channel_post` (first present wins).
- No media payload → `null`. Media priority: `photo` → `document` → `video` → `audio` → `voice` → `video_note` → `animation` → `sticker` (Bot API never sends more than one).
- `file_unique_id` = the media object's `file_unique_id`; `file_size` = its `file_size`; `media_group_id`, `caption` passed through (nullable).
- Derived `file_name`/`mime_type` when absent:
  | media_type | file_name fallback | mime fallback |
  |---|---|---|
  | photo | `photo_<file_unique_id>.jpg` | `image/jpeg` |
  | document | `document_<file_unique_id>` | `application/octet-stream` |
  | video | `video_<file_unique_id>.mp4` | `video/mp4` |
  | audio | `audio_<file_unique_id>` | `audio/mpeg` |
  | voice | `voice_<file_unique_id>.ogg` | `audio/ogg` |
  | video_note | `video_note_<file_unique_id>.mp4` | `video/mp4` |
  | animation | `animation_<file_unique_id>.mp4` | `video/mp4` |
  | sticker | animated → `sticker_<fid>.tgs`, else `sticker_<fid>.webp` | `application/x-tgsticker` / `image/webp` |
- Photo arrays: use the **largest** `width*height` entry for id/size.
- `sender_user_id` = `from.id`, `sender_name` = `[from.first_name, from.last_name].filter(Boolean).join(" ")`; `from` absent (anonymous admin / channel post) → both `null`.
- `message_date` = `new Date(update.<kind>.date * 1000).toISOString()`; `chat_id` = `chat.id`; `message_id` = `message_id`.

- [ ] **Step 1: Write the failing tests (recorded Bot API fixtures, inline)**

Test names + assertions (fixtures are minimal real-shaped `Update` objects with `update_id`):

1. `test("extracts a video message with full metadata")` — fixture: `message` with `chat.id: -1001234567890`, `message_id: 4821`, `from {id: 987654321, first_name: "Yauheni"}`, `date: 1799032991`, `caption: "Final cut — v2"`, `media_group_id: "1327481290123"`, `video {file_id: "x", file_unique_id: "AQADUp8AAavI0Us", file_name: "design-review-12.mp4", mime_type: "video/mp4", file_size: 486400000}` → expect the exact Task-2-style insert row (assert deep equality on all 11 fields).
2. `test("photo gets derived file_name and largest size")` — photo array of 2 sizes (640×360 size 38_000; 1280×720 size 120_000) → `file_name: "photo_<fid>.jpg"`, `mime_type: "image/jpeg"`, `file_size: 120000`.
3. `test("album messages share media_group_id and extract independently")` — two updates with `media_group_id: "g1"`, `message_id: 101` and `102` → both non-null, both carry `media_group_id: "g1"`.
4. `test("text-only and service messages return null")` — `{message: {…text…}}` and `{my_chat_member: {…}}` → `null`.
5. `test("edited_message updates are extracted (caption edits)")` — `edited_message` with a new caption → row has the new caption, same `(chat_id, message_id)`.
6. `test("anonymous admin yields null sender fields")` — `message` without `from` → `sender_user_id: null`, `sender_name: null`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter server exec vitest run src/lib/telegram.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `extractMediaFile`**

Plain object narrowing with a typed `Update` shape local to the file (no `telegraf`/`grammy` dependency — the webhook must parse raw JSON). Single function; the table above is the body.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter server exec vitest run`
Expected: PASS (auth + extractor).

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/lib && git commit -m "feat(server): telegram media extractor with derived names"
```

---

### Task 5: `POST /api/webhook`

**Files:**
- Create: `apps/server/src/app/api/webhook/route.ts`, `apps/server/src/app/api/webhook/route.test.ts`

**Interfaces:**
- Consumes: `verifyTelegramSecret`, `parseTeamChatIds`, `extractMediaFile`, `getSupabaseAdmin`.
- Produces: `export async function POST(req: Request): Promise<Response>`; `export const runtime = "nodejs"`. Behavior contract (spec §3.1):
  1. Read `req.headers.get("x-telegram-bot-api-secret-token")` and `verifyTelegramSecret(…, process.env.TELEGRAM_WEBHOOK_SECRET ?? "")` — mismatch → `401` with **empty body**, nothing else.
  2. Body not valid JSON → log `console.warn("webhook: unparseable body")` (no payload in the log) → `200 {"ok":true}`.
  3. `extractMediaFile` → `null` → `200 {"ok":true}` (no DB call).
  4. `!parseTeamChatIds(process.env.TEAM_CHAT_IDS).has(row.chat_id)` → `200 {"ok":true}` (no DB call).
  5. Otherwise → `getSupabaseAdmin().from("media_files").upsert(row, { onConflict: "chat_id,message_id" })` → `200 {"ok":true}`. Supabase error → still `200 {"ok":true}` (Telegram must not retry; log the error server-side).

- [ ] **Step 1: Write the failing tests (mock `@/lib/supabase` with `vi.mock`)**

Test names + assertions:

1. `test("401 and zero DB calls on wrong secret")` — POST with wrong header → status 401, empty body; `getSupabaseAdmin` spy never called.
2. `test("401 on missing secret")` — no header → 401.
3. `test("non-media update: 200 ok, no DB call")` — text-only update → `{ok: true}`; supabase mock untouched.
4. `test("chat outside TEAM_CHAT_IDS allowlist: 200 ok, no DB call")` — media update with `chat.id: -999`, env `TEAM_CHAT_IDS="-1001234567890"` (via `vi.stubEnv`) → `{ok: true}`, no upsert.
5. `test("media update: upsert on (chat_id,message_id)")` — Task 4 video fixture + correct secret → `{ok: true}`; upsert called once with a row whose `chat_id/message_id/media_type/file_unique_id` match, and second arg exactly `{ onConflict: "chat_id,message_id" }`.
6. `test("duplicate redelivery is the same upsert, no error")` — POST the same update twice → both 200, no throw.
7. `test("invalid JSON body still 200s")` — body `"not json"` → 200.

Supabase mock shape: `from: vi.fn(() => table)` where `table.upsert = vi.fn().mockReturnThis()` and the awaited result is `{ error: null }` (make `table` thenable via `Promise.resolve({error: null})`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter server exec vitest run src/app/api/webhook/route.test.ts`
Expected: FAIL — route not found.

- [ ] **Step 3: Implement the route**

App Router handler; read the body once with `await req.text()` then `JSON.parse` in a try/catch. Order of checks exactly as the contract above.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter server exec vitest run`
Expected: PASS (all files).

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/app && git commit -m "feat(server): telegram webhook with secret validation and allowlist"
```

---

### Task 6: `GET /api/files`

**Files:**
- Create: `apps/server/src/app/api/files/route.ts`, `apps/server/src/app/api/files/route.test.ts`

**Interfaces:**
- Consumes: `verifyBearerToken` vs `process.env.DESKTOP_API_KEY`; `getSupabaseAdmin`; `FilesResponseSchema`, `MEDIA_TYPES` from `@tgarchive/shared`.
- Produces: `export async function GET(req: Request): Promise<Response>`; `export const dynamic = "force-dynamic"`.
  - Auth: `Authorization: Bearer <DESKTOP_API_KEY>` else `401 {"error":{"code":"unauthorized","message":"Missing or invalid bearer token"}}`.
  - Query parsing (zod over `new URL(req.url).searchParams`): `q` (string, trimmed), `media_type` (must be in `MEDIA_TYPES`), `chat_id` (int), `limit` (default 50; int ≥ 1; **clamp** to ≤ 100), `offset` (default 0; int ≥ 0). Non-numeric/negative → `400 {"error":{"code":"invalid_query", …}}`.
  - Supabase query: `.from("media_files").select("*", { count: "exact" })`; if `q`: strip `,()` from `q`, then `.or(\`file_name.ilike.%${q}%,caption.ilike.%${q}%\`)`; if `media_type`: `.eq("media_type", …)`; if `chat_id`: `.eq("chat_id", …)`; always `.order("message_date", { ascending: false }).order("message_id", { ascending: false }).range(offset, offset + limit - 1)`.
  - Response body validated against `FilesResponseSchema` (`data` + `pagination { total: count, limit, offset }`) → `200`.
  - Supabase error → `500 {"error":{"code":"internal","message":"Catalog unavailable"}}` + server-side log.

- [ ] **Step 1: Write the failing tests (same supabase mock technique as Task 5)**

Test names + assertions:

1. `test("401 without bearer")` — no `Authorization` header → 401, code `unauthorized`, zero supabase calls.
2. `test("400 for media_type=bogus, limit=abc, offset=-1")` — three cases → 400, code `invalid_query`.
3. `test("limit 500 clamps to 100")` — happy-path mock; assert `.range` received `(0, 99)` and response `pagination.limit === 100`.
4. `test("200 with rows and exact total")` — mock returns 2 rows + `count: 1337` → 200; body parses via `FilesResponseSchema`; `pagination.total === 1337`.
5. `test("q builds the ilike or-filter")` — `?q=review` → assert the `.or` spy received `file_name.ilike.%review%,caption.ilike.%review%`.
6. `test("media_type filter reaches .eq")` — `?media_type=video` → `.eq` spy with `("media_type", "video")`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter server exec vitest run src/app/api/files/route.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the route per the contract above**

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter server exec vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/app && git commit -m "feat(server): bearer-protected catalog listing with search and filters"
```

---

### Task 7: `GET /api/config`

**Files:**
- Create: `apps/server/src/app/api/config/route.ts`, `apps/server/src/app/api/config/route.test.ts`

**Interfaces:**
- Consumes: `verifyBearerToken` vs `DESKTOP_API_KEY`; `ConfigResponseSchema`.
- Produces: `export async function GET(): Promise<Response>`; `export const dynamic = "force-dynamic"` (env read per request, no caching).
  - 401 envelope as Task 6.
  - Missing any of `TELEGRAM_API_ID` / `TELEGRAM_API_HASH` / `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` → `500 {"error":{"code":"config_missing","message":"Server Telegram credentials are not configured"}}`.
  - 200 body validated by `ConfigResponseSchema`: `{ api_id: Number(TELEGRAM_API_ID), api_hash, bot_token, webhook_secret }`.

- [ ] **Step 1: Write the failing tests**

1. `test("401 without bearer")`.
2. `test("500 config_missing when any env var is absent")` — `vi.stubEnv` all four unset → 500, code `config_missing`.
3. `test("200 returns the four fields with numeric api_id")` — stub all four envs → 200; `api_id` is a `number`; body parses `ConfigResponseSchema`.

- [ ] **Step 2: Run tests to verify they fail** — Run: `pnpm --filter server exec vitest run src/app/api/config/route.test.ts` → FAIL.

- [ ] **Step 3: Implement the route per the contract above**

- [ ] **Step 4: Run tests to verify they pass** — Run: `pnpm --filter server exec vitest run` → PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/app && git commit -m "feat(server): config endpoint serving MTProto credentials"
```

---

### Task 8: Migration SQL + operational scripts

**Files:**
- Create: `apps/server/supabase/migrations/0001_media_files.sql`, `scripts/set-webhook.ts`, `scripts/new-api-key.ts`, `scripts/set-webhook.test.ts` (server's vitest picks it up? no — put the test at `scripts/set-webhook.test.ts` and run with the root `tsx`-free approach below)

Script tooling: add root devDeps `tsx`, `dotenv`; root scripts: `set-webhook: "tsx scripts/set-webhook.ts"`, `new-api-key: "tsx scripts/new-api-key.ts"`. Tests for the pure payload builder live in `scripts/set-webhook.test.ts` and run via the server package (`pnpm --filter server exec vitest run ../../scripts/set-webhook.test.ts` — add `include: ["../../scripts/**/*.test.ts", "src/**/*.test.ts"]` to the server vitest config in this task).

- [ ] **Interfaces:**
  - Produces: `buildSetWebhookPayload(baseUrl: string, secret: string)` → exactly `{ url: "<baseUrl>/api/webhook", secret_token: secret, allowed_updates: ["message","edited_message","channel_post","edited_channel_post"], drop_pending_updates: false, max_connections: 40 }`. CLI: `tsx scripts/set-webhook.ts [--dry-run]` — loads `.env` (dotenv), requires `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `PUBLIC_BASE_URL`; `--dry-run` prints the payload with `secret_token` redacted to `"***"` and sends nothing; without it, POSTs to `https://api.telegram.org/bot<token>/setWebhook` and prints the Telegram response.
  - `new-api-key.ts`: prints `crypto.randomBytes(32).toString("base64url")`.
- Consumes: spec §5.2 (verbatim payload fields) and spec §2 (SQL).

- [ ] **Step 1: Create the migration file**

`0001_media_files.sql` — copy spec §2 verbatim (table, CHECK, RLS enable, all six indexes, the commented-out future `status` line).

- [ ] **Step 2: Write the failing test for the payload builder**

```ts
// scripts/set-webhook.test.ts
import { buildSetWebhookPayload } from "./set-webhook";

test("payload matches the spec's setWebhook contract", () => {
  expect(buildSetWebhookPayload("https://tg.example.com", "s".repeat(32))).toEqual({
    url: "https://tg.example.com/api/webhook",
    secret_token: "s".repeat(32),
    allowed_updates: ["message", "edited_message", "channel_post", "edited_channel_post"],
    drop_pending_updates: false,
    max_connections: 40,
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter server exec vitest run ../../scripts/set-webhook.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement both scripts**

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter server exec vitest run` → PASS (now includes the script test).

- [ ] **Step 6: Commit**

```bash
git add apps/server/supabase scripts package.json pnpm-lock.yaml && git commit -m "feat(server): media_files migration and ops scripts"
```

---

### Task 9: Deploy + live smoke test ⚠️ OWNER-GATED

**Files:**
- Create: nothing in the repo (operational task; evidence goes in the PR description)

**Interfaces:**
- Consumes: spec §5.4–§5.5 (env vars, checklist order) and §5.5 prerequisites: a BotFather bot with privacy mode **disabled**, `api_id`/`api_hash` from my.telegram.org, and a test group with the bot added — **none of these exist yet; this task pairs the owner with the builder. No live step runs before they do.**

- [ ] **Step 1: Apply the migration**

Paste `0001_media_files.sql` into the Supabase SQL editor (or `supabase db push`) on the project. Verify: table + 6 indexes exist in the Supabase table editor; RLS shows as enabled with zero policies.

- [ ] **Step 2: Deploy to Vercel**

Import the repo; Vercel project **Root Directory = `apps/server`**. Set the eight env vars from spec §5.1 (owner supplies the Telegram values; `TEAM_CHAT_IDS` gets the test group's id). Deploy. Verify: `https://<app>.vercel.app/api/files` (no auth) returns 401 — that proves the route is live and guarded.

- [ ] **Step 3: Register the webhook**

Run: `pnpm set-webhook --dry-run` (owner reviews redacted payload) then `pnpm set-webhook`. Verify: `curl https://api.telegram.org/bot$TOKEN/getWebhookInfo` shows the correct `url` and the four `allowed_updates`.

- [ ] **Step 4: Live ingest smoke**

In the test group, send: a photo, a >50 MB video, and a 2-photo album. Verify in the Supabase table editor: 4 rows (album = 2), correct `file_name`/`mime_type`/`file_size`, album rows share `media_group_id`, `sender_name` populated.

- [ ] **Step 5: API smoke**

```bash
curl -s -H "Authorization: Bearer $DESKTOP_API_KEY" \
  "https://<app>.vercel.app/api/files?limit=10&media_type=video"
```
Verify: 200, `data` length ≥ 1, `pagination.total` ≥ 4; `q=design`-style search and a bad `media_type` behave per Task 6 contract.

- [ ] **Step 6: Commit any follow-ups (env var docs, fixes found live) and record results in the PR description**
