import { albumCaption, groupAlbums, sortRows, type CatalogRow } from "./catalog";

function r(id: string, media_group_id: string | null, caption: string | null = null): CatalogRow {
  return {
    row: {
      id,
      chat_id: -100,
      message_id: 1,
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

test("sortRows: default keeps API order", () => {
  const rows = [r("2", null), r("1", null)];
  expect(sortRows(rows, "default").map((x) => x.row.id)).toEqual(["2", "1"]);
});

test("sortRows: name sorts by display name asc, null falls back to unique id", () => {
  const a = r("a", null);
  const b = r("b", null);
  b.row.file_name = "zeta.mp4";
  const c = r("c", null);
  c.row.file_name = null;
  c.row.file_unique_id = "m-uid";
  expect(sortRows([b, a, c], "name").map((x) => x.row.id)).toEqual(["a", "c", "b"]);
});

test("sortRows: size sorts desc, null sizes count as 0", () => {
  const big = r("big", null);
  big.row.file_size = 100;
  const small = r("small", null);
  small.row.file_size = 2;
  const none = r("none", null);
  none.row.file_size = null;
  expect(sortRows([none, big, small], "size").map((x) => x.row.id)).toEqual([
    "big",
    "small",
    "none",
  ]);
});

test("sortRows: date sorts newest first", () => {
  const old = r("old", null);
  old.row.message_date = "2026-01-01T00:00:00Z";
  const now = r("now", null);
  now.row.message_date = "2026-12-09T00:00:00Z";
  expect(sortRows([old, now], "date").map((x) => x.row.id)).toEqual(["now", "old"]);
});
