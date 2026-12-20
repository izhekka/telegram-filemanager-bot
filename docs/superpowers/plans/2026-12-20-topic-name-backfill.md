# Topic-name MTProto backfill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** File-table topic sections show the real current topic name fetched over MTProto, instead of `Topic <id>` for topics the server never learned.

**Architecture:** New Rust command `topic_names` reuses the per-server engine (`ensure_source`) + `resolve_or_learn` peer flow, invokes `messages.getForumTopicsById`, and returns `{thread_id: title}`. The webview stores names in memory keyed `server:chat`, re-fetching on every catalog load; section titles prefer MTProto → server `chats.name` → `Topic <id>`.

**Tech Stack:** Tauri 2, grammers 0.12 (raw TL invoke via `grammers_client::tl`), React 19, Vitest, cargo test.

**Spec:** `docs/superpowers/specs/2026-12-20-topic-name-backfill-design.md`

## Global Constraints

- Working mode ponytail `full` (docs/ponytail.md): smallest change that fully solves; no drive-by fixes.
- Desktop-only: **no server or packages/shared changes**.
- Multi-arg Tauri commands need `#[tauri::command(rename_all = "snake_case")]` (webview invokes with snake_case keys).
- MTProto failures must never surface as UI errors — swallow, keep fallback names.
- No secrets or message content in logs (`eprintln!` at most for connect failures).
- Never block_on inside tokio; async all the way (StateDb rule).

## Review Focus

- Non-forum chat or RPC error from `getForumTopicsById` → headers keep server/placeholder names, no error state (App test rejects the promise).
- `ForumTopic::Deleted` in the response → skipped in the Rust mapping, never an empty title (Rust unit test).
- Fast chat switches while a names fetch is in flight → the result is written under its own `server:chat` key, so a late landing cannot corrupt another chat's names (by construction; no guard needed — noted in Task 2 step 3).
- Thread ids cast `i64 → i32` for the TL `Vector<int>` — topic ids are Telegram message ids (< 2³¹) by construction; comment says so (Task 1 step 3).
- Renamed topics → the re-fetch on every catalog load shows the new title on the next refresh (60 s timer / focus); live check covers it.

---

### Task 1: Rust `topic_names` command

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs:80` (registration, after `get_thumbnail`)
- Test: `apps/desktop/src-tauri/src/commands.rs` (existing `#[cfg(test)]` module)

**Interfaces:**
- Consumes: `ensure_source(&app, &server_id) -> Result<Arc<GrammersSource>, String>` (commands.rs:221), `resolver::resolve_or_learn(view, chat_id, learn)` (resolver.rs:46), the learn closure from `source.rs:70-87`.
- Produces: `topic_names(app, server_id, chat_id, thread_ids) -> Result<HashMap<i64, String>, String>` — Tauri command; `HashMap` maps thread id → current title. Also `topic_titles(&[tl::enums::ForumTopic]) -> HashMap<i64, String>` (module-private, unit-tested).

Verified grammers 0.12 bindings (generated_functions.rs / generated_enums.rs / peer.rs):
- Request: `tl::functions::messages::GetForumTopicsById { peer: tl::enums::InputPeer, topics: Vec<i32> }` (note: `ById`, not `ByID`).
- `Client::invoke(&req) -> Result<R::Return, InvocationError>`; `R::Return` = `tl::enums::messages::ForumTopics`, single variant `Topics(types::messages::ForumTopics)` with `topics: Vec<tl::enums::ForumTopic>`.
- `tl::enums::ForumTopic` = `Deleted(types::ForumTopicDeleted { id: i32 }) | Topic(types::ForumTopic { id, title, .. })`.
- `tl::enums::InputPeer: From<PeerRef>` (grammers-session peer.rs:793) — carries the learned access hash.

- [ ] **Step 1: Write the failing test**

In `commands.rs`'s existing test module, unit-test the mapping helper:

```rust
#[test]
fn topic_titles_maps_topics_and_skips_deleted() {
    let topics = vec![
        tl::enums::ForumTopic::Topic(tl::types::ForumTopic {
            // flags default false; field list per generated_types.rs (compile-
            // correct minor names if the layer drifted).
            my: false, closed: false, pinned: false, short: false,
            hidden: false, title_missing: false,
            id: 7, date: 0,
            peer: tl::enums::Peer::Channel(tl::types::PeerChannel { channel_id: 1 }),
            title: "Design".into(),
            icon_color: 0, icon_emoji_id: None,
            top_message: 0,
            read_inbox_max_id: 0, read_outbox_max_id: 0,
            unread_count: 0, unread_mentions_count: 0,
            unread_reactions_count: 0, unread_poll_votes_count: 0,
            from_id: tl::enums::Peer::Channel(tl::types::PeerChannel { channel_id: 1 }),
            notify_settings: tl::enums::PeerNotifySettings::PeerNotifySettings(
                tl::types::PeerNotifySettings::default(), // adjust to ctor fields if no Default
            ),
            draft: None,
        }),
        tl::enums::ForumTopic::Deleted(tl::types::ForumTopicDeleted { id: 9 }),
    ];
    let m = topic_titles(&topics);
    assert_eq!(m.get(&7).map(String::as_str), Some("Design"));
    assert!(!m.contains_key(&9));
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/desktop/src-tauri && cargo test topic_titles`
Expected: FAIL — `topic_titles` not defined (compile error counts as the red step).

- [ ] **Step 3: Implement the helper + command**

In `commands.rs` (add `use grammers_client::tl;` and `use crate::resolver;` if absent):

```rust
/// Map the getForumTopicsById response to thread id → title, skipping
/// deleted topics (they carry no title).
fn topic_titles(topics: &[tl::enums::ForumTopic]) -> HashMap<i64, String> {
    topics
        .iter()
        .filter_map(|t| match t {
            tl::enums::ForumTopic::Topic(t) => Some((t.id as i64, t.title.clone())),
            tl::enums::ForumTopic::Deleted(_) => None,
        })
        .collect()
}

/// MTProto backfill of forum topic names for the file-table sections
/// (spec 2026-12-20-topic-name-backfill). Topic ids are Telegram message
/// ids, so the i64 → i32 cast for the TL Vector<int> is safe.
#[tauri::command(rename_all = "snake_case")]
pub async fn topic_names(
    app: AppHandle,
    server_id: String,
    chat_id: i64,
    thread_ids: Vec<i64>,
) -> Result<HashMap<i64, String>, String> {
    let source = ensure_source(&app, &server_id).await?;
    let peer = resolver::resolve_or_learn(&*source.view, chat_id, |ambient| {
        let client = source.client.clone();
        async move {
            client.resolve_peer(ambient).await.map(|_| ()).map_err(|e| e.to_string())
        }
    })
    .await?;
    let req = tl::functions::messages::GetForumTopicsById {
        peer: tl::enums::InputPeer::from(peer),
        topics: thread_ids.iter().map(|&t| t as i32).collect(),
    };
    let tl::enums::messages::ForumTopics::Topics(res) =
        source.client.invoke(&req).await.map_err(|e| e.to_string())?
    else {
        unreachable!("messages.ForumTopics has a single constructor")
    };
    Ok(topic_titles(&res.topics))
}
```

Register in `lib.rs:80`: add `crate::commands::topic_names,` after `get_thumbnail`. Silence the irrefutable-pattern lint if `let ... else` warns — use a plain `match` there instead.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/desktop/src-tauri && cargo test`
Expected: PASS (all, incl. the new one; no new warnings).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(desktop): topic_names MTProto command"
```

---

### Task 2: Webview fetch + name precedence

**Files:**
- Modify: `apps/desktop/src/lib/tauri.ts`
- Modify: `apps/desktop/src/catalog.ts`
- Modify: `apps/desktop/src/App.tsx:77-87` (memo), `App.tsx:229-230` (fetch after `setRows`)
- Test: `apps/desktop/src/catalog.test.ts`, `apps/desktop/src/App.test.tsx`

**Interfaces:**
- Consumes: Rust command `topic_names` (Task 1) via `invoke("topic_names", { server_id, chat_id, thread_ids })`.
- Produces:
  - `fetchTopicNames(serverId: string, chatId: number, threadIds: number[]): Promise<Record<string, string>>` (lib/tauri.ts) — thread id (stringified by JSON) → title.
  - `mergeTopicNames(server: Map<number, string>, fetched?: Record<string, string>): Map<number, string>` (catalog.ts) — fetched entries win; numeric-string keys → numbers.

- [ ] **Step 1: Write the failing tests**

`catalog.test.ts` (next to the `groupByTopic` tests):

```typescript
test("mergeTopicNames: fetched wins, missing fetch keeps server names", () => {
  const server = new Map([[7, "Old"], [8, "Server 8"]]);
  const m = mergeTopicNames(server, { "7": "New", "9": "Fetched 9" });
  expect(m.get(7)).toBe("New");
  expect(m.get(8)).toBe("Server 8");
  expect(m.get(9)).toBe("Fetched 9");
  expect(mergeTopicNames(server).get(7)).toBe("Old");
});
```

`App.test.tsx`: add `fetchTopicNames: vi.fn(),` to the `vi.mock("./lib/tauri", …)` factory, then one test following the existing topic-sections test pattern (`inTopic` helper at App.test.tsx:440; group `-100111` with topic row `{ id: 7, parent_id: -100111, name: null }` from `fetchChats`):

- rows for chat `-100111` carry `message_thread_id: 7`; `fetchTopicNames.mockRejectedValueOnce(new Error("CHANNEL_INVALID"))` → the section header still shows `Topic 7` (no crash, no error UI).
- `fetchTopicNames.mockResolvedValue({ "7": "Design" })` → the header shows `Design`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter desktop test -- catalog` and `pnpm --filter desktop test -- App`
Expected: FAIL — `mergeTopicNames` not exported; App tests fail on the missing mock/mock assertions.

- [ ] **Step 3: Implement**

1. `lib/tauri.ts`:
```typescript
/** MTProto backfill of topic titles for the file-table sections. */
export const fetchTopicNames = (
  serverId: string,
  chatId: number,
  threadIds: number[],
): Promise<Record<string, string>> =>
  invoke("topic_names", { server_id: serverId, chat_id: chatId, thread_ids: threadIds });
```
2. `catalog.ts`: `mergeTopicNames` per Interfaces (fetched `?? {}`).
3. `App.tsx`:
   - State: `const [mtprotoNames, setMtprotoNames] = useState<Record<string, Record<string, string>>>({});`
   - `topicNames` memo (App.tsx:78-87): build the server map as today, then
     `return mergeTopicNames(m, selectedServerId === null || selectedChatId === null ? undefined : mtprotoNames[`${selectedServerId}:${selectedChatId}`]);` — deps gain `mtprotoNames`.
   - In `refresh`, right after `setRows(loaded)` (App.tsx:230):
     ```typescript
     const threadIds = [...new Set(loaded.map((r) => r.row.message_thread_id).filter((t): t is number => t !== null))];
     if (threadIds.length > 0) {
       void fetchTopicNames(sid, chatId, threadIds)
         .then((names) => setMtprotoNames((m) => ({ ...m, [`${sid}:${chatId}`]: names })))
         .catch(() => { /* MTProto failed: keep server/placeholder names */ });
     }
     ```
     No superseded guard on the write: the result lands under its own `server:chat` key, valid data for whichever chat it belongs to (Review Focus line 3). `chatId` is non-null here whenever rows carry thread ids.
   - `TopicSections`/`FileTable` unchanged — the memo already feeds their `topicNames` prop.

- [ ] **Step 4: Run the full suites**

Run: `pnpm --filter desktop test` and `cd apps/desktop/src-tauri && cargo test`
Expected: PASS (desktop 110+ and cargo 80+ grow by the new tests; no regressions).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/tauri.ts apps/desktop/src/catalog.ts apps/desktop/src/catalog.test.ts apps/desktop/src/App.tsx apps/desktop/src/App.test.tsx
git commit -m "feat(desktop): backfill topic names in file table"
```

---

## Final verification (owner)

`pnpm --filter desktop tauri dev` → select the forum chat → sections show real titles (server-unknown topics included); rename a topic in Telegram, wait one refresh → new title. Owner live check per spec.
