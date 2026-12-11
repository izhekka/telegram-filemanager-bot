// Minimal, real-shaped Bot API Update fixtures for tests. Not a .test file on purpose:
// route tests (Task 5) import these too.

const SENDER = { id: 987654321, first_name: "Yauheni", is_bot: false };
const CHAT = { id: -1001234567890, type: "supergroup" };
export const DATE = 1799032991;

export const videoUpdate = {
  update_id: 1001,
  message: {
    message_id: 4821,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    caption: "Final cut — v2",
    media_group_id: "1327481290123",
    video: {
      file_id: "BAACAgIAAx0DbAAB",
      file_unique_id: "AQADUp8AAavI0Us",
      file_name: "design-review-12.mp4",
      mime_type: "video/mp4",
      file_size: 486400000,
    },
  },
};

export const photoUpdate = {
  update_id: 1002,
  message: {
    message_id: 102,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    photo: [
      { file_id: "p-small", file_unique_id: "AgACphotoUID", width: 640, height: 360, file_size: 38000 },
      { file_id: "p-big", file_unique_id: "AgACphotoUID", width: 1280, height: 720, file_size: 120000 },
    ],
  },
};

export const albumUpdateA = {
  update_id: 1003,
  message: {
    message_id: 201,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    caption: "Album cover shot",
    media_group_id: "g1",
    photo: [
      { file_id: "p-a", file_unique_id: "AgACalbumA", width: 800, height: 600, file_size: 50000 },
    ],
  },
};

export const albumUpdateB = {
  update_id: 1004,
  message: {
    message_id: 202,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    media_group_id: "g1",
    document: {
      file_id: "d-b",
      file_unique_id: "AQADdocB",
      file_name: "album-notes.pdf",
      mime_type: "application/pdf",
      file_size: 9999,
    },
  },
};

export const textUpdate = {
  update_id: 1005,
  message: { message_id: 1, from: SENDER, chat: CHAT, date: DATE, text: "hi" },
};

export const memberUpdate = {
  update_id: 1006,
  my_chat_member: {
    from: SENDER,
    chat: CHAT,
    date: DATE,
    new_chat_member: { user: SENDER, status: "member" },
  },
};

export const editedUpdate = {
  update_id: 1007,
  edited_message: {
    message_id: 4821,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    edit_date: DATE + 60,
    caption: "Edited caption",
    video: {
      file_id: "BAACAgIAAx0DbAAB",
      file_unique_id: "AQADUp8AAavI0Us",
      file_name: "design-review-12.mp4",
      mime_type: "video/mp4",
      file_size: 486400000,
    },
  },
};

export const anonymousUpdate = {
  update_id: 1008,
  message: {
    message_id: 103,
    chat: CHAT,
    date: DATE,
    document: {
      file_id: "d-anon",
      file_unique_id: "AQADdocAnon",
      file_name: "anonymous.txt",
      mime_type: "text/plain",
      file_size: 10,
    },
  },
};

// Forum (topics-enabled) fixtures. FORUM_CHAT has a title; the plain CHAT
// above stays title-less so structure-extraction tests have both shapes.
export const FORUM_CHAT = { id: -1009876543210, type: "supergroup", title: "Design Team" };

export const topicMediaUpdate = {
  update_id: 2001,
  message: {
    message_id: 6001,
    from: SENDER,
    chat: FORUM_CHAT,
    date: DATE,
    message_thread_id: 42,
    caption: "topic clip",
    video: {
      file_id: "BAACAgforum",
      file_unique_id: "AQADforumClip",
      file_name: "topic-clip.mp4",
      mime_type: "video/mp4",
      file_size: 123456,
    },
  },
};

export const topicCreatedUpdate = {
  update_id: 2002,
  message: {
    message_id: 6002,
    from: SENDER,
    chat: FORUM_CHAT,
    date: DATE,
    message_thread_id: 7,
    forum_topic_created: { name: "Releases" },
  },
};

export const topicRenamedUpdate = {
  update_id: 2003,
  message: {
    message_id: 6003,
    from: SENDER,
    chat: FORUM_CHAT,
    date: DATE,
    message_thread_id: 7,
    forum_topic_edited: { name: "Releases 2026" },
  },
};

export const topicIconEditUpdate = {
  update_id: 2004,
  message: {
    message_id: 6004,
    from: SENDER,
    chat: FORUM_CHAT,
    date: DATE,
    message_thread_id: 7,
    forum_topic_edited: { icon_custom_emoji_id: "icon1" },
  },
};

export const generalTopicMediaUpdate = {
  update_id: 2005,
  message: {
    message_id: 6005,
    from: SENDER,
    chat: FORUM_CHAT,
    date: DATE,
    message_thread_id: 1,
    photo: [
      { file_id: "g-small", file_unique_id: "AgACgeneral", width: 640, height: 360, file_size: 9000 },
    ],
  },
};

export const titledGroupMediaUpdate = {
  update_id: 2006,
  message: {
    message_id: 6006,
    from: SENDER,
    chat: { id: -1001234567890, type: "supergroup", title: "Main Team" },
    date: DATE,
    document: {
      file_id: "d-titled",
      file_unique_id: "AQADdocTitled",
      file_name: "notes.pdf",
      mime_type: "application/pdf",
      file_size: 2048,
    },
  },
};

// Link fixtures (spec 2026-12-11-links-and-settings): URL entities in text
// and caption. Entity offsets/lengths are UTF-16 code units, exactly what
// the Bot API sends.
export const linkOnlyUpdate = {
  update_id: 1010,
  message: {
    message_id: 300,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    text: "watch this https://youtu.be/dQw4w9WgXcQ and read https://example.com/docs",
    entities: [
      { type: "url", offset: 11, length: 28 },
      { type: "text_link", offset: 69, length: 4, url: "https://example.com/docs" },
    ],
  },
};

export const emojiLinkUpdate = {
  update_id: 1012,
  message: {
    message_id: 302,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    text: "🎬 https://example.com/a",
    entities: [{ type: "url", offset: 3, length: 21 }],
  },
};

export const captionLinkUpdate = {
  update_id: 1011,
  message: {
    message_id: 301,
    from: SENDER,
    chat: CHAT,
    date: DATE,
    caption: "mirror: https://youtu.be/abc123",
    caption_entities: [{ type: "url", offset: 8, length: 23 }],
    video: {
      file_id: "v-link",
      file_unique_id: "AQADlinkVid",
      file_name: "clip.mp4",
      mime_type: "video/mp4",
      file_size: 1000,
    },
  },
};
