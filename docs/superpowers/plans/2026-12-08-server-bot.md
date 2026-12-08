# Telegram Media Archiver — Server Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Revision 2 (2026-12-08): flash-tuned.** This plan is written for implementation by
> **glm-5.3-flash** subagents. Consequence: every task is self-contained, every non-trivial
> file appears in full, every step is one action with one check, and there is a strict
> escalation protocol. Where code is given, it is the requirement — not a suggestion.

**Goal:** A Next.js (App Router) API on Vercel that ingests Telegram media messages via webhook into Supabase and serves a Bearer-protected, searchable catalog API.

**Architecture:** Three route handlers (`POST /api/webhook`, `GET /api/files`, `GET /api/config`) over one Supabase table (`media_files`) keyed `unique(chat_id, message_id)`. The server stores metadata only — file bytes never touch Vercel. All secrets are env vars; RLS is enabled with no policies; the service-role key never leaves the server.

**Tech Stack:** pnpm workspaces monorepo, Next.js 15 (App Router, `src/` dir), TypeScript, zod, `@supabase/supabase-js` v2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-telegram-media-archiver-design.md` — §2 schema, §3 API contracts, §5 security/deployment. The plan argues from the spec; read both.

## Flash Executor Contract

Every implementer dispatch MUST carry this section verbatim. The implementer:

1. **Transcribes, doesn't design.** Where this plan gives code, copy it exactly (only the step's named adjustments). Where it gives a test, the code must make that exact test pass.
2. **Verifies every step.** Run the step's command; if the output differs from the expected output, stop and fix before moving on. Never continue past a failing step, never commit with failing tests.
3. **Never invents library APIs.** If code you need is not in this brief, use only what existing files, the brief's links, or official docs give you. If you cannot find it within a few focused attempts, report **BLOCKED** with the exact error text — do not guess.
4. **Escalates after 3 attempts.** If the same test or compile error persists after 3 fix attempts, report **BLOCKED** with the error output. Do not thrash.
5. **Builds nothing extra.** No files, deps, refactorings, renames, or "improvements" beyond what a step names. YAGNI.
6. **Commits only at the task's commit step**, with the exact message given.

## Global Constraints

- Monorepo: pnpm workspaces; packages `apps/*` and `packages/*`; package names `server`, `desktop`, `@tgarchive/shared`.
- API contract is **additive-only**: fields may be added, never removed, renamed, or repurposed — old desktop binaries must keep working.
- `media_type` values, verbatim: `photo`, `document`, `video`, `audio`, `voice`, `video_note`, `animation`, `sticker`.
- Dedup key: `unique (chat_id, message_id)`; every insert uses `upsert(row, { onConflict: "chat_id,message_id" })`.
- RLS enabled on `media_files` with **no policies** (deny by default); `SUPABASE_SERVICE_ROLE_KEY` is server-only — never in client code, logs, or git.
- All secret comparisons (webhook token, Bearer key) are timing-safe: sha256 digest both sides, then `crypto.timingSafeEqual`.
- Unset `TEAM_CHAT_IDS` means ingest **nothing** (fail closed).
- Error envelope for 4xx/5xx from our routes: `{ "error": { "code": string, "message": string } }`; codes: `unauthorized`, `invalid_query`, `config_missing`, `internal`.
- Route handlers use plain `Response.json(...)` / `new Response(...)` — never import from `next/server` (keeps them unit-testable with zero Next runtime).
- Never log tokens or keys. Node >= 20. Every task ends with a conventional commit.

## Review Focus

The inputs most likely to bite that no live traffic exercises; each is pinned by a test in its owning task:

1. Telegram re-delivers the same update (retries, edited captions) → must never create duplicate rows or error on conflict → Task 5 (`duplicate redelivery` test); Task 4 (edited-caption fixture).
2. `photo` payloads carry no `file_name`/`mime_type` → derived `photo_<file_unique_id>.jpg` / `image/jpeg`, size from the largest array entry → Task 4.
3. Albums: N updates sharing `media_group_id` → N rows, one per `message_id` → Task 4.
4. Wrong/missing `X-Telegram-Bot-Api-Secret-Token` → 401, empty body, zero DB calls → Task 5.
5. Bad query params (`media_type=bogus`, `limit=abc`, `offset=-1`) → 400 with error envelope, never a 500; out-of-range positive `limit` clamps to 100 → Task 6.

## File Structure

```
├─ pnpm-workspace.yaml            # Task 1
├─ package.json                   # Tasks 1, 8 (root scripts added in 8)
├─ .gitignore                     # Task 1 (extends existing)
├─ scripts/
│  ├─ set-webhook.ts              # Task 8 (thin CLI; imports the builder from server src)
│  └─ new-api-key.ts              # Task 8
├─ packages/
│  └─ shared/
│     ├─ package.json             # Task 2
│     ├─ src/index.ts             # Task 2
│     ├─ src/schemas.ts           # Task 2 (full code below)
│     └─ src/schemas.test.ts      # Task 2
└─ apps/
   └─ server/                     # Task 3 (create-next-app), name "server"
      ├─ .env.example             # Task 3
      ├─ next.config.ts           # Task 3 (modified: transpilePackages)
      ├─ vitest.config.ts         # Task 3
      ├─ supabase/
      │  └─ migrations/0001_media_files.sql   # Task 8
      └─ src/
         ├─ lib/
         │  ├─ supabase.ts        # Task 3
         │  ├─ auth.ts            # Task 3
         │  ├─ auth.test.ts       # Task 3
         │  ├─ fixtures.ts        # Task 4 (shared test fixtures — not a test file)
         │  ├─ telegram.ts        # Task 4
         │  ├─ telegram.test.ts   # Task 4
         │  ├─ set-webhook-payload.ts       # Task 8
         │  └─ set-webhook-payload.test.ts  # Task 8
         └─ app/api/
            ├─ webhook/route.ts + route.test.ts   # Task 5
            ├─ files/route.ts + route.test.ts     # Task 6
            └─ config/route.ts + route.test.ts    # Task 7
```

---

### Task 1: Monorepo scaffold

**Files:**
- Create: `pnpm-workspace.yaml`; Modify: root `package.json` (create), `.gitignore` (extend)

**Interfaces:**
- Produces: workspace in which package names `server`, `desktop`, `@tgarchive/shared` resolve, and `pnpm --filter <name> ...` works. Every later task depends on this.

- [ ] **Step 1: Create `pnpm-workspace.yaml` (exact content)**

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

- [ ] **Step 2: Create root `package.json` (exact content)**

```json
{
  "name": "telegram-filemanager-bot",
  "private": true,
  "packageManager": "pnpm@9",
  "scripts": {
    "build": "pnpm -r build",
    "test": "pnpm -r test"
  }
}
```

Note: if a locally installed newer pnpm warns about `packageManager: "pnpm@9"`, keep it anyway — Vercel reads it at deploy time; local runs are not corepack-enforced in this environment.

- [ ] **Step 3: Extend `.gitignore`** — the file currently contains one line, `.DS_Store`. Keep it and append exactly:

```
node_modules/
.next/
dist/
target/
.env
.env.local
.env.*.local
.env.desktop.local
*.session
.superpowers/
```

- [ ] **Step 4: Verify install**

Run: `pnpm install`
Expected: exit 0; `pnpm-lock.yaml` created; `git status --porcelain` shows the new/changed files only.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "chore: pnpm monorepo scaffold"
```

---

### Task 2: Shared API contract (`packages/shared`)

**Files:**
- Create: `packages/shared/package.json`, `src/schemas.ts`, `src/index.ts`, `src/schemas.test.ts`

**Interfaces:**
- Produces (all re-exported from `@tgarchive/shared`; later server tasks import these exact names): `MEDIA_TYPES`, `MediaType`, `MediaFileRowSchema`, `MediaFileRow`, `MediaFileInsertSchema`, `MediaFileInsert`, `FilesResponseSchema`, `FilesResponse`, `ErrorResponseSchema`, `ConfigResponseSchema`, `ConfigResponse`.

- [ ] **Step 1: Create `packages/shared/package.json` (exact content)**

```json
{
  "name": "@tgarchive/shared",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "scripts": { "test": "vitest run" },
  "dependencies": { "zod": "^3.24.0" },
  "devDependencies": { "vitest": "^2.1.0" }
}
```

- [ ] **Step 2: Create `src/schemas.ts` (exact content)**

```ts
import { z } from "zod";

export const MEDIA_TYPES = [
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "video_note",
  "animation",
  "sticker",
] as const;

export type MediaType = (typeof MEDIA_TYPES)[number];

// Wire rows: strict on write for inserts, permissive (strip) for read schemas.
export const MediaFileRowSchema = z.object({
  id: z.string(),
  chat_id: z.number(),
  message_id: z.number(),
  media_type: z.enum(MEDIA_TYPES),
  file_unique_id: z.string(),
  file_name: z.string().nullable(),
  mime_type: z.string().nullable(),
  file_size: z.number().nullable(),
  media_group_id: z.string().nullable(),
  sender_user_id: z.number().nullable(),
  sender_name: z.string().nullable(),
  caption: z.string().nullable(),
  message_date: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type MediaFileRow = z.infer<typeof MediaFileRowSchema>;

// Strict: a full row (with id/created_at/updated_at) must FAIL this schema —
// it catches extractor typos (see schemas.test.ts).
export const MediaFileInsertSchema = MediaFileRowSchema.omit({
  id: true,
  created_at: true,
  updated_at: true,
}).strict();

export type MediaFileInsert = z.infer<typeof MediaFileInsertSchema>;

export const FilesResponseSchema = z.object({
  data: z.array(MediaFileRowSchema),
  pagination: z.object({
    total: z.number(),
    limit: z.number(),
    offset: z.number(),
  }),
});

export type FilesResponse = z.infer<typeof FilesResponseSchema>;

export const ErrorResponseSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export const ConfigResponseSchema = z.object({
  api_id: z.number(),
  api_hash: z.string(),
  bot_token: z.string(),
  webhook_secret: z.string(),
});

export type ConfigResponse = z.infer<typeof ConfigResponseSchema>;
```

- [ ] **Step 3: Create `src/index.ts` (exact content)**

```ts
export * from "./schemas";
```

- [ ] **Step 4: Create `src/schemas.test.ts` (exact content)**

```ts
import {
  MEDIA_TYPES,
  MediaFileRowSchema,
  MediaFileInsertSchema,
  ConfigResponseSchema,
} from "./schemas";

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
    "photo",
    "document",
    "video",
    "audio",
    "voice",
    "video_note",
    "animation",
    "sticker",
  ]);
});

test("MediaFileRowSchema accepts the contract row", () => {
  expect(MediaFileRowSchema.safeParse(row).success).toBe(true);
});

test("MediaFileRowSchema rejects unknown media_type", () => {
  expect(MediaFileRowSchema.safeParse({ ...row, media_type: "blob" }).success).toBe(false);
});

test("MediaFileInsertSchema is the strict row minus id/created_at/updated_at", () => {
  const { id, created_at, updated_at, ...insert } = row;
  expect(MediaFileInsertSchema.safeParse(insert).success).toBe(true);
  // The full row must fail: strict() rejects the extra keys.
  expect(MediaFileInsertSchema.safeParse(row).success).toBe(false);
});

test("ConfigResponseSchema includes webhook_secret", () => {
  expect(
    ConfigResponseSchema.safeParse({
      api_id: 123456,
      api_hash: "a".repeat(32),
      bot_token: "1:abc",
      webhook_secret: "s".repeat(32),
    }).success,
  ).toBe(true);
});
```

- [ ] **Step 5: Install and run tests**

Run: `pnpm install && pnpm --filter @tgarchive/shared test`
Expected: 5 tests PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/ pnpm-lock.yaml && git commit -m "feat(shared): zod API contract for media files"
```

---

### Task 3: `apps/server` scaffold + Supabase client + auth guards

**Files:**
- Create: `apps/server/**` (create-next-app), `.env.example`, `vitest.config.ts`, `src/lib/supabase.ts`, `src/lib/auth.ts`, `src/lib/auth.test.ts`
- Modify: `next.config.ts` (template file)

**Interfaces:**
- Produces:
  - `getSupabaseAdmin(): SupabaseClient` (`src/lib/supabase.ts`) — throws `Error("SUPABASE_URL is not set")` / `Error("SUPABASE_SERVICE_ROLE_KEY is not set")` when missing.
  - `verifyTelegramSecret(header: string | null, expected: string): boolean` and `verifyBearerToken(header: string | null, expected: string): boolean` (`src/lib/auth.ts`) — timing-safe; empty `expected` → always `false`.
  - `parseTeamChatIds(raw: string | undefined): Set<number>` — fail closed (undefined/empty → empty set).

- [ ] **Step 1: Scaffold Next.js**

Run from repo root:
`pnpm dlx create-next-app@latest apps/server --ts --app --src-dir --no-tailwind --no-eslint --import-alias "@/*" --use-pnpm --turbopack --yes`

- [ ] **Step 2: Verify scaffold builds**

Run: `pnpm --filter server build`
Expected: exit 0.

- [ ] **Step 3: Add dependencies**

Run:
`pnpm --filter server add zod @supabase/supabase-js "@tgarchive/shared@workspace:*" && pnpm --filter server add -D vitest`

- [ ] **Step 4: Replace `apps/server/next.config.ts` (exact content)**

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@tgarchive/shared"],
};

export default nextConfig;
```

- [ ] **Step 5: Create `apps/server/vitest.config.ts` (exact content)**

```ts
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve("./src"),
      "@tgarchive/shared": path.resolve("../../packages/shared/src/index.ts"),
    },
  },
});
```

- [ ] **Step 6: Add test script** — in `apps/server/package.json` scripts add exactly: `"test": "vitest run"`.

- [ ] **Step 7: Create `src/lib/auth.test.ts` (exact content)**

```ts
import { parseTeamChatIds, verifyBearerToken, verifyTelegramSecret } from "./auth";

test("accepts the correct secret", () => {
  expect(verifyTelegramSecret("s3cret".repeat(6), "s3cret".repeat(6))).toBe(true);
});

test("rejects a wrong secret, a missing header, and an empty expected value", () => {
  expect(verifyTelegramSecret("wrong", "s3cret".repeat(6))).toBe(false);
  expect(verifyTelegramSecret(null, "s3cret".repeat(6))).toBe(false);
  expect(verifyTelegramSecret("anything", "")).toBe(false);
});

test("bearer checks strip the prefix and behave the same", () => {
  expect(verifyBearerToken("Bearer key123", "key123")).toBe(true);
  expect(verifyBearerToken("Bearer nope", "key123")).toBe(false);
  expect(verifyBearerToken(null, "key123")).toBe(false);
  expect(verifyBearerToken("Bearer x", "")).toBe(false);
});

test("parseTeamChatIds fails closed", () => {
  expect(parseTeamChatIds(undefined).size).toBe(0);
  expect(parseTeamChatIds("").size).toBe(0);
  expect(parseTeamChatIds("-1001234567890, -42").has(-1001234567890)).toBe(true);
  expect(parseTeamChatIds("-1001234567890, -42").has(-42)).toBe(true);
});
```

- [ ] **Step 8: Run tests to verify they fail**

Run: `pnpm --filter server test`
Expected: FAIL — `./auth` (and `./supabase`) not found.

- [ ] **Step 9: Create `src/lib/auth.ts` (exact content)**

```ts
import { createHash, timingSafeEqual } from "node:crypto";

/** Timing-safe equality via sha256 digests (equal length for timingSafeEqual). */
function safeEqual(candidate: string, expected: string): boolean {
  if (expected.length === 0) return false; // unset expected secret => never accept
  const hc = createHash("sha256").update(candidate, "utf8").digest();
  const he = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(hc, he);
}

export function verifyTelegramSecret(header: string | null, expected: string): boolean {
  return header !== null && safeEqual(header, expected);
}

export function verifyBearerToken(header: string | null, expected: string): boolean {
  if (header === null) return false;
  const candidate = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : header;
  return safeEqual(candidate, expected);
}

/** Comma-separated chat ids -> Set<number>. Unset/empty -> empty set (ingest nothing). */
export function parseTeamChatIds(raw: string | undefined): Set<number> {
  if (!raw) return new Set();
  const ids = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => /^-?\d+$/.test(part))
    .map((part) => Number(part));
  return new Set(ids);
}
```

- [ ] **Step 10: Create `src/lib/supabase.ts` (exact content)**

```ts
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Server-only service-role client. Never import from client code.
 * Env is read per call; missing values throw immediately.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url) throw new Error("SUPABASE_URL is not set");
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return createClient(url, key, { auth: { persistSession: false } });
}
```

- [ ] **Step 11: Run tests to verify they pass**

Run: `pnpm --filter server test`
Expected: PASS (4 auth tests).

- [ ] **Step 12: Create `apps/server/.env.example` (exact content)**

```
TELEGRAM_WEBHOOK_SECRET=
TEAM_CHAT_IDS=
DESKTOP_API_KEY=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
TELEGRAM_API_ID=
TELEGRAM_API_HASH=
TELEGRAM_BOT_TOKEN=
```

- [ ] **Step 13: Verify build still passes, then commit**

Run: `pnpm --filter server build`
Expected: exit 0.

```bash
git add apps/server pnpm-lock.yaml && git commit -m "feat(server): scaffold, supabase admin client, timing-safe auth guards"
```

---

### Task 4: Telegram update extractor (pure logic)

**Files:**
- Create: `src/lib/fixtures.ts`, `src/lib/telegram.ts`, `src/lib/telegram.test.ts`

**Interfaces:**
- Consumes: `MediaFileInsert` from `@tgarchive/shared`.
- Produces: `extractMediaFile(update: unknown): MediaFileInsert | null` — pure, no I/O. Rules (all pinned by the code below): reads `message`/`edited_message`/`channel_post`/`edited_channel_post` (first present wins); media priority order `photo → document → video → audio → voice → video_note → animation → sticker`; derived names per the derivation table in the code; photos use the largest `width*height` entry; `from` absent → null sender fields; `message_date = new Date(date * 1000).toISOString()`.

- [ ] **Step 1: Create `src/lib/fixtures.ts` (exact content — real-shaped minimal Bot API updates; NOT a test file, imported by Task 5 tests too)**

```ts
// Minimal, real-shaped Bot API Update fixtures for tests. Not a .test file on purpose:
// route tests (Task 5) import these too.

const SENDER = { id: 987654321, first_name: "Yauheni", is_bot: false };
const CHAT = { id: -1001234567890, type: "supergroup" };
export const DATE = 1799032991;

export const videoUpdate = {
  update_id: 1001,
  message: {
    message_id: 4821,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    caption: "Final cut — v2",
    media_group_id: "1327481290123",
    video: {
      file_id: "BAACAgIAAx0DbAAB",
      file_unique_id: "AQADUp8AAavI0Us",
      file_name: "design-review-12.mp4",
      mime_type: "video/mp4",
      file_size: 486400000,
    },
  },
};

export const photoUpdate = {
  update_id: 1002,
  message: {
    message_id: 102,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    photo: [
      { file_id: "p-small", file_unique_id: "AgACphotoUID", width: 640, height: 360, file_size: 38000 },
      { file_id: "p-big", file_unique_id: "AgACphotoUID", width: 1280, height: 720, file_size: 120000 },
    ],
  },
};

export const albumUpdateA = {
  update_id: 1003,
  message: {
    message_id: 201,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    caption: "Album cover shot",
    media_group_id: "g1",
    photo: [
      { file_id: "p-a", file_unique_id: "AgACalbumA", width: 800, height: 600, file_size: 50000 },
    ],
  },
};

export const albumUpdateB = {
  update_id: 1004,
  message: {
    message_id: 202,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    media_group_id: "g1",
    document: {
      file_id: "d-b",
      file_unique_id: "AQADdocB",
      file_name: "album-notes.pdf",
      mime_type: "application/pdf",
      file_size: 9999,
    },
  },
};

export const textUpdate = {
  update_id: 1005,
  message: { message_id: 1, from: SENDER, chat: CHAT, date: DATE, text: "hi" },
};

export const memberUpdate = {
  update_id: 1006,
  my_chat_member: {
    from: SENDER,
    chat: CHAT,
    date: DATE,
    new_chat_member: { user: SENDER, status: "member" },
  },
};

export const editedUpdate = {
  update_id: 1007,
  edited_message: {
    message_id: 4821,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    edit_date: DATE + 60,
    caption: "Edited caption",
    video: {
      file_id: "BAACAgIAAx0DbAAB",
      file_unique_id: "AQADUp8AAavI0Us",
      file_name: "design-review-12.mp4",
      mime_type: "video/mp4",
      file_size: 486400000,
    },
  },
};

export const anonymousUpdate = {
  update_id: 1008,
  message: {
    message_id: 103,
    chat: CHAT,
    date: DATE,
    document: {
      file_id: "d-anon",
      file_unique_id: "AQADdocAnon",
      file_name: "anonymous.txt",
      mime_type: "text/plain",
      file_size: 10,
    },
  },
};
```

- [ ] **Step 2: Create `src/lib/telegram.test.ts` (exact content)**

```ts
import { extractMediaFile } from "./telegram";
import {
  albumUpdateA,
  albumUpdateB,
  anonymousUpdate,
  DATE,
  editedUpdate,
  memberUpdate,
  photoUpdate,
  textUpdate,
  videoUpdate,
} from "./fixtures";

test("extracts a video message with full metadata", () => {
  expect(extractMediaFile(videoUpdate)).toEqual({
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
    message_date: new Date(DATE * 1000).toISOString(),
  });
});

test("photo gets derived file_name/mime and the largest size", () => {
  const row = extractMediaFile(photoUpdate);
  expect(row?.file_name).toBe("photo_AgACphotoUID.jpg");
  expect(row?.mime_type).toBe("image/jpeg");
  expect(row?.file_size).toBe(120000);
  expect(row?.media_type).toBe("photo");
});

test("album messages share media_group_id and extract independently", () => {
  const a = extractMediaFile(albumUpdateA);
  const b = extractMediaFile(albumUpdateB);
  expect(a?.media_group_id).toBe("g1");
  expect(b?.media_group_id).toBe("g1");
  expect(a?.message_id).toBe(201);
  expect(b?.message_id).toBe(202);
});

test("text-only and service messages return null", () => {
  expect(extractMediaFile(textUpdate)).toBeNull();
  expect(extractMediaFile(memberUpdate)).toBeNull();
});

test("edited_message updates are extracted (caption edits refresh the row)", () => {
  const row = extractMediaFile(editedUpdate);
  expect(row?.caption).toBe("Edited caption");
  expect(row?.chat_id).toBe(-1001234567890);
  expect(row?.message_id).toBe(4821);
});

test("anonymous admin yields null sender fields", () => {
  const row = extractMediaFile(anonymousUpdate);
  expect(row?.sender_user_id).toBeNull();
  expect(row?.sender_name).toBeNull();
  expect(row?.file_name).toBe("anonymous.txt");
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm --filter server test`
Expected: FAIL — `./telegram` not found.

- [ ] **Step 4: Create `src/lib/telegram.ts` (exact content)**

```ts
import type { MediaFileInsert } from "@tgarchive/shared";

type TgUser = { id: number; first_name?: string; last_name?: string };
type TgChat = { id: number };
type TgFile = {
  file_id?: string;
  file_unique_id?: string;
  file_size?: number;
  file_name?: string;
  mime_type?: string;
  is_animated?: boolean;
  is_video?: boolean;
};
type TgPhotoSize = TgFile & { width: number; height: number };
type TgMessage = {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  date: number;
  caption?: string;
  media_group_id?: string;
  photo?: TgPhotoSize[];
  document?: TgFile;
  video?: TgFile;
  audio?: TgFile;
  voice?: TgFile;
  video_note?: TgFile;
  animation?: TgFile;
  sticker?: TgFile;
};
type TgUpdate = {
  update_id?: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  channel_post?: TgMessage;
  edited_channel_post?: TgMessage;
};

// Priority order doubles as the media_type value.
const MEDIA_KEYS = [
  "photo",
  "document",
  "video",
  "audio",
  "voice",
  "video_note",
  "animation",
  "sticker",
] as const;
type MediaKey = (typeof MEDIA_KEYS)[number];

export function extractMediaFile(update: unknown): MediaFileInsert | null {
  const u = update as TgUpdate;
  const msg = u.message ?? u.edited_message ?? u.channel_post ?? u.edited_channel_post;
  if (!msg) return null;

  const mediaKey = MEDIA_KEYS.find((key) => msg[key] !== undefined);
  if (!mediaKey) return null;

  const fileUnique = fileUniqueIdFor(msg, mediaKey);
  if (!fileUnique) return null;

  const { fileName, mimeType } = deriveNames(msg, mediaKey, fileUnique);

  return {
    chat_id: msg.chat.id,
    message_id: msg.message_id,
    media_type: mediaKey,
    file_unique_id: fileUnique,
    file_name: fileName,
    mime_type: mimeType,
    file_size: fileSizeFor(msg, mediaKey),
    media_group_id: msg.media_group_id ?? null,
    sender_user_id: msg.from?.id ?? null,
    sender_name: senderName(msg.from),
    caption: msg.caption ?? null,
    message_date: new Date(msg.date * 1000).toISOString(),
  };
}

function largestPhoto(photos: TgPhotoSize[]): TgPhotoSize {
  return photos.reduce((best, p) =>
    p.width * p.height > best.width * best.height ? p : best,
  );
}

function fileUniqueIdFor(msg: TgMessage, key: MediaKey): string | null {
  if (key === "photo") {
    const photos = msg.photo ?? [];
    if (photos.length === 0) return null;
    return largestPhoto(photos).file_unique_id ?? null;
  }
  const media = msg[key] as TgFile | undefined;
  return media?.file_unique_id ?? null;
}

function fileSizeFor(msg: TgMessage, key: MediaKey): number | null {
  if (key === "photo") {
    const photos = msg.photo ?? [];
    if (photos.length === 0) return null;
    return largestPhoto(photos).file_size ?? null;
  }
  const media = msg[key] as TgFile | undefined;
  return media?.file_size ?? null;
}

// Derivation table (spec §2): fallbacks only when Telegram omits the field.
function deriveNames(
  msg: TgMessage,
  key: MediaKey,
  uid: string,
): { fileName: string | null; mimeType: string | null } {
  const media = msg[key] as TgFile | undefined;
  const raw = media?.file_name ?? null;
  const mime = media?.mime_type ?? null;

  if (key === "photo") {
    return { fileName: raw ?? `photo_${uid}.jpg`, mimeType: mime ?? "image/jpeg" };
  }
  if (key === "sticker") {
    const animated = Boolean(media?.is_animated || media?.is_video);
    return {
      fileName: raw ?? `sticker_${uid}${animated ? ".tgs" : ".webp"}`,
      mimeType: mime ?? (animated ? "application/x-tgsticker" : "image/webp"),
    };
  }
  const fallbacks: Record<Exclude<MediaKey, "photo" | "sticker">, [string, string]> = {
    document: [`document_${uid}`, "application/octet-stream"],
    video: [`video_${uid}.mp4`, "video/mp4"],
    audio: [`audio_${uid}`, "audio/mpeg"],
    voice: [`voice_${uid}.ogg`, "audio/ogg"],
    video_note: [`video_note_${uid}.mp4`, "video/mp4"],
    animation: [`animation_${uid}.mp4`, "video/mp4"],
  };
  const [fallbackName, fallbackMime] = fallbacks[key as Exclude<MediaKey, "photo" | "sticker">];
  return { fileName: raw ?? fallbackName, mimeType: mime ?? fallbackMime };
}

function senderName(from: TgUser | undefined): string | null {
  if (!from) return null;
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ").trim();
  return name.length > 0 ? name : null;
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter server test`
Expected: PASS (auth + extractor tests).

- [ ] **Step 6: Commit**

```bash
git add apps/server/src && git commit -m "feat(server): telegram media extractor with derived names"
```

---

### Task 5: `POST /api/webhook`

**Files:**
- Create: `src/app/api/webhook/route.ts`, `src/app/api/webhook/route.test.ts`

**Interfaces:**
- Consumes: `verifyTelegramSecret`, `parseTeamChatIds` (Task 3), `extractMediaFile` (Task 4), `getSupabaseAdmin` (Task 3), fixtures (Task 4).
- Produces: `export async function POST(req: Request): Promise<Response>`; `export const runtime = "nodejs"`. Behavior: wrong/missing secret → 401 with empty body and zero DB calls; unparseable body → logged warning + `200 {"ok":true}`; non-media or non-allowlisted chat → `200 {"ok":true}` with no DB call; media → upsert on `(chat_id, message_id)`; any Supabase error is logged and still returns `200` (Telegram must never retry a successful ingest).

- [ ] **Step 1: Create `src/app/api/webhook/route.test.ts` (exact content)**

```ts
import { afterEach, beforeEach, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const upsert = vi.fn();
  const from = vi.fn(() => ({ upsert }));
  return { upsert, from };
});

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from }),
}));

import { POST } from "./route";
import { videoUpdate, textUpdate } from "@/lib/fixtures";

const SECRET = "s".repeat(32);

function post(update: unknown, secret: string | null = SECRET) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (secret !== null) headers["x-telegram-bot-api-secret-token"] = secret;
  return POST(
    new Request("http://localhost/api/webhook", {
      method: "POST",
      headers,
      body: typeof update === "string" ? update : JSON.stringify(update),
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("TEAM_CHAT_IDS", "-1001234567890");
  mocks.upsert.mockReset();
  mocks.upsert.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("wrong secret: 401, empty body, zero DB calls", async () => {
  const res = await post(videoUpdate, "wrong-secret");
  expect(res.status).toBe(401);
  expect(await res.text()).toBe("");
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("missing secret header: 401", async () => {
  const res = await post(videoUpdate, null);
  expect(res.status).toBe(401);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("non-media update: 200 ok, no DB call", async () => {
  const res = await post(textUpdate);
  expect(res.status).toBe(200);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("chat outside TEAM_CHAT_IDS allowlist: 200 ok, no DB call", async () => {
  const stray = structuredClone(videoUpdate);
  stray.message.chat.id = -999;
  const res = await post(stray);
  expect(res.status).toBe(200);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

test("media update: upsert keyed on (chat_id, message_id)", async () => {
  const res = await post(videoUpdate);
  expect(res.status).toBe(200);
  expect(mocks.upsert).toHaveBeenCalledTimes(1);
  const [row, opts] = mocks.upsert.mock.calls[0];
  expect(row.chat_id).toBe(-1001234567890);
  expect(row.message_id).toBe(4821);
  expect(row.media_type).toBe("video");
  expect(row.file_unique_id).toBe("AQADUp8AAavI0Us");
  expect(opts).toEqual({ onConflict: "chat_id,message_id" });
});

test("duplicate redelivery: same upsert, both 200, no throw", async () => {
  await post(videoUpdate);
  const res = await post(videoUpdate);
  expect(res.status).toBe(200);
  expect(mocks.upsert).toHaveBeenCalledTimes(2);
});

test("invalid JSON body still 200s", async () => {
  const res = await post("not json");
  expect(res.status).toBe(200);
  expect(mocks.upsert).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter server test`
Expected: FAIL — `./route` not found.

- [ ] **Step 3: Create `src/app/api/webhook/route.ts` (exact content)**

```ts
import { verifyTelegramSecret, parseTeamChatIds } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { extractMediaFile } from "@/lib/telegram";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  const secretOk = verifyTelegramSecret(
    req.headers.get("x-telegram-bot-api-secret-token"),
    process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
  );
  if (!secretOk) {
    // Empty body; nothing else happens.
    return new Response(null, { status: 401 });
  }

  let update: unknown;
  try {
    update = JSON.parse(await req.text());
  } catch {
    console.warn("webhook: unparseable body");
    return Response.json({ ok: true });
  }

  const row = extractMediaFile(update);
  if (row !== null && parseTeamChatIds(process.env.TEAM_CHAT_IDS).has(row.chat_id)) {
    const { error } = await getSupabaseAdmin()
      .from("media_files")
      .upsert(row, { onConflict: "chat_id,message_id" });
    if (error) {
      // Never fail the webhook: Telegram would retry a successful ingest.
      console.error("webhook: upsert failed:", error.message);
    }
  }

  return Response.json({ ok: true });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter server test`
Expected: PASS (all suites so far).

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/app && git commit -m "feat(server): telegram webhook with secret validation and allowlist"
```

---

### Task 6: `GET /api/files`

**Files:**
- Create: `src/app/api/files/route.ts`, `src/app/api/files/route.test.ts`

**Interfaces:**
- Consumes: `verifyBearerToken` vs `process.env.DESKTOP_API_KEY`; `getSupabaseAdmin`; `FilesResponseSchema`, `MEDIA_TYPES` from `@tgarchive/shared`.
- Produces: `export async function GET(req: Request): Promise<Response>`; `export const dynamic = "force-dynamic"`.
  - 401 without valid Bearer; 400 `invalid_query` for `media_type` not in the 8 values or non-numeric/negative `limit`/`offset`/`chat_id`; `limit` > 100 **clamps** to 100.
  - Query: `.select("*", { count: "exact" })`; optional `.or("file_name.ilike.%q%,caption.ilike.%q%")` (q stripped of `,()` chars); optional `.eq("media_type", …)` / `.eq("chat_id", …)`; always `.order("message_date", { ascending: false }).order("message_id", { ascending: false }).range(offset, offset + limit - 1)`.
  - 200 body validated by `FilesResponseSchema` with `pagination { total: count, limit, offset }`; Supabase error → 500 `internal`.

- [ ] **Step 1: Create `src/app/api/files/route.test.ts` (exact content)**

```ts
import { afterEach, beforeEach, test, vi } from "vitest";

const mocks = vi.hoisted(() => {
  // A thenable, chainable stand-in for the supabase-js query builder.
  const state: { result: { data: unknown[]; error: unknown; count: number | null } } = {
    result: { data: [], error: null, count: 0 },
  };
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn(() => chain);
  chain.or = vi.fn(() => chain);
  chain.eq = vi.fn(() => chain);
  chain.order = vi.fn(() => chain);
  chain.range = vi.fn(() => chain);
  chain.then = (onOk: (v: unknown) => unknown, onErr: (e: unknown) => unknown) =>
    Promise.resolve(state.result).then(onOk, onErr);
  const from = vi.fn(() => chain);
  return { chain, state, from };
});

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from }),
}));

import { GET } from "./route";

const KEY = "key123";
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

function get(query = "", auth: string | null = `Bearer ${KEY}`) {
  const headers: Record<string, string> = {};
  if (auth !== null) headers.authorization = auth;
  return GET(new Request(`http://localhost/api/files${query}`, { headers }));
}

beforeEach(() => {
  vi.stubEnv("DESKTOP_API_KEY", KEY);
  vi.clearAllMocks();
  mocks.state.result = { data: [], error: null, count: 0 };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("401 without bearer; zero supabase calls", async () => {
  const res = await get("", null);
  expect(res.status).toBe(401);
  expect(mocks.chain.select).not.toHaveBeenCalled();
});

test("400 invalid_query for bad params", async () => {
  for (const q of ["?media_type=bogus", "?limit=abc", "?offset=-1", "?chat_id=abc"]) {
    const res = await get(q);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_query");
  }
});

test("limit 500 clamps to 100", async () => {
  mocks.state.result = { data: [], error: null, count: 0 };
  const res = await get("?limit=500");
  expect(mocks.chain.range).toHaveBeenCalledWith(0, 99);
  const body = await res.json();
  expect(body.pagination.limit).toBe(100);
});

test("200 with rows and exact total", async () => {
  mocks.state.result = { data: [row, { ...row, id: "2", message_id: 2 }], error: null, count: 1337 };
  const res = await get();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.data).toHaveLength(2);
  expect(body.pagination.total).toBe(1337);
  expect(body.data[0].file_name).toBe("design-review-12.mp4");
});

test("q builds the ilike or-filter", async () => {
  await get("?q=review");
  expect(mocks.chain.or).toHaveBeenCalledWith(
    "file_name.ilike.%review%,caption.ilike.%review%",
  );
});

test("media_type filter reaches .eq", async () => {
  await get("?media_type=video");
  expect(mocks.chain.eq).toHaveBeenCalledWith("media_type", "video");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter server test`
Expected: FAIL — `./route` not found.

- [ ] **Step 3: Create `src/app/api/files/route.ts` (exact content)**

```ts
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
  const clampedLimit = Math.min(limit, 100);

  const qRaw = params.get("q");
  const q = qRaw === null ? undefined : qRaw.trim().replace(/[(),]/g, "");
  const search = q && q.length > 0 ? q : undefined;

  let query = getSupabaseAdmin().from("media_files").select("*", { count: "exact" });
  if (search) query = query.or(`file_name.ilike.%${search}%,caption.ilike.%${search}%`);
  if (mediaType) query = query.eq("media_type", mediaType);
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

  const body = FilesResponseSchema.parse({
    data: data ?? [],
    pagination: { total: count ?? 0, limit: clampedLimit, offset },
  });
  return Response.json(body);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter server test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/app && git commit -m "feat(server): bearer-protected catalog listing with search and filters"
```

---

### Task 7: `GET /api/config`

**Files:**
- Create: `src/app/api/config/route.ts`, `src/app/api/config/route.test.ts`

**Interfaces:**
- Consumes: `verifyBearerToken` vs `DESKTOP_API_KEY`; `ConfigResponseSchema`.
- Produces: `export async function GET(req: Request): Promise<Response>`; `export const dynamic = "force-dynamic"` (env read per request). 401 as Task 6; any of the four env vars missing → 500 `config_missing`; else 200 body validated by `ConfigResponseSchema` with `api_id: Number(TELEGRAM_API_ID)`.

- [ ] **Step 1: Create `src/app/api/config/route.test.ts` (exact content)**

```ts
import { afterEach, beforeEach, test, vi } from "vitest";

import { GET } from "./route";

const KEY = "key123";

function get(auth: string | null = `Bearer ${KEY}`) {
  const headers: Record<string, string> = {};
  if (auth !== null) headers.authorization = auth;
  return GET(new Request("http://localhost/api/config", { headers }));
}

beforeEach(() => {
  vi.stubEnv("DESKTOP_API_KEY", KEY);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("401 without bearer", async () => {
  const res = await get(null);
  expect(res.status).toBe(401);
  expect((await res.json()).error.code).toBe("unauthorized");
});

test("500 config_missing when any env var is absent", async () => {
  const res = await get();
  expect(res.status).toBe(500);
  expect((await res.json()).error.code).toBe("config_missing");
});

test("200 returns the four fields with numeric api_id", async () => {
  vi.stubEnv("TELEGRAM_API_ID", "123456");
  vi.stubEnv("TELEGRAM_API_HASH", "a".repeat(32));
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:abc");
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "s".repeat(32));
  const res = await get();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.api_id).toBe(123456);
  expect(typeof body.api_id).toBe("number");
  expect(body.api_hash).toBe("a".repeat(32));
  expect(body.bot_token).toBe("1:abc");
  expect(body.webhook_secret).toBe("s".repeat(32));
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter server test`
Expected: FAIL — `./route` not found.

- [ ] **Step 3: Create `src/app/api/config/route.ts` (exact content)**

```ts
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

  const body = ConfigResponseSchema.parse({
    api_id: Number(apiId),
    api_hash: apiHash,
    bot_token: botToken,
    webhook_secret: webhookSecret,
  });
  return Response.json(body);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter server test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/app && git commit -m "feat(server): config endpoint serving MTProto credentials"
```

---

### Task 8: Migration SQL + operational scripts

**Files:**
- Create: `apps/server/supabase/migrations/0001_media_files.sql`, `apps/server/src/lib/set-webhook-payload.ts`, `apps/server/src/lib/set-webhook-payload.test.ts`, `scripts/set-webhook.ts`, `scripts/new-api-key.ts`
- Modify: root `package.json` (add devDeps + scripts)

**Interfaces:**
- Produces: `buildSetWebhookPayload(baseUrl: string, secret: string)` in `apps/server/src/lib/set-webhook-payload.ts` — the spec §5.2 payload, used by the CLI and mirrored by the desktop seeding flow. CLI: `pnpm set-webhook [--dry-run]` — loads `.env` (dotenv), requires `TELEGRAM_BOT_TOKEN` + `TELEGRAM_WEBHOOK_SECRET` + `PUBLIC_BASE_URL`; `--dry-run` prints the payload with `secret_token` redacted to `"***"` and sends nothing.

- [ ] **Step 1: Create `apps/server/supabase/migrations/0001_media_files.sql` (exact content — from spec §2)**

```sql
create extension if not exists pg_trgm;

create table if not exists public.media_files (
  id              uuid        primary key default gen_random_uuid(),
  chat_id         bigint      not null,
  message_id      bigint      not null,
  media_type      text        not null,
  file_unique_id  text        not null,
  file_name       text,
  mime_type       text,
  file_size       bigint,
  media_group_id  text,
  sender_user_id  bigint,
  sender_name     text,
  caption         text,
  message_date    timestamptz not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  unique (chat_id, message_id),   -- dedup + the desktop's lookup key

  constraint media_files_media_type_check
    check (media_type in
      ('photo', 'document', 'video', 'audio', 'voice',
       'video_note', 'animation', 'sticker'))
);

-- Deny-by-default: no policies created for any role.
alter table public.media_files enable row level security;

-- Listing & pagination: newest first per chat
create index media_files_sort_idx
  on public.media_files (chat_id, message_date desc, message_id desc);

-- media_type filter + recency sort
create index media_files_media_type_idx
  on public.media_files (media_type, message_date desc);

-- Substring search on filename and caption (ilike '%q%')
create index media_files_file_name_trgm
  on public.media_files using gin (file_name gin_trgm_ops);
create index media_files_caption_trgm
  on public.media_files using gin (caption gin_trgm_ops);

-- Album grouping
create index media_files_media_group_idx
  on public.media_files (media_group_id)
  where media_group_id is not null;

-- (future) local-availability bookkeeping, phone-home state:
-- alter table public.media_files add column status text not null default 'available';
```

- [ ] **Step 2: Create `apps/server/src/lib/set-webhook-payload.ts` (exact content)**

```ts
export function buildSetWebhookPayload(baseUrl: string, secret: string) {
  return {
    url: `${baseUrl.replace(/\/+$/, "")}/api/webhook`,
    secret_token: secret,
    allowed_updates: ["message", "edited_message", "channel_post", "edited_channel_post"],
    drop_pending_updates: false,
    max_connections: 40,
  };
}
```

- [ ] **Step 3: Create `apps/server/src/lib/set-webhook-payload.test.ts` (exact content)**

```ts
import { buildSetWebhookPayload } from "./set-webhook-payload";

test("payload matches the spec's setWebhook contract", () => {
  expect(buildSetWebhookPayload("https://tg.example.com", "s".repeat(32))).toEqual({
    url: "https://tg.example.com/api/webhook",
    secret_token: "s".repeat(32),
    allowed_updates: ["message", "edited_message", "channel_post", "edited_channel_post"],
    drop_pending_updates: false,
    max_connections: 40,
  });
});

test("trailing slash on baseUrl is normalized", () => {
  expect(buildSetWebhookPayload("https://tg.example.com/", "x").url).toBe(
    "https://tg.example.com/api/webhook",
  );
});
```

- [ ] **Step 4: Create `scripts/set-webhook.ts` (exact content)**

```ts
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
```

- [ ] **Step 5: Create `scripts/new-api-key.ts` (exact content)**

```ts
// Run: pnpm new-api-key — prints a fresh DESKTOP_API_KEY value.
import { randomBytes } from "node:crypto";

console.log(randomBytes(32).toString("base64url"));
```

- [ ] **Step 6: Update root `package.json`** — add to `devDependencies`: `"tsx": "^4.19.0"`, `"dotenv": "^16.4.0"`. Add to `scripts`: `"set-webhook": "tsx scripts/set-webhook.ts"`, `"new-api-key": "tsx scripts/new-api-key.ts"`.

- [ ] **Step 7: Install, run all tests, dry-run smoke**

Run: `pnpm install && pnpm --filter server test && pnpm set-webhook --dry-run`
Expected: tests PASS (including the 2 new payload tests); the dry-run exits 1 with the "Missing env" message (no `.env` yet) — that IS the expected output here. If you have a `.env` with the three vars, the redacted payload prints instead.

- [ ] **Step 8: Commit**

```bash
git add apps/server/supabase apps/server/src scripts package.json pnpm-lock.yaml && git commit -m "feat(server): media_files migration and ops scripts"
```

---

### Task 9: Deploy + live smoke test ⚠️ OWNER-GATED — separate round

**Files:**
- Create: nothing in the repo (operational task; evidence goes in the PR description)

**Interfaces:**
- Consumes: spec §5.4–§5.5. **Prerequisites that do not exist yet** (owner-confirmed 2026-12-06): a BotFather bot with privacy mode disabled, `api_id`/`api_hash` from my.telegram.org, a test group with the bot added. This task pairs the owner with the builder; no live step runs before they exist.

- [ ] **Step 1: Apply the migration** — paste `0001_media_files.sql` into the Supabase SQL editor (or `supabase db push`). Verify: table + 6 indexes exist; RLS enabled with zero policies.
- [ ] **Step 2: Deploy to Vercel** — import repo, Root Directory = `apps/server`, set the eight env vars from spec §5.1 (`TEAM_CHAT_IDS` gets the test group's id), deploy. Verify: `https://<app>.vercel.app/api/files` without auth returns 401.
- [ ] **Step 3: Register the webhook** — set `.env` (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `PUBLIC_BASE_URL`), run `pnpm set-webhook --dry-run`, review, then `pnpm set-webhook`. Verify via `curl https://api.telegram.org/bot$TOKEN/getWebhookInfo`.
- [ ] **Step 4: Live ingest smoke** — in the test group send: a photo, a >50 MB video, a 2-photo album. Verify in Supabase: 4 rows, derived names/sizes correct, album rows share `media_group_id`, `sender_name` populated.
- [ ] **Step 5: API smoke** — `curl -s -H "Authorization: Bearer $DESKTOP_API_KEY" ".../api/files?limit=10&media_type=video"` → 200, correct `pagination.total`; `q=` search and a bad `media_type` behave per Task 6.
- [ ] **Step 6: Commit any follow-ups and record evidence in the PR description.**
