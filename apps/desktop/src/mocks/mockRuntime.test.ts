import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { MEDIA_TYPES } from "@tgarchive/shared";
import type { CatalogRow } from "../catalog";
import { installMockRuntime, mockEmit } from "./mockRuntime";

installMockRuntime();

test("load_catalog returns 14 seeded rows covering all 9 media types", async () => {
  const rows = (await invoke("load_catalog", {
    server_id: "srv-1",
    params: {},
  })) as CatalogRow[];
  expect(rows).toHaveLength(14);
  expect(new Set(rows.map((r) => r.row.media_type))).toEqual(new Set(MEDIA_TYPES));
});

test("load_catalog filters by the types param", async () => {
  const rows = (await invoke("load_catalog", {
    server_id: "srv-1",
    params: { types: "link" },
  })) as CatalogRow[];
  expect(rows).toHaveLength(2);
  expect(rows.every((r) => r.row.media_type === "link")).toBe(true);
});

test("load_catalog filters by media_type", async () => {
  const rows = (await invoke("load_catalog", {
    server_id: "srv-1",
    params: { media_type: "photo" },
  })) as CatalogRow[];
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.row.media_type === "photo")).toBe(true);
});

test("load_catalog filters by chat_id", async () => {
  const rows = (await invoke("load_catalog", {
    server_id: "srv-1",
    params: { chat_id: -100222 },
  })) as CatalogRow[];
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.row.chat_id === -100222)).toBe(true);
});

test("load_catalog rejects for the red (unreachable) server", async () => {
  // Requirement 8: an unavailable server leaves the file panel empty — the
  // mock simulates it with a network rejection.
  await expect(
    invoke("load_catalog", { server_id: "srv-2", params: {} }),
  ).rejects.toThrow("network error");
});

test("fetch_chats returns group + topic rows for the server; unknown id rejects", async () => {
  const chats = (await invoke("fetch_chats", { server_id: "srv-1" })) as {
    id: number;
    parent_id: number;
    name: string | null;
  }[];
  expect(chats).toHaveLength(4); // two groups + two topic rows (groups filtered in the UI)
  expect(chats.filter((c) => c.parent_id === 0)).toHaveLength(2);
  expect(chats.some((c) => c.name === null)).toBe(true);
  await expect(invoke("fetch_chats", { server_id: "nope" })).rejects.toThrow();
});

test("probe_servers returns the fixed statuses", async () => {
  const probes = (await invoke("probe_servers")) as { id: string; ok: boolean }[];
  expect(probes).toEqual([
    { id: "srv-1", ok: true },
    { id: "srv-2", ok: false },
  ]);
});

test("add/update/delete server flow works on the mock", async () => {
  const { id } = (await invoke("add_server", {
    api_base_url: "https://gamma.local",
    bearer_key: "k",
  })) as { id: string };
  expect(id).toBeTruthy();

  await invoke("update_server", { id, api_base_url: "https://gamma2.local" });
  await invoke("update_server", { id, api_base_url: "https://gamma2.local", bearer_key: "" }); // blank keeps old
  let servers = (await invoke("list_servers")) as { id: string; api_base_url: string }[];
  const updated = servers.find((s) => s.id === id);
  expect(updated?.api_base_url).toBe("https://gamma2.local");

  // The added server probes green.
  const probes = (await invoke("probe_servers")) as { id: string; ok: boolean }[];
  expect(probes.find((p) => p.id === id)?.ok).toBe(true);

  await invoke("delete_server", { id });
  servers = (await invoke("list_servers")) as { id: string; api_base_url: string }[];
  expect(servers.find((s) => s.id === id)).toBeUndefined();
});

test("removed commands (save_settings, connect_engine) reject as unhandled", async () => {
  await expect(invoke("save_settings")).rejects.toThrow("unhandled");
  await expect(invoke("connect_engine")).rejects.toThrow("unhandled");
});

test("listen + mockEmit delivers the payload; unlisten stops delivery", async () => {
  const seen: any[] = [];
  const un = await listen("download://progress", (e) => seen.push(e.payload));
  mockEmit("download://progress", { id: "x", bytes: 5 });
  expect(seen).toEqual([{ id: "x", bytes: 5 }]);
  await un();
  mockEmit("download://progress", { id: "x", bytes: 9 });
  expect(seen).toEqual([{ id: "x", bytes: 5 }]);
});

test("unknown command rejects", async () => {
  await expect(invoke("nope")).rejects.toThrow("nope");
});
