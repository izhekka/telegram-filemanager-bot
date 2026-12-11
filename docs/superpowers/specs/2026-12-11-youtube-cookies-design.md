# YouTube downloads: browser cookies, real errors, link size — short design

- **Date:** 2026-12-11
- **Status:** awaiting owner approval
- **Branch:** `fix/youtube-cookies-and-link-size`

## Intent

YouTube downloads fail: YouTube answers yt-dlp with "Sign in to confirm
you're not a bot". The app hides stderr, so the UI only says "yt-dlp exited
with a failure". Also, link rows show "0 B" as size.

## Decision (revised, owner-picked)

The browser picker was dropped: Chrome cookies trigger a macOS keychain
prompt and need a JS runtime (yt-dlp then fails with "Requested format is
not available"). Cookie-free instead: yt-dlp default clients.

YouTube offers no pre-merged file on those clients, and without ffmpeg
yt-dlp saved separate video/audio files (the app showed the audio `.webm`).
So the app also fetches a **managed ffmpeg** on first use, like yt-dlp:
pinned eugeneware/ffmpeg-static b6.1.1 binary, SHA256-verified, in
`<app_data>/bin`. yt-dlp gets `--ffmpeg-location`, `-S vcodec:h264,res,acodec:m4a`
and `--merge-output-format mp4` (one playable mp4). `android_vr` was dropped:
its pre-merged format 403s.

## Design

- `ytdlp::ensure_ffmpeg` + `download_args` (ffmpeg path, sort, mp4 merge).
- Stop discarding stderr: keep the last `ERROR:` line and show it as the
  failure message instead of "yt-dlp exited with a failure".
- Link rows (no `file_size`): show `-` instead of `0 B`.

## Non-goals

JS runtime bundling, PO tokens, cookies (browser or file), Linux.

## Verification

Rust unit tests (args, error-line extraction, outcome); vitest for the
link size cell. Owner live check: a YouTube link downloads.
