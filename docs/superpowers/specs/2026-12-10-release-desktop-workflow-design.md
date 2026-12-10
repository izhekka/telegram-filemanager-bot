# Release desktop workflow — design

Date: 2026-12-10 · Status: awaiting owner approval
Branch: `feature/release-desktop-workflow`

## Intent and why

One-click, manual-only release of the Windows desktop app. The owner bumps
the version on `main`, clicks "Run workflow", and gets a `desktop-v<version>`
tag plus a GitHub Release holding the Windows NSIS installer.

## Goals

- `workflow_dispatch` trigger only — no automatic runs.
- Runs against `main`; a manual run pointed at any other branch refuses.
- Release tag derived from `apps/desktop/src-tauri/tauri.conf.json` version.
- Windows build on a GitHub runner; NSIS `.exe` setup installer attached to
  a **published** GitHub Release.

## Non-goals

- macOS/Linux artifacts, code signing, auto-updater artifacts.
- Server or shared releases; this is desktop only.
- Version-bump automation (owner bumps `tauri.conf.json` on `main` first).
- CI test gate (see decision 10).
- Rust build caching (manual cadence; a ~15 min build is acceptable).
- `package.json` version sync (drift between the two version fields is
  pre-existing and untouched).

## Anti-goals

- A release ever landing from a feature branch or an accidental double run
  going out silently (tag collision must fail loudly).

## Constraints

- pnpm workspace, `packageManager: pnpm@9`; Node ≥ 22 (repo requirement).
- Tauri 2; `tauri.conf.json` has `bundle.targets: "all"` — the workflow
  overrides via CLI (`--bundles nsis`), no config edit.
- First workflow in the repo — no house CI conventions to follow.
- Release creation needs `permissions: contents: write` for `GITHUB_TOKEN`.

## Approaches considered

**A. Plain workflow, first-party steps only (picked).** `actions/checkout`,
`pnpm/action-setup`, `actions/setup-node`, `pnpm install --frozen-lockfile`,
`pnpm --filter desktop tauri build --bundles nsis`, read the version with a
one-line `node -p`, then `gh release create desktop-v$VERSION --target
$GITHUB_SHA --generate-notes <exe-glob>`. Every step is a first-party
action or a preinstalled runner tool (gh, node); nothing third-party to
audit or keep updated.

**B. `tauri-apps/tauri-action` (rejected).** Fewer lines and a native
`__VERSION__` tag placeholder, but adds a pinned third-party action to
audit and track updates, for a job small enough that the plain version
stays fully readable. Revisit if this grows (signing, updater, multi-platform).

**C. Auto-release on tag push or version-bump commit (rejected).** Owner
wants manual trigger only — a mis-pushed tag must not release.

## Decisions made

Owner:

1. Version/tag source: read `tauri.conf.json`; tag `desktop-v<version>`
   (owner bumps the version on `main` before triggering).
2. Artifacts: NSIS `.exe` only (`--bundles nsis`).
3. Release mode: publish directly, no draft stage.

Agent (flagged calls, correct me while reading):

4. Main-only guard: `if: github.ref_name == 'main'` on the job — a run
   pointed at another branch refuses instead of releasing WIP.
5. Tag points at the checked-out `main` HEAD via `--target $GITHUB_SHA`.
6. No tag-exists pre-check: `gh release create` fails loudly on collision.
   No concurrency group — a second concurrent run just fails at release
   creation after a wasted build.
7. Version read via `node -p "require(...).version"` — works on any runner
   OS, no jq dependency.
8. Release notes: `--generate-notes` (GitHub's auto notes for the tag).
9. Rust toolchain: the runner's preinstalled stable — no toolchain action.
   `shortcut: if a future Tauri/grammers needs newer Rust than the image
   ships, add a toolchain setup step then.`
10. No test step in the workflow (question came up in the builder check).
    The release builds and publishes whatever `main` holds; run `pnpm test`
    locally before triggering. Adding a test gate later is a one-line step
    insert, so starting without it costs nothing.

Builder check verified (facts the design leans on): repo is private; no
tags exist yet; `Cargo.lock` is committed; the desktop frontend needs no
build-time env vars (server URL / API key are runtime settings), so no
secrets go into the workflow; `@tgarchive/shared` is consumed as TS source,
so nothing needs pre-building before `tauri build`.

## Left to the builder

- Pin current major versions of the three actions.
- Exact NSIS output glob (`apps/desktop/src-tauri/target/release/bundle/nsis/*.exe`)
  and release title/notes wording.
- Verify the workflow YAML parses (no local runner available; first real
  proof is the first manual run after landing).
