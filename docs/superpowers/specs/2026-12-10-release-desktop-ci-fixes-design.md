# Release-desktop CI fixes — design (rust cache + Windows link fix)

Date: 2026-12-10 · Status: awaiting owner approval
Branch: `feature/release-desktop-ci-fixes` (was `feature/release-desktop-rust-cache`)
Parent spec: `2026-12-10-release-desktop-workflow-design.md`

## Part 1 — Rust build cache

### Intent and why

The release-desktop workflow compiles ~400 Rust crates (grammers stack) from
zero on every run (~15 min). Owner asked for caching; it was a non-goal of
the parent spec, now revisited.

### Goal / non-goals

Goal: cache the cargo registry and the build target dir across runs, keyed
correctly, with one step.

Non-goals: pnpm-side caching (already covered by `setup-node`'s
`cache: pnpm`); sccache or cross-workflow sharing; caching for future
workflows; speeding the first run after landing (a cold run still populates
the cache once).

### Approaches considered

**A. `Swatinem/rust-cache@v2` (picked by owner).** One step, purpose-built:
keys on `Cargo.lock` + rustc version + workspace manifests, auto-invalidates
on toolchain updates, prunes workspace crates from the cache to stay lean,
handles the 10 GB repo cache limit. Tauri's own docs recommend it. Typical
effect: ~15 min → ~3–6 min on repeat runs. Trade-off accepted by the owner:
this revises the parent spec's "first-party actions only" decision — one
third-party pin.

**B. `actions/cache@v4` with manual paths (rejected).** First-party, but
hand-managed keys/paths: no rustc-version awareness, no pruning — more YAML
for worse invalidation.

**C. No cache (rejected).** Owner explicitly wants the compile time cut.

### Decisions made (owner + agent)

Owner: approach A. Plus answers to the builder check:

- **`cache-on-failure: true`** (agent call, correct me while reading): the
  workflow's own designed failure mode is "fail loudly on tag collision,
  then re-run" (parent decision 6) — which fails after the full build.
  With rust-cache's default (save only on success), every collision retry
  rebuilds from zero, so the cache would do nothing in exactly the flow
  this workflow is built around. The flag makes failed runs still warm the
  cache for the retry.
- **Validation: land unverified** (builder-check Q1, option a): a real run
  cannot be dispatched from a feature branch (main-only guard), and dummy
  runs on `main` would publish throwaway releases/tags. Part 2 unblocks the
  build, so the first real release populates the cache (cold, slow), and
  the second real release demonstrates the hit. "Done" means "step exists
  and is keyed correctly", not "cache hit observed" — the hit is observed
  on the second release at the latest.

Agent calls: step after checkout; `workspaces: apps/desktop/src-tauri`;
no other inputs besides `cache-on-failure`.

## Part 2 — Windows link failure: one SQLite stack

### Intent and why

The first real workflow run failed at link time (`LNK1169`/`LNK2005`):
two bundled SQLite stacks end up in the binary.

- `libsql 0.10 → libsql-ffi` — forced transitively by `grammers-session
  0.12` (via `grammers-client`); we cannot remove it or un-bundle it.
- `rusqlite 0.32 → libsqlite3-sys` (feature `bundled`) — our own choice,
  used only by `state.rs` (`StateDb`: downloads + unavailable tables).

Both compile their own `sqlite3.c` amalgamation exporting identical
`sqlite3_*` symbols. The MSVC linker pulls both objects and dies on
duplicates; macOS's need-based archive extraction never pulls the second,
which is why local builds never reproduced it. The codebase already carried
the runtime face of the same conflict: `lib.rs` warms libsql up first with
the comment that opening a rusqlite db first makes libsql panic with
"incorrect threading configuration". The warmup dance dies with this fix.

### Goal / non-goals

Goal: exactly one SQLite stack in the binary — `StateDb` runs on the
`libsql` grammers already ships; `rusqlite` leaves the dependency graph.

Non-goals: no schema/data changes (`state.sqlite` stays the same file and
tables — libsql opens plain local SQLite files); no grammers version
changes; no behavior changes to download/unavailable logic.

### Approaches considered

**A. Drop `rusqlite`; `StateDb` uses `libsql` (picked).** One stack total;
also removes the warmup dance in `lib.rs`. Cost: a mechanical API migration
in `state.rs` only — `Connection::open` → `Builder::new_local(..).build()`
(the only async step, wrapped in `tauri::async_runtime::block_on` so
`open()` stays sync for its callers), `rusqlite::params!` → `libsql::params!`,
`rusqlite::Error` → `libsql::Error` in signatures.

**B. Version-align the amalgamations so MSVC never needs the second
object (rejected).** If libsql's bundled SQLite were a symbol superset,
`libsqlite3-sys`'s object would never be extracted. True today, fragile
forever: any upstream bump can reintroduce the collision silently. Voodoo.

**C. `/FORCE:MULTIPLE` linker arg (rejected).** Hides real duplicates;
which sqlite answers a call becomes undefined. Both stacks still shipped.

**D. `rusqlite` unbundled + system SQLite (rejected).** No system SQLite
dev library on the windows-latest runner; and two stacks would still exist
in dev builds.

### Decisions made (owner + agent)

Owner: include the fix in this branch's change (approach A is the only
sound one; B–D above lose for the stated reasons).

Agent calls (correct me while reading):

1. `StateDb`'s public API shape is kept — `open`, `db_path`,
   `mark_downloaded`, `is_downloaded`, `mark_unavailable`, `is_unavailable`
   — so `lib.rs`, `commands.rs`, `downloader.rs` and their tests keep their
   signatures (`Arc<Mutex<StateDb>>` sharing unchanged).
2. The libsql warmup block in `lib.rs` (and `session::open_or_create` if it
   becomes unused) is deleted — its only reason was the rusqlite conflict.
3. DDL setup stays the same two `CREATE TABLE IF NOT EXISTS` statements
   (batched if libsql 0.10 has `execute_batch`, else two `execute` calls).
4. `state.sqlite` keeps working across the migration: libsql opens the
   same local file format; no migration step needed.

## Left to the builder

- libsql 0.10 API equivalents verified against the vendored crate source
  (`params!`, `Rows::next`, `Row::get`, the `Error`/`ffi` surface for the
  `create_dir_all` → `SQLITE_CANTOPEN` mapping, `execute_batch`).
- Rust suite green (cargo tests incl. `state.rs`'s 4 + downloader's db-backed
  tests); `pnpm test` unaffected but run as the full-suite gate.
- The link fix itself is only provable on Windows — the next real workflow
  run is its proof (it also populates the Part 1 cache). Local verification
  is: graph shows a single sqlite stack (`cargo tree`) + suite green.
