# Window State Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The main window's size, position, and maximized state survive restarts.

**Architecture:** Official `tauri-plugin-window-state`, Rust-side only — the plugin saves window state to a per-app file on exit and restores it before the window shows (no resize flash). No JS, no capability changes; `tauri.conf.json` keeps 800×600 as the first-launch default.

**Tech Stack:** Tauri 2 + tauri-plugin-window-state 2.

**Spec:** `docs/superpowers/specs/2026-12-10-window-state-design.md`

## Global Constraints

- Config-like change: no unit-testable logic; verification = stated checks (suites green + owner live check: resize → quit → relaunch → restored).
- Token/ styling rules not touched; no changes to `packages/shared` or `apps/server`.

## Review Focus

- Plugin must not break first launch on a machine with no saved state (plugin handles; owner verifies live).
- Suite regression: cargo + desktop suites must stay green (the only automatable check).

---

### Task 1: Register tauri-plugin-window-state

**Files:**
- Modify: `apps/desktop/src-tauri/Cargo.toml` (dependencies: `tauri-plugin-window-state = "2"`)
- Modify: `apps/desktop/src-tauri/src/lib.rs` (Builder plugins list, after `tauri_plugin_opener::init()`)
- Modify: `apps/desktop/src-tauri/Cargo.lock` (via build)

**Interfaces:**
- Produces: plugin registration only; no other module may reference it.

- [ ] **Step 1:** Add the dep and register `.plugin(tauri_plugin_window_state::Builder::default().build())` in `lib.rs`.
- [ ] **Step 2:** Run `cargo test` in `apps/desktop/src-tauri` — all green (compiles; no logic).
- [ ] **Step 3:** Run `pnpm test` — all green (untouched, sanity).
- [ ] **Step 4:** Commit `feat(desktop): persist main window size/position via window-state plugin`
- [ ] **Step 5:** Owner live check (resize → quit → relaunch → restored) before finish gate.
