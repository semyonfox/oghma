// the public OpenAPI description served at /openapi.json and /agent-api.json
import { getBaseUrl } from "./agent-content";
import { courseworkPaths } from "./openapi-coursework-paths";
import { discoveryPaths } from "./openapi-discovery-paths";
import { studyPaths } from "./openapi-study-paths";

const HTTP_METHODS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "head",
]);

// every non-GET session operation also needs confirmation; see decorate below
const REGISTRATION_OPERATIONS = new Set([
  "post /api/auth/register",
  "post /agent/identity",
]);

const TAG_BY_PREFIX: ReadonlyArray<readonly [string, string]> = [
  ["/agent/identity", "Auth"],
  ["/api/auth", "Auth"],
  ["/api/notes", "Notes"],
  ["/api/search", "Search"],
  ["/api/global-search", "Search"],
  ["/api/chat", "Chat"],
  ["/api/tree", "Notes"],
  ["/api/canvas", "Canvas"],
  ["/api/assignments", "Assignments"],
  ["/api/calendar", "Calendar"],
  ["/api/mcp", "MCP"],
  ["/contact", "Contact"],
];

interface OpenApiOperation {
  operationId?: string;
  tags?: string[];
  security?: Array<Record<string, unknown[]>>;
  [key: string]: unknown;
}

interface AgentOpenApiDocument {
  paths: Record<string, Record<string, OpenApiOperation>>;
  tags?: Array<{ name: string; description: string }>;
  components?: Record<string, unknown>;
  [key: string]: unknown;
}

function wordsFromPath(path: string): string[] {
  return path
    .replace(/[{}]/g, "")
    .split(/[/.:-]+/)
    .filter(Boolean)
    .filter((part) => part !== "api")
    .map((part) => part.replace(/[^a-zA-Z0-9]/g, ""));
}

function toOperationId(method: string, path: string): string {
  const parts = wordsFromPath(path);
  return [
    method,
    ...parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1)),
  ].join("");
}

function inferTags(path: string): string[] {
  const match = TAG_BY_PREFIX.find(([prefix]) => path.startsWith(prefix));
  return [match?.[1] ?? "Discovery"];
}

function isSessionOperation(path: string): boolean {
  return (
    path.startsWith("/api/") &&
    !path.startsWith("/api/auth/") &&
    path !== "/api/mcp/canvas"
  );
}

function decorateAgentOpenApiDocument(
  document: AgentOpenApiDocument,
): AgentOpenApiDocument {
  document.tags = [
    {
      name: "Discovery",
      description: "Public discovery and AI-readable resources.",
    },
    {
      name: "Auth",
      description: "Account creation and browser-session authentication.",
    },
    { name: "Notes", description: "Authenticated note and tree operations." },
    {
      name: "Search",
      description: "Authenticated keyword, semantic, and global search.",
    },
    {
      name: "Chat",
      description: "Authenticated cited study chat over private material.",
    },
    {
      name: "Canvas",
      description:
        "Authenticated Canvas connection, sync, and import status.",
    },
    {
      name: "Assignments",
      description: "Authenticated coursework and manual assignment operations.",
    },
    {
      name: "Calendar",
      description:
        "Authenticated private iCal subscription token operations.",
    },
    { name: "MCP", description: "Internal MCP bridge endpoints." },
    { name: "Contact", description: "Public contact routes." },
  ];
  document.components = {
    ...document.components,
    securitySchemes: {
      sessionCookie: {
        type: "apiKey",
        in: "cookie",
        name: "session",
        description:
          "Authenticated browser session cookie. Auth.js session cookies may also be accepted by the app.",
      },
      internalMcpBearer: {
        type: "http",
        scheme: "bearer",
        description:
          "Internal bearer token minted by OghmaNotes for the Canvas MCP bridge.",
      },
    },
  };

  for (const [path, pathItem] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(method)) continue;

      const key = `${method} ${path}`;
      operation.operationId ??= toOperationId(method, path);
      operation.tags ??= inferTags(path);
      operation["x-agent-guidance"] ??=
        "Prefer the browser-visible UI for credentials. Ask for explicit human confirmation before sensitive writes or private-data actions.";

      if (isSessionOperation(path)) {
        operation.security ??= [{ sessionCookie: [] }];
      }
      if (path === "/api/mcp/canvas") {
        operation.security ??= [{ internalMcpBearer: [] }];
        operation["x-internal-only"] = true;
      }
      // derived from the route shape so a newly documented method cannot
      // silently miss its flags
      const sessionOperation = isSessionOperation(path);
      if (
        REGISTRATION_OPERATIONS.has(key) ||
        (sessionOperation && method !== "get")
      ) {
        operation["x-human-confirmation-required"] = true;
      }
      if (sessionOperation || path === "/api/mcp/canvas") {
        operation["x-private-data"] = true;
      }
    }
  }

  return document;
}

export function buildAgentOpenApiJson(
  baseUrl = getBaseUrl(),
): AgentOpenApiDocument {
  const document = {
    openapi: "3.1.0",
    info: {
      title: "OghmaNotes Agent Action Guide",
      version: "2026-07-20",
      summary:
        "Structured public and authenticated action contracts for agents helping humans use OghmaNotes.",
      description:
        "Agents must obtain explicit human confirmation before registering accounts, submitting contact forms, sending messages, importing data, or querying authenticated study material.",
      contact: {
        email: "contact@oghmanotes.ie",
        url: `${baseUrl}/contact`,
      },
    },
    servers: [{ url: baseUrl }],
    externalDocs: {
      description: "Canonical Markdown agent profile",
      url: `${baseUrl}/ai.md`,
    },
    paths: {
      ...discoveryPaths(),
      ...studyPaths(),
      ...courseworkPaths(),
      "/contact": {
        get: {
          summary: "Contact form for beta, support, billing, and pilots",
          description:
            "There is no first-party public contact POST API documented for agents. Agents should use the visible form with confirmation or draft an email to contact@oghmanotes.ie.",
          responses: {
            "200": {
              description: "Contact page",
              content: {
                "text/html": { schema: { type: "string" } },
              },
            },
          },
        },
      },
    },
  };

  return decorateAgentOpenApiDocument(document);
}
