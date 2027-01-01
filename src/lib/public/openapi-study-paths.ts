import { idInPath, jsonBody, query, sessionAnswers } from "./openapi-parts";

const noteUpdateOperation = () => ({
  summary: "Update one note",
  description:
    "Requires a signed-in session. Updating content can refresh the note's search index.",
  parameters: [idInPath()],
  requestBody: jsonBody({
    minProperties: 1,
    properties: {
      title: { type: "string", maxLength: 500 },
      content: { type: "string" },
      pinned: {
        type: "integer",
        enum: [0, 1],
        description: "1 pins the note, 0 unpins it.",
      },
      expectedUpdatedAt: {
        type: "string",
        format: "date-time",
        description:
          "The note's updatedAt as last read. The save is refused with 409 if the note changed since.",
      },
    },
  }),
  responses: sessionAnswers({
    200: "Updated note object",
    400: "Validation failed or no supported field supplied",
    404: "Note not found",
    409: "The note changed after expectedUpdatedAt",
  }),
});

/** chat, notes, search and the note tree. built fresh each time because the document decorates it in place */
export const studyPaths = () => ({
  "/api/chat": {
    post: {
      summary: "Ask an authenticated study question",
      description:
        "Requires an authenticated session cookie. Agents must get confirmation before sending private study material or questions on behalf of a user.",
      requestBody: jsonBody({
        required: ["message"],
        additionalProperties: false,
        properties: {
          message: { type: "string", minLength: 1, maxLength: 2000 },
          stream: { type: "boolean", default: false },
          useRag: { type: "boolean", default: true },
          noteId: { type: "string", maxLength: 64 },
          noteTitle: { type: "string", maxLength: 500 },
          noteIds: {
            type: "array",
            maxItems: 100,
            items: { type: "string", maxLength: 64 },
          },
          folderIds: {
            type: "array",
            maxItems: 100,
            items: { type: "string", maxLength: 64 },
          },
          selectedNotes: {
            type: "array",
            maxItems: 100,
            items: {
              type: "object",
              required: ["id", "title"],
              additionalProperties: false,
              properties: {
                id: { type: "string", maxLength: 64 },
                title: { type: "string", maxLength: 500 },
              },
            },
          },
          selectedFolders: {
            type: "array",
            maxItems: 100,
            items: {
              type: "object",
              required: ["id", "title"],
              additionalProperties: false,
              properties: {
                id: { type: "string", maxLength: 64 },
                title: { type: "string", maxLength: 500 },
              },
            },
          },
          sessionId: { type: ["string", "null"], maxLength: 64 },
          history: {
            type: "array",
            maxItems: 20,
            items: {
              type: "object",
              required: ["role", "content"],
              additionalProperties: false,
              properties: {
                role: { type: "string", enum: ["user", "assistant"] },
                content: { type: "string", maxLength: 20000 },
              },
            },
          },
          background: { type: "boolean", default: false },
          thinkingMode: { type: "string", enum: ["off", "auto"] },
          clientDateTime: { type: "string", maxLength: 64 },
        },
      }),
      responses: sessionAnswers({
        200: "Chat answer as JSON or server-sent events when stream=true. A failed getChunks call means the notes could not be searched. Do not infer that the notes lack the information.",
        202: "Background generation accepted when stream=true and background=true",
        400: "Invalid JSON object or invalid chat request",
        429: "Rate limited",
      }),
    },
  },
  "/api/notes": {
    get: {
      summary: "List authenticated user's notes",
      description:
        "Requires a signed-in session. Supports optional field selection and pagination.",
      parameters: [
        query("fields", { type: "string" }, "Comma-separated response fields."),
        query("skip", { type: "integer", minimum: 0 }),
        query("limit", { type: "integer", minimum: 1, maximum: 200 }),
        query(
          "after",
          { type: "string", maxLength: 512 },
          "Opaque cursor for the next page. Cannot be combined with skip.",
        ),
        query(
          "q",
          { type: "string", maxLength: 200 },
          "Optional title search query. Returns at most 50 matches.",
        ),
      ],
      responses: sessionAnswers({
        200: "Array of notes and folders",
        400: "Invalid cursor, or after combined with skip",
      }),
    },
    post: {
      summary: "Create a note or folder",
      description:
        "Requires a signed-in session. Agents should ask before creating content for a user.",
      requestBody: jsonBody({
        properties: {
          id: {
            type: "string",
            format: "uuid",
            description: "Optional caller-supplied note ID.",
          },
          title: { type: "string", maxLength: 500 },
          content: { type: "string" },
          isFolder: { type: "boolean" },
          is_folder: { type: "boolean" },
          pid: {
            type: ["string", "null"],
            format: "uuid",
            description: "Optional parent folder note ID.",
          },
        },
      }),
      responses: sessionAnswers({
        201: "Created note or folder",
        400: "Validation failed",
      }),
    },
  },
  "/api/notes/{id}": {
    get: {
      summary: "Read one note",
      parameters: [idInPath(), query("fields")],
      responses: sessionAnswers({
        200: "Note object",
        400: "Invalid note ID",
        404: "Note not found",
      }),
    },
    put: noteUpdateOperation(),
    patch: noteUpdateOperation(),
    delete: {
      summary: "Soft-delete one note",
      description:
        "Requires a signed-in session and explicit human confirmation.",
      parameters: [idInPath()],
      responses: sessionAnswers({
        200: "Deleted: { success: true }",
        400: "Invalid note ID",
        404: "Note not found",
      }),
    },
  },
  "/api/search": {
    get: {
      summary: "Search notes",
      description:
        "Requires a signed-in session. Searches notes by keyword or semantic mode.",
      parameters: [
        {
          ...query(
            "q",
            { type: "string", maxLength: 200 },
            "Queries shorter than two characters return no results.",
          ),
          required: true,
        },
        query("mode", { type: "string", enum: ["keyword", "semantic"] }),
        query(
          "course",
          {
            type: "string",
            pattern: "^(?:0|[1-9][0-9]{0,18})$",
            maxLength: 19,
          },
          "Canvas course ID as a signed-64-bit-compatible decimal string.",
        ),
        query(
          "exclude",
          { type: "string" },
          "Comma-separated note IDs to exclude in semantic mode.",
        ),
      ],
      responses: sessionAnswers({
        200: "Search results",
        400: "Invalid mode or Canvas course ID",
        503: "Semantic search is unavailable",
      }),
    },
  },
  "/api/global-search": {
    get: {
      summary: "Search notes, chats, and quiz courses",
      description:
        "Requires a signed-in session. Empty or short queries return recent items.",
      parameters: [query("q", { type: "string", maxLength: 200 })],
      responses: sessionAnswers({
        200: "Grouped results under notes, chats and quizzes. If semanticSearchIncomplete is true, tell the user that search by meaning failed and results may be incomplete.",
        429: "Rate limited",
      }),
    },
  },
  "/api/tree/children": {
    get: {
      summary: "List note tree children",
      description:
        "Requires a signed-in session. Use no parent_id for root children.",
      parameters: [query("parent_id", { type: "string", format: "uuid" })],
      responses: sessionAnswers({
        200: "Folder children",
        400: "Invalid parent_id",
      }),
    },
  },
});
