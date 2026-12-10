# Release Desktop Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-click manual release of the Windows desktop app: tag `desktop-v<version>` from `tauri.conf.json`, NSIS `.exe` attached to a published GitHub Release.

**Architecture:** Single GitHub Actions workflow, `workflow_dispatch` only, job guarded to `main`. First-party actions (checkout, pnpm setup, node setup) + preinstalled runner tools (`gh`, `node`, Git Bash). No secrets, no third-party action pins.

**Tech Stack:** GitHub Actions, windows-latest runner, pnpm 9, Node 22, Tauri 2 CLI (`--bundles nsis`), GitHub CLI (`gh`).

**Spec:** `docs/superpowers/specs/2026-12-10-release-desktop-workflow-design.md`

## Global Constraints

- Trigger: `workflow_dispatch` only; job refuses any ref except `main` (`if: github.ref_name == 'main'`).
- Tag: `desktop-v<version>`, version read from `apps/desktop/src-tauri/tauri.conf.json`.
- Artifacts: NSIS only (`--bundles nsis`); no `tauri.conf.json` edits.
- Release: published immediately (no draft), notes via `--generate-notes`, tag at `--target $GITHUB_SHA`.
- First-party actions only; `permissions: contents: write`; no secrets in the workflow.
- `packageManager: pnpm@9` (root `package.json`); Node 22; no test step in the workflow (spec decision 10).
- Conventional commit, one commit per task.

## Review Focus

Failure modes the spec implies and how each is pinned (all are "fail loudly" by design, verified by reading the file, since there is no local runner):

1. Trigger from a non-`main` branch → job skips, no release. Pinned by the `if:` guard line in Task 1's file content.
2. Tag collision (re-run or double trigger) → `gh release create` fails after the build; no silent overwrite. Inherent to `gh`, noted in file comment.
3. Version field missing/broken in `tauri.conf.json` → the `node -p` step exits non-zero before any release. Pinned locally in Task 1 Step 3.
4. Asset glob matches nothing → `gh` errors instead of publishing an empty release. Inherent to `gh`.
5. `packageManager` drift → `pnpm/action-setup` reads the field from `package.json`, no version duplicated in the workflow.

---

### Task 1: Create the release-desktop workflow

**Files:**
- Create: `.github/workflows/release-desktop.yml`

**Interfaces:**
- Consumes: `packageManager` field in root `package.json` (`pnpm@9`); `version` in `apps/desktop/src-tauri/tauri.conf.json`.
- Produces: workflow `release-desktop`, visible in the Actions tab after landing on `main`.

- [ ] **Step 1: Create `.github/workflows/release-desktop.yml` with exactly this content**

```yaml
# Desktop release: bump version in apps/desktop/src-tauri/tauri.conf.json on
# main, then run this workflow from the main branch. Tag collisions fail loudly.
name: release-desktop

on:
  workflow_dispatch:

permissions:
  contents: write

defaults:
  run:
    shell: bash

jobs:
  release:
    # releases only ever go out from main
    if: github.ref_name == 'main'
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4

      - uses: pnpm/action-setup@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Build Windows NSIS bundle
        run: pnpm --filter desktop tauri build --bundles nsis

      - name: Read app version
        id: version
        run: echo "version=$(node -p "require('./apps/desktop/src-tauri/tauri.conf.json').version")" >> "$GITHUB_OUTPUT"

      - name: Create release
        env:
          GH_TOKEN: ${{ github.token }}
        run: gh release create "desktop-v${{ steps.version.outputs.version }}" --target "$GITHUB_SHA" --generate-notes "apps/desktop/src-tauri/target/release/bundle/nsis/*.exe"
```

- [ ] **Step 2: Verify the YAML and action pins with actionlint**

Run: `command -v actionlint >/dev/null || brew install actionlint; actionlint .github/workflows/release-desktop.yml`
Expected: no output (clean). Fallback if brew is unavailable: `pnpm dlx js-yaml .github/workflows/release-desktop.yml` prints parsed JSON — proves valid YAML only.

- [ ] **Step 3: Verify the version-read line locally**

Run: `node -p "require('./apps/desktop/src-tauri/tauri.conf.json').version"`
Expected: `0.1.0`

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/release-desktop.yml
git commit -m "ci: add release-desktop workflow (manual, windows nsis)"
```

---

## Post-landing note (not a task)

The workflow only becomes triggerable after this branch squash-merges to
`main` (workflow_dispatch UI lists workflows from the default branch). First
real proof is the first manual run; a green run needs `main` to hold a
consistent `tauri.conf.json` version. Usage: bump version on `main` →
Actions → `release-desktop` → Run workflow.
