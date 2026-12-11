import { extractChatStructure, extractLinks, extractMediaFile } from "./telegram";
import {
  albumUpdateA,
  albumUpdateB,
  anonymousUpdate,
  captionLinkUpdate,
  DATE,
  editedUpdate,
  emojiLinkUpdate,
  FORUM_CHAT,
  generalTopicMediaUpdate,
  linkOnlyUpdate,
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

test("extracts url and text_link entities as link rows", () => {
  const rows = extractLinks(linkOnlyUpdate);
  expect(rows).toHaveLength(2);
  expect(rows[0].media_type).toBe("link");
  expect(rows[0].file_name).toBe("https://youtu.be/dQw4w9WgXcQ");
  // text_link uses the entity's target, not its display text.
  expect(rows[1].file_name).toBe("https://example.com/docs");
});

test("link rows carry the message metadata and null media fields", () => {
  const row = extractLinks(linkOnlyUpdate)[0];
  expect(row).toEqual({
    chat_id: -1001234567890,
    message_id: 300,
    message_thread_id: null,
    media_type: "link",
    file_unique_id: expect.stringMatching(/^lnk-[0-9a-f]{64}$/),
    file_name: "https://youtu.be/dQw4w9WgXcQ",
    mime_type: null,
    file_size: null,
    media_group_id: null,
    sender_user_id: 987654321,
    sender_name: "Yauheni",
    caption: null,
    message_date: new Date(DATE * 1000).toISOString(),
  });
});

test("link file_unique_id is a stable hash of the url", () => {
  const [a, b] = extractLinks(linkOnlyUpdate);
  expect(a.file_unique_id).not.toBe(b.file_unique_id);
  expect(extractLinks(linkOnlyUpdate)[0].file_unique_id).toBe(a.file_unique_id);
});

test("extract_links_survives_emoji_before_url", () => {
  const rows = extractLinks(emojiLinkUpdate);
  expect(rows).toHaveLength(1);
  expect(rows[0].file_name).toBe("https://example.com/a");
});

test("dedupes repeated urls within one message, keeping first order", () => {
  const update = {
    update_id: 1013,
    message: {
      message_id: 303,
      from: { id: 1, first_name: "A" },
      chat: { id: -1001234567890 },
      date: DATE,
      text: "https://example.com/x twice: https://example.com/x",
      entities: [
        { type: "url", offset: 0, length: 21 },
        { type: "url", offset: 29, length: 21 },
      ],
    },
  };
  const rows = extractLinks(update);
  expect(rows).toHaveLength(1);
  expect(rows[0].file_name).toBe("https://example.com/x");
});

test("caption links on media messages yield a link row beside the media row", () => {
  expect(extractMediaFile(captionLinkUpdate)?.media_type).toBe("video");
  const rows = extractLinks(captionLinkUpdate);
  expect(rows).toHaveLength(1);
  expect(rows[0].media_type).toBe("link");
  expect(rows[0].file_name).toBe("https://youtu.be/abc123");
  expect(rows[0].caption).toBe("mirror: https://youtu.be/abc123");
});

test("no entities means no link rows", () => {
  expect(extractLinks(textUpdate)).toEqual([]);
  expect(extractLinks(memberUpdate)).toEqual([]);
});
