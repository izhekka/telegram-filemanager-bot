import {
  albumCaption,
  groupAlbums,
  groupByTopic,
  mergeTopicNames,
  nextSort,
  sortRows,
  visibleRows,
  type CatalogRow,
} from "./catalog";
import { makeRow } from "./testing/makeRow";

function r(id: string, media_group_id: string | null, caption: string | null = null): CatalogRow {
  return {
    row: {
      id,
      chat_id: -100,
      message_id: 1,
      message_thread_id: null,
      media_type: "photo",
      file_unique_id: `u-${id}`,
      file_name: "a.jpg",
      mime_type: "image/jpeg",
      file_size: 1,
      media_group_id,
      sender_user_id: 1,
      sender_name: "S",
      caption,
      message_date: "2026-12-05T18:03:11.000Z",
      created_at: "2026-12-05T18:03:11.000Z",
      updated_at: "2026-12-05T18:03:11.000Z",
    },
    downloaded: false,
    unavailable: false,
  };
}

test("groups album rows and keeps order", () => {
  const groups = groupAlbums([r("1", null), r("2", "g1"), r("3", "g1"), r("4", null)]);
  expect(groups).toHaveLength(3);
  expect(groups[0].isAlbum).toBe(false);
  expect(groups[1].isAlbum).toBe(true);
  expect(groups[1].rows).toHaveLength(2);
  expect(groups[2].isAlbum).toBe(false);
});

test("album_group_takes_caption_from_first_non_null", () => {
  const group = groupAlbums([r("1", "g1", null), r("2", "g1", "my caption")])[0];
  expect(albumCaption(group)).toBe("my caption");
});

test("solo rows with no group stay single", () => {
  const groups = groupAlbums([r("1", null), r("2", null)]);
  expect(groups).toHaveLength(2);
  expect(groups.every((g) => !g.isAlbum)).toBe(true);
});

const mk = (over: Partial<CatalogRow["row"]>): CatalogRow => {
  const x = r(over.id ?? "x", null);
  x.row = { ...x.row, ...over };
  return x;
};

test("sortRows: asc/desc per key, null keeps order, link size counts as 0", () => {
  const a = mk({ id: "a", file_name: "b", file_size: 20, media_type: "photo", sender_name: "Zed", message_date: "2026-01-02" });
  const b = mk({ id: "b", file_name: "a", file_size: null, media_type: "link", sender_name: "Amy", message_date: "2026-01-03" });
  const rows = [a, b];
  expect(sortRows(rows, null)).toBe(rows);
  expect(sortRows(rows, { key: "name", dir: "asc" })).toEqual([b, a]);
  expect(sortRows(rows, { key: "size", dir: "asc" })).toEqual([b, a]);
  expect(sortRows(rows, { key: "size", dir: "desc" })).toEqual([a, b]);
  expect(sortRows(rows, { key: "date", dir: "desc" })).toEqual([b, a]);
  expect(sortRows(rows, { key: "user", dir: "asc" })).toEqual([b, a]);
  expect(sortRows(rows, { key: "type", dir: "asc" })).toEqual([b, a]);
});

test("sortRows: name falls back to the unique id when file_name is null", () => {
  const a = mk({ id: "a", file_name: "zeta" });
  const n = mk({ id: "n", file_name: null, file_unique_id: "m-uid" });
  expect(sortRows([a, n], { key: "name", dir: "asc" })).toEqual([n, a]);
});

test("nextSort cycles asc → desc → off and restarts on a new key", () => {
  expect(nextSort(null, "name")).toEqual({ key: "name", dir: "asc" });
  expect(nextSort({ key: "name", dir: "asc" }, "name")).toEqual({ key: "name", dir: "desc" });
  expect(nextSort({ key: "name", dir: "desc" }, "name")).toBeNull();
  expect(nextSort({ key: "name", dir: "desc" }, "size")).toEqual({ key: "size", dir: "asc" });
});

test("groupByTopic: null without topics; General first, then by thread id", () => {
  expect(groupByTopic([mk({ message_thread_id: null })])).toBeNull();
  const g = mk({ id: "g", message_thread_id: null });
  const t9 = mk({ id: "t9", message_thread_id: 9 });
  const t2 = mk({ id: "t2", message_thread_id: 2 });
  const s = groupByTopic([t9, g, t2])!;
  expect(s.map((x) => x.id)).toEqual(["general", "2", "9"]);
  expect(s[0].rows).toEqual([g]);
  expect(s[1].threadId).toBe(2);
});

test("mergeTopicNames: fetched wins, missing fetch keeps server names", () => {
  const server = new Map([
    [7, "Old"],
    [8, "Server 8"],
  ]);
  const m = mergeTopicNames(server, { "7": "New", "9": "Fetched 9" });
  expect(m.get(7)).toBe("New");
  expect(m.get(8)).toBe("Server 8");
  expect(m.get(9)).toBe("Fetched 9");
  expect(mergeTopicNames(server).get(7)).toBe("Old");
});

test("visibleRows: render order across sections; collapsed sections are skipped", () => {
  const gen = makeRow({ file_name: "gen.jpg", message_thread_id: null });
  const t1a = makeRow({ file_name: "t1a.jpg", message_thread_id: 11 });
  const t1b = makeRow({ file_name: "t1b.jpg", message_thread_id: 11 });
  const t2a = makeRow({ file_name: "t2a.jpg", message_thread_id: 22 });
  const rows = [t1a, t1b, t2a, gen];
  const sections = groupByTopic(rows);
  expect(sections).not.toBeNull();
  // Render order: General first, then ascending thread ids.
  expect(visibleRows(rows, sections, [], -100111).map((x) => x.row.file_name)).toEqual([
    "gen.jpg",
    "t1a.jpg",
    "t1b.jpg",
    "t2a.jpg",
  ]);
  // Closed sections contribute no rows (arrows must skip them).
  const collapsed = ["-100111:general", "-100111:11"];
  expect(visibleRows(rows, sections, collapsed, -100111).map((x) => x.row.file_name)).toEqual([
    "t2a.jpg",
  ]);
  // Plain chat (sections null): the whole list.
  expect(visibleRows(rows, null, collapsed, -100111)).toEqual(rows);
});
