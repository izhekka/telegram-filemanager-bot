import { youtubeId } from "./youtube";

// Same table as src-tauri/src/links.rs — the UI decides which link rows get
// a Download button without invoking Rust, so both parsers must agree.
const CASES: [string, string | null][] = [
  ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ["https://youtube.com/watch?v=dQw4w9WgXcQ&t=30s", "dQw4w9WgXcQ"],
  ["https://m.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ["https://music.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ["https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ["https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ["https://example.com/watch?v=x", null],
  ["https://youtu.be.fake/watch?v=zz", null],
  ["not a url", null],
  ["https://youtube.com/", null],
  ["https://youtu.be/", null],
  ["", null],
];

test("youtubeId matches the Rust parser's table", () => {
  for (const [url, expected] of CASES) {
    expect(youtubeId(url)).toBe(expected);
  }
});
