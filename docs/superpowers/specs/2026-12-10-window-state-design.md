# Window state persistence — short design

- **Date:** 2026-12-10
- **Status:** awaiting owner approval
- **Branch:** `feature/window-state`

## Intent

The main window opens at a fixed 800×600 every launch. Remember its size
across launches.

## Decision (owner-picked)

Official **`tauri-plugin-window-state`**: persists size, position, and
maximized state to a per-app file; restores before the window shows (no
resize flash). ~3 lines of integration, one new crate.

Rejected: hand-rolled localStorage (visible post-launch resize, more code);
custom settings.json save (same, plus custom restore logic).

## Design

- Add `tauri-plugin-window-state = "2"` to `apps/desktop/src-tauri/Cargo.toml`.
- Register in `lib.rs` setup: `.plugin(tauri_plugin_window_state::Builder::default().build())`.
- `tauri.conf.json` keeps 800×600 as the first-launch default; from the
  second launch the plugin restores the last size/position.
- No JS, no capability changes (Rust-side plugin only).

## Goals / Non-goals

- Goals: size, position, and maximized state survive restarts.
- Non-goals: settings UI, reset-to-default control, monitor-change edge
  cases beyond the plugin's own handling.

## Verification

Config-like change: no unit-testable logic. Check = full suites stay green
+ owner live check (resize → quit → relaunch → restored).
