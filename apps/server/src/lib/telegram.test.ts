import { extractChatStructure, extractMediaFile } from "./telegram";
import {
  albumUpdateA,
  albumUpdateB,
  anonymousUpdate,
  DATE,
  editedUpdate,
  FORUM_CHAT,
  generalTopicMediaUpdate,
  memberUpdate,
  photoUpdate,
  textUpdate,
  titledGroupMediaUpdate,
  topicCreatedUpdate,
  topicIconEditUpdate,
  topicMediaUpdate,
  topicRenamedUpdate,
  videoUpdate,
} from "./fixtures";

test("extracts a video message with full metadata", () => {
  expect(extractMediaFile(videoUpdate)).toEqual({
    chat_id: -1001234567890,
    message_id: 4821,
    message_thread_id: null,
    media_type: "video",
    file_unique_id: "AQADUp8AAavI0Us",
    file_name: "design-review-12.mp4",
    mime_type: "video/mp4",
    file_size: 486400000,
    media_group_id: "1327481290123",
    sender_user_id: 987654321,
    sender_name: "Yauheni",
    caption: "Final cut — v2",
    message_date: new Date(DATE * 1000).toISOString(),
  });
});

test("photo gets derived file_name/mime and the largest size", () => {
  const row = extractMediaFile(photoUpdate);
  expect(row?.file_name).toBe("photo_AgACphotoUID.jpg");
  expect(row?.mime_type).toBe("image/jpeg");
  expect(row?.file_size).toBe(120000);
  expect(row?.media_type).toBe("photo");
});

test("album messages share media_group_id and extract independently", () => {
  const a = extractMediaFile(albumUpdateA);
  const b = extractMediaFile(albumUpdateB);
  expect(a?.media_group_id).toBe("g1");
  expect(b?.media_group_id).toBe("g1");
  expect(a?.message_id).toBe(201);
  expect(b?.message_id).toBe(202);
});

test("text-only and service messages return null", () => {
  expect(extractMediaFile(textUpdate)).toBeNull();
  expect(extractMediaFile(memberUpdate)).toBeNull();
});

test("edited_message updates are extracted (caption edits refresh the row)", () => {
  const row = extractMediaFile(editedUpdate);
  expect(row?.caption).toBe("Edited caption");
  expect(row?.chat_id).toBe(-1001234567890);
  expect(row?.message_id).toBe(4821);
});

test("anonymous admin yields null sender fields", () => {
  const row = extractMediaFile(anonymousUpdate);
  expect(row?.sender_user_id).toBeNull();
  expect(row?.sender_name).toBeNull();
  expect(row?.file_name).toBe("anonymous.txt");
});

test("topic media keeps its message_thread_id", () => {
  expect(extractMediaFile(topicMediaUpdate)?.message_thread_id).toBe(42);
});

test("structure: titled forum media yields a group upsert and a topic placeholder", () => {
  expect(extractChatStructure(topicMediaUpdate)).toEqual([
    {
      chat_id: FORUM_CHAT.id,
      row: { id: FORUM_CHAT.id, parent_id: 0, name: "Design Team" },
      ignoreDuplicates: false,
    },
    {
      chat_id: FORUM_CHAT.id,
      row: { id: 42, parent_id: FORUM_CHAT.id, name: null },
      ignoreDuplicates: true,
    },
  ]);
});

test("structure: forum_topic_created records the name (no placeholder)", () => {
  expect(extractChatStructure(topicCreatedUpdate)).toEqual([
    {
      chat_id: FORUM_CHAT.id,
      row: { id: FORUM_CHAT.id, parent_id: 0, name: "Design Team" },
      ignoreDuplicates: false,
    },
    {
      chat_id: FORUM_CHAT.id,
      row: { id: 7, parent_id: FORUM_CHAT.id, name: "Releases" },
      ignoreDuplicates: false,
    },
  ]);
});

test("structure: forum_topic_edited with a name is a full upsert", () => {
  expect(extractChatStructure(topicRenamedUpdate)).toEqual([
    {
      chat_id: FORUM_CHAT.id,
      row: { id: FORUM_CHAT.id, parent_id: 0, name: "Design Team" },
      ignoreDuplicates: false,
    },
    {
      chat_id: FORUM_CHAT.id,
      row: { id: 7, parent_id: FORUM_CHAT.id, name: "Releases 2026" },
      ignoreDuplicates: false,
    },
  ]);
});

test("structure: icon-only forum_topic_edited stays a placeholder (never nulls a learned name)", () => {
  const writes = extractChatStructure(topicIconEditUpdate);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual({
    chat_id: FORUM_CHAT.id,
    row: { id: 7, parent_id: FORUM_CHAT.id, name: null },
    ignoreDuplicates: true,
  });
});

test("structure: General (thread id 1) is an ordinary placeholder, no fabricated name", () => {
  const writes = extractChatStructure(generalTopicMediaUpdate);
  expect(writes[1]).toEqual({
    chat_id: FORUM_CHAT.id,
    row: { id: 1, parent_id: FORUM_CHAT.id, name: null },
    ignoreDuplicates: true,
  });
});

test("structure: titled non-forum media records only the group", () => {
  expect(extractChatStructure(titledGroupMediaUpdate)).toEqual([
    {
      chat_id: -1001234567890,
      row: { id: -1001234567890, parent_id: 0, name: "Main Team" },
      ignoreDuplicates: false,
    },
  ]);
});

test("structure: untitled non-forum updates and non-message updates yield nothing", () => {
  expect(extractChatStructure(videoUpdate)).toEqual([]);
  expect(extractChatStructure(memberUpdate)).toEqual([]);
});
