/** Canvas, assignments, the calendar feed and the internal MCP bridge. built fresh each time because the document decorates it in place */
export const courseworkPaths = () => ({
  "/api/canvas/connect": {
    get: {
      summary: "Read Canvas connection state and visible courses",
      description:
        "Requires a signed-in session. Responses are no-store because they reflect private Canvas state.",
      responses: {
        "200": { description: "Canvas connection state" },
        "401": { description: "Unauthorized" },
      },
    },
    post: {
      summary: "Connect Canvas",
      description:
        "Requires a signed-in session. Agents must not ask users to paste Canvas tokens into chat; prefer the browser-visible settings flow.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["domain", "token"],
              properties: {
                domain: {
                  type: "string",
                  description:
                    "Canvas host or HTTPS URL, for example universityofgalway.instructure.com. Ports and credentials are rejected.",
                },
                token: { type: "string", maxLength: 4096 },
              },
            },
          },
        },
      },
      responses: {
        "200": { description: "Canvas connected" },
        "400": { description: "Invalid token or domain" },
        "401": { description: "Unauthorized" },
        "429": { description: "Rate limited" },
      },
    },
    delete: {
      summary: "Disconnect Canvas",
      description:
        "Requires a signed-in session and explicit human confirmation.",
      responses: {
        "200": { description: "Canvas disconnected" },
        "401": { description: "Unauthorized" },
      },
    },
  },
  "/api/canvas/sync": {
    get: {
      summary: "Check Canvas sync availability",
      responses: {
        "200": { description: "Sync availability and active job state" },
        "401": { description: "Unauthorized" },
      },
    },
    post: {
      summary: "Queue a Canvas sync job",
      description:
        "Requires a signed-in session and explicit human confirmation because it imports private course material.",
      responses: {
        "200": { description: "Queued job or reason sync was unavailable" },
        "401": { description: "Unauthorized" },
      },
    },
  },
  "/api/canvas/status": {
    get: {
      summary: "Read Canvas import progress",
      responses: {
        "200": { description: "Active job, progress, issues, and recent logs" },
        "401": { description: "Unauthorized" },
      },
    },
  },
  "/api/assignments": {
    get: {
      summary: "List assignments",
      description:
        "Requires a signed-in session. Supports status, course, archive, and time-window filters.",
      parameters: [
        {
          name: "status",
          in: "query",
          required: false,
          schema: { type: "string" },
        },
        {
          name: "course",
          in: "query",
          required: false,
          schema: { type: "string" },
        },
        {
          name: "all",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["1"] },
        },
        {
          name: "includeArchived",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["1"] },
        },
        {
          name: "windowDays",
          in: "query",
          required: false,
          schema: { type: "integer", minimum: 1, maximum: 730 },
        },
      ],
      responses: {
        "200": { description: "Assignments" },
        "401": { description: "Unauthorized" },
      },
    },
    post: {
      summary: "Create a manual assignment",
      description:
        "Requires a signed-in session and explicit human confirmation.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["title"],
              additionalProperties: false,
              properties: {
                title: { type: "string", minLength: 1, maxLength: 500 },
                description: {
                  type: ["string", "null"],
                  maxLength: 10000,
                },
                course_name: {
                  type: ["string", "null"],
                  maxLength: 500,
                },
                course_color: {
                  type: ["string", "null"],
                  maxLength: 500,
                },
                due_at: {
                  type: ["string", "null"],
                  format: "date-time",
                },
                estimated_hours: {
                  type: ["number", "null"],
                  minimum: 0,
                },
              },
            },
          },
        },
      },
      responses: {
        "201": { description: "Created assignment" },
        "400": { description: "Validation failed" },
        "401": { description: "Unauthorized" },
      },
    },
  },
  "/api/calendar/token": {
    get: {
      summary: "Read private iCal subscription token",
      description:
        "Requires a signed-in session. Treat this token as private because it grants calendar feed access.",
      responses: {
        "200": { description: "Current calendar export token" },
        "401": { description: "Unauthorized" },
      },
    },
    post: {
      summary: "Rotate private iCal subscription token",
      description:
        "Requires a signed-in session and explicit human confirmation because old calendar URLs stop working.",
      responses: {
        "200": { description: "New calendar export token" },
        "401": { description: "Unauthorized" },
      },
    },
  },
  "/api/mcp/canvas": {
    post: {
      summary: "Internal Canvas MCP bridge",
      description:
        "Internal streamable HTTP MCP endpoint for Canvas tools. Requires an internal bearer token minted by OghmaNotes; it is not a public end-user MCP endpoint.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: { type: "object" },
          },
        },
      },
      responses: {
        "200": { description: "MCP JSON response" },
        "401": { description: "Missing or invalid internal MCP token" },
        "403": { description: "Canvas account not connected" },
        "413": { description: "Request body too large" },
        "500": { description: "Canvas MCP request failed" },
      },
    },
  },
});
