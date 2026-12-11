import { describe, expect, test, vi, beforeEach } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

import { getThumbnail, type ThumbTarget } from "./tauri";

const target = (uid: string): ThumbTarget => ({
  chat_id: 1,
  message_id: 2,
  file_unique_id: uid,
});

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue("data:image/jpeg;base64,xxx");
});

describe("getThumbnail in-flight dedupe", () => {
  test("concurrent same-key calls share one invoke", async () => {
    // Deferred promise: both calls land while the first is pending.
    let release!: (v: string) => void;
    invoke.mockImplementation(
      () => new Promise<string | null>((res) => (release = res)),
    );
    const a = getThumbnail("srv", target("u1"));
    const b = getThumbnail("srv", target("u1"));
    release("data:image/jpeg;base64,xxx");
    await Promise.all([a, b]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });

  test("different keys invoke separately", async () => {
    await Promise.all([
      getThumbnail("srv", target("u1")),
      getThumbnail("srv", target("u2")),
    ]);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  test("after settle, a new call invokes again (dedupe entry cleared)", async () => {
    await getThumbnail("srv", target("u1"));
    await getThumbnail("srv", target("u1"));
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  test("pass-through args reach the command snake_case", async () => {
    await getThumbnail("srv-9", target("u3"));
    expect(invoke).toHaveBeenCalledWith("get_thumbnail", {
      server_id: "srv-9",
      chat_id: 1,
      message_id: 2,
      file_unique_id: "u3",
      url: null,
    });
  });
});
