import { albumCaption, groupAlbums, type CatalogRow } from "./catalog";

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
