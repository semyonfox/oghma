import { answers, jsonBody, query, sessionAnswers } from "./openapi-parts";

/** Canvas, assignments, the calendar feed and the internal MCP bridge. built fresh each time because the document decorates it in place */
export const courseworkPaths = () => ({
  "/api/canvas/connect": {
    get: {
      summary: "Read Canvas connection state and visible courses",
      description:
        "Requires a signed-in session. Responses are no-store because they reflect private Canvas state.",
      responses: sessionAnswers({ 200: "Canvas connection state" }),
    },
    post: {
      summary: "Connect Canvas",
      description:
        "Requires a signed-in session. Agents must not ask users to paste Canvas tokens into chat; prefer the browser-visible settings flow.",
      requestBody: jsonBody({
        required: ["domain", "token"],
        properties: {
          domain: {
            type: "string",
            description:
              "Canvas host or HTTPS URL, for example universityofgalway.instructure.com. Ports and credentials are rejected.",
          },
          token: { type: "string", maxLength: 4096 },
        },
      }),
      responses: sessionAnswers({
        200: "Canvas connected",
        400: "Invalid token or domain",
        429: "Rate limited",
      }),
    },
    delete: {
      summary: "Disconnect Canvas",
      description:
        "Requires a signed-in session and explicit human confirmation.",
      responses: sessionAnswers({ 200: "Canvas disconnected" }),
    },
  },
  "/api/canvas/sync": {
    get: {
      summary: "Check Canvas sync availability",
      responses: sessionAnswers({
        200: "Sync availability and active job state",
      }),
    },
    post: {
      summary: "Queue a Canvas sync job",
      description:
        "Requires a signed-in session and explicit human confirmation because it imports private course material.",
      responses: sessionAnswers({
        200: "Queued job or reason sync was unavailable",
      }),
    },
  },
  "/api/canvas/status": {
    get: {
      summary: "Read Canvas import progress",
      responses: sessionAnswers({
        200: "Active job, progress, issues, and recent logs",
      }),
    },
  },
  "/api/assignments": {
    get: {
      summary: "List assignments",
      description:
        "Requires a signed-in session. Supports status, course, archive, and time-window filters.",
      parameters: [
        query("status"),
        query("course"),
        query("all", { type: "string", enum: ["1"] }),
        query("includeArchived", { type: "string", enum: ["1"] }),
        query("windowDays", { type: "integer", minimum: 1, maximum: 730 }),
      ],
      responses: sessionAnswers({ 200: "Assignments" }),
    },
    post: {
      summary: "Create a manual assignment",
      description:
        "Requires a signed-in session and explicit human confirmation.",
      requestBody: jsonBody({
        required: ["title"],
        additionalProperties: false,
        properties: {
          title: { type: "string", minLength: 1, maxLength: 500 },
          description: { type: ["string", "null"], maxLength: 10000 },
          course_name: { type: ["string", "null"], maxLength: 500 },
          course_color: { type: ["string", "null"], maxLength: 500 },
          due_at: { type: ["string", "null"], format: "date-time" },
          estimated_hours: { type: ["number", "null"], minimum: 0 },
        },
      }),
      responses: sessionAnswers({
        201: "Created assignment",
        400: "Validation failed",
      }),
    },
  },
  "/api/calendar/token": {
    get: {
      summary: "Read private iCal subscription token",
      description:
        "Requires a signed-in session. Treat this token as private because it grants calendar feed access.",
      responses: sessionAnswers({ 200: "Current calendar export token" }),
    },
    post: {
      summary: "Rotate private iCal subscription token",
      description:
        "Requires a signed-in session and explicit human confirmation because old calendar URLs stop working.",
      responses: sessionAnswers({ 200: "New calendar export token" }),
    },
  },
  "/api/mcp/canvas": {
    post: {
      summary: "Internal Canvas MCP bridge",
      description:
        "Internal streamable HTTP MCP endpoint for Canvas tools. Requires an internal bearer token minted by OghmaNotes; it is not a public end-user MCP endpoint.",
      requestBody: jsonBody(),
      responses: answers({
        200: "MCP JSON response",
        401: "Missing or invalid internal MCP token",
        403: "Canvas account not connected",
        413: "Request body too large",
        500: "Canvas MCP request failed",
      }),
    },
  },
});
