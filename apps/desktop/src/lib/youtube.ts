/**
 * YouTube video-id extraction, mirroring src-tauri/src/links.rs. The UI
 * branches on this (Download button visibility) without invoking Rust.
 */

const YT_HOSTS = new Set(["youtube.com", "youtu.be", "music.youtube.com"]);

export function youtubeId(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  let host = parsed.host.toLowerCase();
  if (host.startsWith("www.")) host = host.slice(4);
  if (host.startsWith("m.")) host = host.slice(2);
  if (!YT_HOSTS.has(host)) return null;

  let id: string;
  if (host === "youtu.be") {
    id = parsed.pathname.split("/").find((s) => s !== "") ?? "";
  } else if (parsed.pathname.startsWith("/shorts/")) {
    id = parsed.pathname.slice("/shorts/".length).split("/").find((s) => s !== "") ?? "";
  } else {
    id = parsed.searchParams.get("v") ?? "";
  }
  return id !== "" && /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}
