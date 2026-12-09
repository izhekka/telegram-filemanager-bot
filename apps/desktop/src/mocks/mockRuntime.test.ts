import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { MEDIA_TYPES } from "@tgarchive/shared";
import type { CatalogRow } from "../catalog";
import { installMockRuntime, mockEmit } from "./mockRuntime";

installMockRuntime();

test("load_catalog returns 12 seeded rows covering all 8 media types", async () => {
  const rows = (await invoke("load_catalog", { params: {} })) as CatalogRow[];
  expect(rows).toHaveLength(12);
  expect(new Set(rows.map((r) => r.row.media_type))).toEqual(new Set(MEDIA_TYPES));
});

test("load_catalog filters by media_type", async () => {
  const rows = (await invoke("load_catalog", { params: { media_type: "photo" } })) as CatalogRow[];
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.row.media_type === "photo")).toBe(true);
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
