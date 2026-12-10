# Release-desktop CI Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cache Rust builds in the release-desktop workflow, and fix the Windows link failure by leaving exactly one bundled SQLite stack in the binary.

**Architecture:** Task 1 adds `Swatinem/rust-cache@v2` to `.github/workflows/release-desktop.yml` (one step). Task 2 migrates `state.rs`'s `StateDb` from `rusqlite` (bundled `libsqlite3-sys`) to `libsql` (the stack `grammers-session` already forces into the binary), deletes the now-pointless libsql warmup dance in `lib.rs`, and pins the fix with a drift-guard test.

**Tech Stack:** GitHub Actions (Swatinem/rust-cache v2), Rust (libsql 0.10 API), Tauri 2.

**Spec:** `docs/superpowers/specs/2026-12-10-release-desktop-ci-fixes-design.md`

## Global Constraints

- No schema/data changes: `state.sqlite` file and the `downloads`/`unavailable` tables stay byte-identical in shape (spec, Part 2 non-goals).
- `StateDb` public API shape kept: `open`, `db_path`, `mark_downloaded`, `is_downloaded`, `mark_unavailable`, `is_unavailable` (spec decision 1).
- Error type in `StateDb` signatures: `libsql::Error`.
- rusqlite must fully leave the graph: `cargo tree -i libsqlite3-sys` must not match after Task 2.
- Conventional commits, one commit per task.
- libsql 0.10 API facts (verified in vendored source): `Builder::new_local(impl AsRef<Path>) -> Builder<Local>` with `pub async fn build(self) -> Result<Database>` (`src/database/builder.rs:38,196`); `Database::connect(&self) -> Result<Connection>` (`database.rs:570`); `Connection::execute(&self, sql, params) -> Result<u64>`, `Connection::query(&self, sql, params) -> Result<Option<Rows>>`, `Connection::execute_batch(&self, sql)` (`local/connection.rs:331,132,168`); `Rows::next(&self) -> Result<Option<Row>>` (`local/rows.rs:35`, `&self` — no `mut` needed); `Row::get<T>(&self, idx: i32)` (`local/rows.rs:121`); `params!` is `#[macro_export]` → `libsql::params!`; `Error::SqliteFailure(c_int, String)`, `Error::ConnectionFailed(String)` (`errors.rs`).

## Review Focus

Failure modes the spec implies, pinned by the named tests/steps:

1. A second bundled sqlite stack sneaks back in (any dep re-adding `rusqlite`/`libsqlite3-sys`) → pinned by the Task 2 drift-guard test on `Cargo.lock`.
2. The Windows link fix itself can't run locally → pinned by `cargo tree -i libsqlite3-sys` mismatching + the next real workflow run (out of scope here, noted in the final report).
3. Existing `state.sqlite` files must still open after the migration → pinned by the existing `unavailable_roundtrip_and_persistence` test (open → write → reopen).
4. `open()` staying sync under `tauri::async_runtime::block_on` in plain `#[test]` fns → pinned by every db-backed test running (state.rs 4 + downloader's db-backed set).
5. Cache step keyed to the right workspace with failure-save enabled → pinned by Task 1's tag-existence + actionlint steps.

---

### Task 1: Rust cache step in the workflow

**Files:**
- Modify: `.github/workflows/release-desktop.yml` (insert after the `actions/checkout@v7` step)

**Interfaces:**
- Consumes: workflow as landed in `5ca0a31`.
- Produces: cache step feeding the `Build Windows NSIS bundle` step.

- [ ] **Step 1: Insert the cache step directly after checkout**

```yaml
      - uses: Swatinem/rust-cache@v2
        with:
          workspaces: apps/desktop/src-tauri
          cache-on-failure: true
```

- [ ] **Step 2: Verify the pin exists upstream**

Run: `git ls-remote --tags https://github.com/Swatinem/rust-cache refs/tags/v2`
Expected: a `refs/tags/v2` line.

- [ ] **Step 3: Lint**

Run: `actionlint .github/workflows/release-desktop.yml`
Expected: no output.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/release-desktop.yml
git commit -m "ci: cache rust builds in release-desktop workflow"
```

---

### Task 2: StateDb on libsql, drop rusqlite

**Files:**
- Modify: `apps/desktop/src-tauri/Cargo.toml` (remove the `rusqlite` line)
- Modify: `apps/desktop/src-tauri/src/state.rs` (migration + drift-guard test)
- Modify: `apps/desktop/src-tauri/src/lib.rs` (delete warmup block, ~lines 28–35)
- Modify: `apps/desktop/src-tauri/src/session.rs` (delete `session_path`, fix two comments)
- Test: `apps/desktop/src-tauri/src/state.rs` (`#[cfg(test)] mod tests`)

**Interfaces:**
- Consumes: `StateDb` callers in `lib.rs:37` (`StateDb::open(&db_path(&app_data))`), `commands.rs:18` (`Arc<Mutex<StateDb>>`), `downloader.rs:93` (`Arc<Mutex<StateDb>>` + method calls) — all signatures unchanged.
- Produces: `StateDb` backed by `libsql::Connection`; no `libsqlite3-sys` in `Cargo.lock`.

- [ ] **Step 1: Write the failing drift-guard test**

Append to `state.rs`'s `#[cfg(test)] mod tests`:

```rust
    #[test]
    fn no_second_bundled_sqlite_stack_in_the_graph() {
        // Two bundled sqlite3 amalgamations (libsql-ffi from grammers-session
        // + libsqlite3-sys) export identical sqlite3_* symbols and collide on
        // the MSVC linker — spec 2026-12-10 release-desktop-ci-fixes, Part 2.
        let lock =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.lock")).unwrap();
        assert!(!lock.contains("name = \"libsqlite3-sys\""));
    }
```

- [ ] **Step 2: Watch it fail**

Run: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml no_second_bundled`
Expected: FAIL — `assertion failed: !lock.contains("name = \"libsqlite3-sys\"")`.

- [ ] **Step 3: Migrate `state.rs` (exact bodies)**

Replace the `use` and `StateDb` impl — keep `db_path`, all method names/signatures, and every SQL string byte-identical:

```rust
use std::path::{Path, PathBuf};

use libsql::{params, Builder, Connection};

pub struct StateDb {
    conn: Connection,
}
```

`open`: same `create_dir_all` guard, mapped to `libsql::Error::ConnectionFailed(format!("create state db dir: {e}"))` (no ffi constant needed); then

```rust
        let db = tauri::async_runtime::block_on(Builder::new_local(path).build())?;
        let conn = db.connect()?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS downloads (...same...);
             CREATE TABLE IF NOT EXISTS unavailable (...same...);",
        )?;
        Ok(StateDb { conn })
```

`mark_downloaded` / `mark_unavailable`: same SQL, `rusqlite::params!` → `params!`, drop the `Ok(())`-before-return noise → `self.conn.execute(...)?; Ok(())` (execute returns `u64`).

`is_downloaded` / `is_unavailable`: statement/prepare goes away — `query` takes the SQL directly; `query` returns `Result<Option<Rows>>`, so:

```rust
        let rows = self.conn.query(
            "SELECT path FROM downloads WHERE file_unique_id = ?1",
            params![file_unique_id],
        )?;
        let Some(rows) = rows else {
            return Ok(None); // SELECT always yields a result set; treated as no match
        };
        match rows.next()? {
            Some(row) => Ok(Some(row.get(0)?)),
            None => Ok(None),
        }
```

(`is_unavailable` mirrors this → `Ok(rows.next()?.is_some())`; `Rows::next` takes `&self`, so no `mut`.) All signatures become `Result<_, libsql::Error>`.

- [ ] **Step 4: Remove rusqlite from `Cargo.toml`**

Delete the line `rusqlite = { version = "0.32", features = ["bundled"] }`.

- [ ] **Step 5: Delete the warmup dance**

`lib.rs` ~lines 28–35: delete the comment block starting `// libsql share the same sqlite3 C symbols` through the `if let Err(e) = tauri::async_runtime::block_on(crate::session::open_or_create(...)) { ... }` statement. Keep the `let db = ...` line that follows.

`session.rs`: delete `pub fn session_path` (its only caller was the warmup) and its doc comment; in `session_path_for`'s doc comment, drop the now-false trailing clause ", the legacy file remains the libsql warmup db opened at app setup" (keep the sentence's non-adoption rationale).

- [ ] **Step 6: Watch it pass — crate suite**

Run: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml`
Expected: all green, including the drift-guard test and `state.rs`'s 4 + downloader's db-backed tests.

- [ ] **Step 7: Verify the graph has one sqlite stack**

Run: `cargo tree --manifest-path apps/desktop/src-tauri/Cargo.toml -i libsqlite3-sys`
Expected: error — "package ID specification `libsqlite3-sys` did not match any packages".

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src-tauri
git commit -m "fix(desktop): single sqlite stack - StateDb on libsql, drop rusqlite"
```

---

### Post-tasks gate (not a task)

Full-suite gate at execution end: `pnpm test` (root) — must be green; the desktop TS suite is unaffected by this branch but runs as the whole-branch check.
