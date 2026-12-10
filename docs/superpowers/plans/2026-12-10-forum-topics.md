# Forum Topics Catalog Structure — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record which topic each media file came from and keep a group→topic structure table (`chats`), served by a new `GET /api/chats`.

**Architecture:** One additive migration adds `media_files.message_thread_id` and the `chats` table (composite PK `(id, parent_id)`; group rows `parent_id = 0`, topic rows `parent_id` = group chat id). The webhook extractor emits the thread id plus a list of structure writes (group title upserts, topic learn events, topic placeholder inserts with `ignoreDuplicates`); the route writes them under the existing `TEAM_CHAT_IDS` gate. A new Bearer-protected route serves the structure flat; the desktop builds trees later.

**Tech Stack:** Next.js 16 API routes (apps/server), zod 3 schemas (packages/shared), supabase-js Data API, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-forum-topics-design.md`

## Global Constraints

- Wire contract is **additive-only**; zod **3** (`^3.24`) in `packages/shared` — the only zod importer.
- Webhook never fails on DB errors: `console.error` + 200 OK — applies to the new writes too.
- The ingest gate is `parseTeamChatIds(process.env.TEAM_CHAT_IDS)` — **unchanged code and semantics**, keyed by the group chat id, checked for every structure write.
- Migration 0002 is idempotent (`if not exists` / `create or replace`); `create trigger` is not — the runbook gains the drop line.
- **Rollout order is hard: apply migration 0002 in Supabase before the next server deploy.**
- Desktop is **untouched on this branch**: its `CatalogRow` type is hand-rolled and Rust serde ignores unknown fields — do not "fix" desktop code.
- `allowed_updates` already includes `message`; topic service messages arrive as `message` — no webhook-registration change.
- Tests: vitest 5 with `globals: true` (bare `test`), fixtures imported via `@/lib/fixtures`. Run the **root `pnpm test`** after every task.
- Never edit on `main`; conventional commit per task, messages given below.

## Review Focus

1. **Icon-only `forum_topic_edited` (no `name`) must not null a learned topic name** — it emits a placeholder (`ignoreDuplicates: true`), never a full upsert. Pinned in Task 3.
2. **Placeholder writes on every media message must not clobber a learned name** — `ignoreDuplicates: true` in the upsert options. Pinned in Task 4 (opts assertion).
3. **General topic (thread id 1) gets no fabricated name** — behaves like any topic: placeholder row, `name: null`. Pinned in Task 3.
4. **Structure writes from a chat outside the gate are dropped** — gate checked per write via `write.chat_id`; zero DB calls for stray chats. Pinned in Task 4.
5. **Old desktop binaries keep working** — read schemas strip the new field; desktop files untouched. Pinned by root suite green + no desktop diffs on the branch.

---

### Task 1: Shared contract — `message_thread_id` + chats schemas

**Files:**
- Modify: `packages/shared/src/schemas.ts`
- Modify: `packages/shared/src/schemas.test.ts`
- Modify: `apps/server/src/app/api/files/route.test.ts` (row fixture only)

**Interfaces:**
- Produces (later tasks consume exactly these): `MediaFileRowSchema` gains `message_thread_id: z.number().nullable()` (so `MediaFileInsert` requires it too); `ChatRowSchema = { id: number, parent_id: number, name: string | null, created_at: string, updated_at: string }`; `ChatRowInsertSchema = ChatRowSchema.omit({ created_at: true, updated_at: true }).strict()`; `ChatsResponseSchema = { data: ChatRow[] }`; types `ChatRow`, `ChatRowInsert`, `ChatsResponse`.

- [ ] **Step 1: Write the failing tests**

In `schemas.test.ts`: add `message_thread_id: null` to the shared `row` fixture; add a test asserting `MediaFileInsertSchema.safeParse` **fails** when `message_thread_id` is missing (`{ ...insert }` minus the key); add tests that `ChatRowSchema` parses a chat row (`name: null` and named variants), that `ChatRowInsertSchema` is the strict row minus timestamps (full row must fail), and that `ChatsResponseSchema` parses `{ data: [chatRow] }`.

In `apps/server/src/app/api/files/route.test.ts`: add `message_thread_id: null` to the local `row` literal (otherwise `FilesResponseSchema.safeParse` inside the route rejects it and "200 with rows" fails).

- [ ] **Step 2: Run to verify RED**

Run: `pnpm --filter shared test && pnpm --filter server test`
Expected: shared suite FAILS (new chats imports missing; new key absent from row schema); files route test FAILS on the fixture update if run before schemas change… run shared first: FAIL with import error. The files fixture update fails until Step 3 — that's fine, it is part of the same RED.

- [ ] **Step 3: Implement in `schemas.ts`**

Add `message_thread_id: z.number().nullable()` to `MediaFileRowSchema` (after `message_id`); append the three chats schemas + inferred types, mirroring the media schemas' comment style (strict-on-write note).

- [ ] **Step 4: Run to verify GREEN, then full suite**

Run: `pnpm --filter shared test && pnpm --filter server test && pnpm test`
Expected: all PASS (desktop untouched — it doesn't consume these schemas beyond `MEDIA_TYPES`).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/schemas.ts packages/shared/src/schemas.test.ts apps/server/src/app/api/files/route.test.ts
git commit -m "feat(shared): chats schemas + message_thread_id on media rows"
```

---

### Task 2: Migration 0002 — `chats` table + media column

**Files:**
- Create: `apps/server/supabase/migrations/0002_chats_and_topics.sql`

**Interfaces:**
- Produces: DB shape every later task writes against — `media_files.message_thread_id bigint` (null for non-forum), `public.chats (id, parent_id, name, created_at, updated_at, pk (id, parent_id))`, index `chats_parent_idx`, trigger `chats_set_updated_at` reusing `set_updated_at()` from 0001, RLS enabled with zero policies.

- [ ] **Step 1: Write the migration (config-like; verified by review, no unit test)**

Content is pinned by the spec §1 (copy verbatim from it): `alter table … add column if not exists message_thread_id bigint;`, `create table if not exists public.chats (…)`, `alter table … enable row level security;`, `create index if not exists chats_parent_idx on public.chats (parent_id);`, `create trigger chats_set_updated_at before update … execute function set_updated_at();`. Match 0001's comment style (purpose comments per block).

- [ ] **Step 2: Self-review against 0001 conventions**

Check: every `create` is idempotent (`if not exists`); the one non-idempotent statement (`create trigger`) is listed in the runbook task (Task 6) with its `drop trigger if exists` preamble; no policies created; `bigint` (Bot-API ids exceed int4).

- [ ] **Step 3: Commit**

```bash
git add apps/server/supabase/migrations/0002_chats_and_topics.sql
git commit -m "feat(server): migration 0002 - chats structure table"
```

---

### Task 3: Extractor — thread id + `extractChatStructure`

**Files:**
- Modify: `apps/server/src/lib/telegram.ts`
- Modify: `apps/server/src/lib/fixtures.ts`
- Modify: `apps/server/src/lib/telegram.test.ts`

**Interfaces:**
- Consumes: `MediaFileInsert`, `ChatRowInsert` from Task 1.
- Produces (Task 4 consumes): `extractMediaFile` now returns `message_thread_id: msg.message_thread_id ?? null`; new type + function in `telegram.ts`:

```ts
export type ChatStructureWrite = {
  chat_id: number;   // the group's Bot-API chat id — what the gate checks
  row: ChatRowInsert; // { id, parent_id, name } — id = chat id | thread id
  ignoreDuplicates: boolean; // true = placeholder, false = full upsert
};
export function extractChatStructure(update: unknown): ChatStructureWrite[];
```

Write rules (pure, no gating here): message union `message ?? edited_message ?? channel_post ?? edited_channel_post`, else `[]`. If `msg.chat.title` → group write `{ chat_id: chat.id, row: { id: chat.id, parent_id: 0, name: chat.title }, ignoreDuplicates: false }`. If `msg.message_thread_id != null` → exactly one topic write: learn name = `forum_topic_created?.name` else `forum_topic_edited?.name` (present only when renamed); emit full upsert (`ignoreDuplicates: false`, `name: learn`) when a learn name exists, else placeholder (`ignoreDuplicates: true`, `name: null`). Group write comes first. `TgChat` gains `title?: string`; `TgMessage` gains `message_thread_id?: number`, `forum_topic_created?: { name: string }`, `forum_topic_edited?: { name?: string; icon_custom_emoji_id?: string }`.

- [ ] **Step 1: Add fixtures to `fixtures.ts`**

`export const FORUM_CHAT = { id: -1009876543210, type: "supergroup", title: "Design Team" };` and updates (mirroring existing fixture shape, real Bot-API fields): `topicMediaUpdate` (video in `message_thread_id: 42`), `topicCreatedUpdate` (`message_thread_id: 7`, `forum_topic_created: { name: "Releases" }`), `topicRenamedUpdate` (`forum_topic_edited: { name: "Releases 2026" }`), `topicIconEditUpdate` (`forum_topic_edited: { icon_custom_emoji_id: "icon1" }` — no `name`), `generalTopicMediaUpdate` (media in `message_thread_id: 1`), `titledGroupMediaUpdate` (videoUpdate clone with `chat: { id: -1001234567890, type: "supergroup", title: "Main Team" }` — no thread id).

- [ ] **Step 2: Write the failing tests in `telegram.test.ts`**

Update the first test's `toEqual` object to include `message_thread_id: null`. New tests: `extractMediaFile` returns `message_thread_id: 42` for `topicMediaUpdate`; `extractChatStructure(topicMediaUpdate)` equals `[{ chat_id: FORUM_CHAT.id, row: { id: FORUM_CHAT.id, parent_id: 0, name: "Design Team" }, ignoreDuplicates: false }, { chat_id: FORUM_CHAT.id, row: { id: 42, parent_id: FORUM_CHAT.id, name: null }, ignoreDuplicates: true }]`; `topicCreatedUpdate` → group write + `{ id: 7, name: "Releases", ignoreDuplicates: false }` (no placeholder); `topicRenamedUpdate` → `{ id: 7, name: "Releases 2026", ignoreDuplicates: false }`; `topicIconEditUpdate` → placeholder `{ id: 7, name: null, ignoreDuplicates: true }`; `generalTopicMediaUpdate` → topic write `{ id: 1, name: null, ignoreDuplicates: true }` (no special case); `titledGroupMediaUpdate` → group write only; existing non-forum fixtures (`videoUpdate` — untitled chat) → `[]`; `memberUpdate` → `[]`.

- [ ] **Step 3: Run to verify RED**

Run: `pnpm --filter server test -- src/lib/telegram.test.ts`
Expected: FAIL — `extractChatStructure` is not exported; `message_thread_id` assertions fail.

- [ ] **Step 4: Implement in `telegram.ts`**

Per the Interfaces block: extend the `TgChat`/`TgMessage` types, add `message_thread_id ?? null` to `extractMediaFile`'s return, add `ChatStructureWrite` + `extractChatStructure` with the write rules above.

- [ ] **Step 5: Run to verify GREEN, then full suite**

Run: `pnpm --filter server test && pnpm test`
Expected: all PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/lib/telegram.ts apps/server/src/lib/fixtures.ts apps/server/src/lib/telegram.test.ts
git commit -m "feat(server): extract forum topic structure from updates"
```

---

### Task 4: Webhook records chat structure

**Files:**
- Modify: `apps/server/src/app/api/webhook/route.ts`
- Modify: `apps/server/src/app/api/webhook/route.test.ts`

**Interfaces:**
- Consumes: `extractChatStructure`, `ChatStructureWrite` (Task 3); `parseTeamChatIds` (existing, unchanged).
- Produces: none consumed later.

Route logic: hoist `const allowed = parseTeamChatIds(process.env.TEAM_CHAT_IDS);` once; media branch unchanged (`row !== null && allowed.has(row.chat_id)`); then `for (const w of extractChatStructure(update))` — skip when `!allowed.has(w.chat_id)`, else `getSupabaseAdmin().from("chats").upsert(w.row, { onConflict: "id,parent_id", ignoreDuplicates: w.ignoreDuplicates })`; on `error`, `console.error("webhook: chats upsert failed:", error.message)` and continue. Response is unchanged (`{ ok: true }`).

- [ ] **Step 1: Write the failing tests**

Extend the hoisted mock (`from` already returns `{ upsert }`; assert table names via `mocks.from.mock.calls`). New tests: (a) `post(topicMediaUpdate)` → 200; `from` called with `"media_files"` then `"chats"` then `"chats"`; media row has `message_thread_id: 42` and `chat_id: FORUM_CHAT.id` — stub `TEAM_CHAT_IDS` to both ids for this test (see note); chats calls: `upsert({ id: FORUM_CHAT.id, parent_id: 0, name: "Design Team" }, { onConflict: "id,parent_id" })` and `upsert({ id: 42, parent_id: FORUM_CHAT.id, name: null }, { onConflict: "id,parent_id", ignoreDuplicates: true })`; (b) stray forum chat (clone `topicMediaUpdate`, set `chat.id = -999` only) → zero upserts of any kind; (c) `post(topicCreatedUpdate)` → no media_files call, chats called twice, topic call opts without `ignoreDuplicates`; (d) chats upsert error → still 200 `{ ok: true }`. Note: default `beforeEach` stubs only `-1001234567890`; the forum tests stub `TEAM_CHAT_IDS` with `"-1009876543210"` (or both) inside the test before posting.

- [ ] **Step 2: Run to verify RED**

Run: `pnpm --filter server test -- src/app/api/webhook/route.test.ts`
Expected: FAIL — route never calls `from("chats")`.

- [ ] **Step 3: Implement in `route.ts`**

Per Interfaces: hoist the gate set, add the structure loop after the media branch.

- [ ] **Step 4: Run to verify GREEN, then full suite**

Run: `pnpm --filter server test && pnpm test`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/app/api/webhook/route.ts apps/server/src/app/api/webhook/route.test.ts
git commit -m "feat(server): webhook records chat structure"
```

---

### Task 5: `GET /api/chats` route

**Files:**
- Create: `apps/server/src/app/api/chats/route.ts`
- Create: `apps/server/src/app/api/chats/route.test.ts`

**Interfaces:**
- Consumes: `verifyBearerToken` (existing), `ChatsResponseSchema` (Task 1), `getSupabaseAdmin` (existing).
- Produces: none consumed later.

Route: `export const dynamic = "force-dynamic";` + `GET(req)` mirroring the files route's envelope exactly — 401 `{ error: { code: "unauthorized", … } }` without a valid bearer; query `getSupabaseAdmin().from("chats").select("*").order("parent_id", { ascending: true }).order("id", { ascending: true })`; on `error` → log + 500 `{ error: { code: "internal", message: "Catalog unavailable" } }`; `ChatsResponseSchema.safeParse({ data: data ?? [] })` → 500 on parse failure; else `Response.json(parsed.data)`. No pagination, no query params.

- [ ] **Step 1: Write the failing tests**

Copy the files route test's hoisted chainable-mock pattern (mock `@/lib/supabase`; chain needs `select`, `order`, `then`). Tests: 401 without bearer and zero `select` calls; 200 with rows — body `{ data: [chatRow, topicRow] }`, exact `total`-less shape (`data` array only), rows keep `name: null` where null; `.order` called with `("parent_id", { ascending: true })` then `("id", { ascending: true })`; error from supabase → 500 `code: "internal"`.

- [ ] **Step 2: Run to verify RED**

Run: `pnpm --filter server test -- src/app/api/chats/route.test.ts`
Expected: FAIL — module not found (route doesn't exist).

- [ ] **Step 3: Implement `route.ts`**

Per Interfaces above.

- [ ] **Step 4: Run to verify GREEN, full suite, and typecheck**

Run: `pnpm --filter server test && pnpm test && pnpm --filter server build`
Expected: all PASS; build succeeds.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/app/api/chats/route.ts apps/server/src/app/api/chats/route.test.ts
git commit -m "feat(server): GET /api/chats serves chat structure"
```

---

### Task 6: Docs — data, architecture, runbook

**Files:**
- Modify: `apps/server/docs/data.md`
- Modify: `apps/server/docs/architecture.md`
- Modify: `docs/runbook.md`

**Interfaces:**
- Consumes: everything shipped in Tasks 1–5.

Updates (follow each file's existing structure and link style):
- `data.md`: add a `message_thread_id` row to the `media_files` column table (null for non-forum; topic's per-group header message id); add a "Table `public.chats`" section (columns `id`/`parent_id`/`name`/timestamps, composite PK rationale — thread ids are per-group, group rows are `parent_id = 0`, `name` null until learned, never deleted, `chats_parent_idx`, RLS deny-by-default); extend Migration notes with 0002 and the now **two-line** SQL-editor preamble (`drop trigger if exists media_files_set_updated_at …` + `drop trigger if exists chats_set_updated_at on public.chats;`); extend the verify-after line (chats table + `chats_parent_idx`).
- `architecture.md`: webhook section — the route now also maintains the `chats` structure (group titles latest-wins, topic learn events, placeholder inserts that never clobber names); API section — `GET /api/chats` (Bearer, flat `parent_id`-ordered list; desktop builds the tree).
- `runbook.md`: extend the migration apply procedure with 0002 and state the hard order as a step: **apply the migration in Supabase *before* deploying the new server** (new code on an unmigrated DB silently drops ingest and 500s `/api/files`; old code on the migrated DB is fine).

- [ ] **Step 1: Update the three docs**

Per above.

- [ ] **Step 2: Verify**

Run: `pnpm test && pnpm build`
Expected: all workspaces PASS and build (docs-only change, but the gate is the same).

- [ ] **Step 3: Commit**

```bash
git add apps/server/docs/data.md apps/server/docs/architecture.md docs/runbook.md
git commit -m "docs(server): chats table, /api/chats, runbook apply-0002 order"
```
