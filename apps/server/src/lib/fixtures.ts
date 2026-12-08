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
