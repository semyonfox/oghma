const noteUpdateOperation = () => ({
  summary: "Update one note",
  description:
    "Requires a signed-in session. Updating content can refresh the note's search index.",
  parameters: [
    {
      name: "id",
      in: "path",
      required: true,
      schema: { type: "string", format: "uuid" },
    },
  ],
  requestBody: {
    required: true,
    content: {
      "application/json": {
        schema: {
          type: "object",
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
        },
      },
    },
  },
  responses: {
    "200": { description: "Updated note object" },
    "400": {
      description: "Validation failed or no supported field supplied",
    },
    "401": { description: "Unauthorized" },
    "404": { description: "Note not found" },
    "409": { description: "The note changed after expectedUpdatedAt" },
  },
});

/** chat, notes, search and the note tree. built fresh each time because the document decorates it in place */
export const studyPaths = () => ({
  "/api/chat": {
    post: {
      summary: "Ask an authenticated study question",
      description:
        "Requires an authenticated session cookie. Agents must get confirmation before sending private study material or questions on behalf of a user.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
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
                      role: {
                        type: "string",
                        enum: ["user", "assistant"],
                      },
                      content: { type: "string", maxLength: 20000 },
                    },
                  },
                },
                background: { type: "boolean", default: false },
                thinkingMode: {
                  type: "string",
                  enum: ["off", "auto"],
                },
                clientDateTime: { type: "string", maxLength: 64 },
              },
            },
          },
        },
      },
      responses: {
        "200": {
          description:
            "Chat answer as JSON or server-sent events when stream=true. A failed getChunks call means the notes could not be searched. Do not infer that the notes lack the information.",
        },
        "202": { description: "Background generation accepted when stream=true and background=true" },
        "400": { description: "Invalid JSON object or invalid chat request" },
        "401": { description: "Unauthorized" },
        "429": { description: "Rate limited" },
      },
    },
  },
  "/api/notes": {
    get: {
      summary: "List authenticated user's notes",
      description:
        "Requires a signed-in session. Supports optional field selection and pagination.",
      parameters: [
        {
          name: "fields",
          in: "query",
          required: false,
          schema: { type: "string" },
          description: "Comma-separated response fields.",
        },
        {
          name: "skip",
          in: "query",
          required: false,
          schema: { type: "integer", minimum: 0 },
        },
        {
          name: "limit",
          in: "query",
          required: false,
          schema: { type: "integer", minimum: 1, maximum: 200 },
        },
        {
          name: "after",
          in: "query",
          required: false,
          schema: { type: "string", maxLength: 512 },
          description:
            "Opaque cursor for the next page. Cannot be combined with skip.",
        },
        {
          name: "q",
          in: "query",
          required: false,
          schema: { type: "string", maxLength: 200 },
          description:
            "Optional title search query. Returns at most 50 matches.",
        },
      ],
      responses: {
        "200": { description: "Array of notes and folders" },
        "400": { description: "Invalid cursor, or after combined with skip" },
        "401": { description: "Unauthorized" },
      },
    },
    post: {
      summary: "Create a note or folder",
      description:
        "Requires a signed-in session. Agents should ask before creating content for a user.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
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
            },
          },
        },
      },
      responses: {
        "201": { description: "Created note or folder" },
        "400": { description: "Validation failed" },
        "401": { description: "Unauthorized" },
      },
    },
  },
  "/api/notes/{id}": {
    get: {
      summary: "Read one note",
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
        },
        {
          name: "fields",
          in: "query",
          required: false,
          schema: { type: "string" },
        },
      ],
      responses: {
        "200": { description: "Note object" },
        "400": { description: "Invalid note ID" },
        "401": { description: "Unauthorized" },
        "404": { description: "Note not found" },
      },
    },
    put: noteUpdateOperation(),
    patch: noteUpdateOperation(),
    delete: {
      summary: "Soft-delete one note",
      description:
        "Requires a signed-in session and explicit human confirmation.",
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
        },
      ],
      responses: {
        "200": { description: "Deleted: { success: true }" },
        "400": { description: "Invalid note ID" },
        "401": { description: "Unauthorized" },
        "404": { description: "Note not found" },
      },
    },
  },
  "/api/search": {
    get: {
      summary: "Search notes",
      description:
        "Requires a signed-in session. Searches notes by keyword or semantic mode.",
      parameters: [
        {
          name: "q",
          in: "query",
          required: true,
          schema: { type: "string", maxLength: 200 },
          description: "Queries shorter than two characters return no results.",
        },
        {
          name: "mode",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["keyword", "semantic"] },
        },
        {
          name: "course",
          in: "query",
          required: false,
          schema: {
            type: "string",
            pattern: "^(?:0|[1-9][0-9]{0,18})$",
            maxLength: 19,
          },
          description:
            "Canvas course ID as a signed-64-bit-compatible decimal string.",
        },
        {
          name: "exclude",
          in: "query",
          required: false,
          schema: { type: "string" },
          description: "Comma-separated note IDs to exclude in semantic mode.",
        },
      ],
      responses: {
        "200": { description: "Search results" },
        "400": { description: "Invalid mode or Canvas course ID" },
        "401": { description: "Unauthorized" },
        "503": { description: "Semantic search is unavailable" },
      },
    },
  },
  "/api/global-search": {
    get: {
      summary: "Search notes, chats, and quiz courses",
      description:
        "Requires a signed-in session. Empty or short queries return recent items.",
      parameters: [
        {
          name: "q",
          in: "query",
          required: false,
          schema: { type: "string", maxLength: 200 },
        },
      ],
      responses: {
        "200": {
          description:
            "Grouped results under notes, chats and quizzes. If semanticNotesUnavailable is true, tell the user that search by meaning failed and note results may be incomplete.",
        },
        "401": { description: "Unauthorized" },
        "429": { description: "Rate limited" },
      },
    },
  },
  "/api/tree/children": {
    get: {
      summary: "List note tree children",
      description:
        "Requires a signed-in session. Use no parent_id for root children.",
      parameters: [
        {
          name: "parent_id",
          in: "query",
          required: false,
          schema: { type: "string", format: "uuid" },
        },
      ],
      responses: {
        "200": { description: "Folder children" },
        "400": { description: "Invalid parent_id" },
        "401": { description: "Unauthorized" },
      },
    },
  },
});
