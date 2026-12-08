import type { MediaFileInsert } from "@tgarchive/shared";
import { extractMediaFile } from "./telegram";

// Recorded Bot API-shaped update fixtures, inline and minimal.
test("extracts a video message with full metadata", () => {
  const update = {
    update_id: 1001,
    message: {
      chat: { id: -1001234567890 },
      message_id: 4821,
      from: { id: 987654321, first_name: "Yauheni" },
      date: 1799032991,
      caption: "Final cut — v2",
      media_group_id: "1327481290123",
      video: {
        file_id: "x",
        file_unique_id: "AQADUp8AAavI0Us",
        file_name: "design-review-12.mp4",
        mime_type: "video/mp4",
        file_size: 486400000,
      },
    },
  };
  const expected: MediaFileInsert = {
    chat_id: -1001234567890,
    message_id: 4821,
    media_type: "video",
    file_unique_id: "AQADUp8AAavI0Us",
    file_name: "design-review-12.mp4",
    mime_type: "video/mp4",
    file_size: 486400000,
    media_group_id: "1327481290123",
    sender_user_id: 987654321,
    sender_name: "Yauheni",
    caption: "Final cut — v2",
    message_date: new Date(1799032991 * 1000).toISOString(),
  };
  expect(extractMediaFile(update)).toEqual(expected);
});

test("photo gets derived file_name and largest size", () => {
  const update = {
    update_id: 1002,
    message: {
      chat: { id: 42 },
      message_id: 7,
      from: { id: 1, first_name: "A", last_name: "B" },
      date: 1799030000,
      photo: [
        { file_unique_id: "small1", width: 640, height: 360, file_size: 38000 },
        { file_unique_id: "big2", width: 1280, height: 720, file_size: 120000 },
      ],
    },
  };
  const row = extractMediaFile(update);
  expect(row?.media_type).toBe("photo");
  expect(row?.file_unique_id).toBe("big2");
  expect(row?.file_name).toBe("photo_big2.jpg");
  expect(row?.mime_type).toBe("image/jpeg");
  expect(row?.file_size).toBe(120000);
  expect(row?.sender_name).toBe("A B");
  expect(row?.media_group_id).toBeNull();
  expect(row?.caption).toBeNull();
});

test("album messages share media_group_id and extract independently", () => {
  const base = {
    update_id: 1003,
    message: {
      chat: { id: 7 },
      date: 1799030000,
      media_group_id: "g1",
      photo: [{ file_unique_id: "a", width: 100, height: 100, file_size: 10 }],
    },
  };
  const first = extractMediaFile({ ...base, message: { ...base.message, message_id: 101 } });
  const second = extractMediaFile({
    ...base,
    update_id: 1004,
    message: {
      ...base.message,
      message_id: 102,
      photo: [{ file_unique_id: "b", width: 50, height: 50, file_size: 5 }],
    },
  });
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  expect(first?.media_group_id).toBe("g1");
  expect(second?.media_group_id).toBe("g1");
  expect(first?.message_id).toBe(101);
  expect(second?.message_id).toBe(102);
});

test("text-only and service messages return null", () => {
  expect(
    extractMediaFile({
      update_id: 1005,
      message: { chat: { id: 1 }, message_id: 5, date: 1799030000, text: "hello" },
    }),
  ).toBeNull();
  expect(
    extractMediaFile({
      update_id: 1006,
      my_chat_member: { chat: { id: 1 }, date: 1799030000 },
    }),
  ).toBeNull();
});

test("edited_message updates are extracted (caption edits)", () => {
  const update = {
    update_id: 1007,
    edited_message: {
      chat: { id: -1001234567890 },
      message_id: 4821,
      date: 1799032991,
      edit_date: 1799050000,
      caption: "Final cut — v3 (fixed crop)",
      video: {
        file_unique_id: "AQADUp8AAavI0Us",
        file_name: "design-review-12.mp4",
        mime_type: "video/mp4",
        file_size: 486400000,
      },
    },
  };
  const row = extractMediaFile(update);
  expect(row?.caption).toBe("Final cut — v3 (fixed crop)");
  expect(row?.chat_id).toBe(-1001234567890);
  expect(row?.message_id).toBe(4821);
  expect(row?.media_type).toBe("video");
  expect(row?.media_group_id).toBeNull();
  expect(row?.sender_user_id).toBeNull();
  expect(row?.sender_name).toBeNull();
});

test("anonymous admin yields null sender fields", () => {
  const update = {
    update_id: 1008,
    message: {
      chat: { id: -1001234567890 },
      message_id: 33,
      date: 1799032991,
      sender_chat: { id: -1001234567890 },
      document: { file_unique_id: "doc1", file_size: 2048 },
    },
  };
  const row = extractMediaFile(update);
  expect(row?.sender_user_id).toBeNull();
  expect(row?.sender_name).toBeNull();
  expect(row?.media_type).toBe("document");
  expect(row?.file_name).toBe("document_doc1");
  expect(row?.mime_type).toBe("application/octet-stream");
  expect(row?.file_size).toBe(2048);
});
