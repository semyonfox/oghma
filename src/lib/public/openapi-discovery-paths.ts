import { answers, fileAnswers, jsonBody, query } from "./openapi-parts";

/** public pages, machine-readable files, registration and sign-in. built fresh each time because the document decorates it in place */
export const discoveryPaths = () => ({
  "/info": {
    get: {
      summary: "Compact human and agent-readable product profile",
      description:
        "Returns HTML by default. Returns compact Markdown when Accept includes text/markdown or when format=md is supplied.",
      parameters: [
        query("format", { type: "string", enum: ["md", "markdown"] }),
      ],
      responses: fileAnswers(
        "Compact profile as HTML or Markdown",
        "text/html",
        "text/markdown",
      ),
    },
  },
  "/info.md": {
    get: {
      summary: "Compact Markdown product and agent factsheet",
      responses: fileAnswers("Compact Markdown profile", "text/markdown"),
    },
  },
  "/ai": {
    get: {
      summary: "Human and agent-readable AI profile",
      description:
        "Returns HTML by default. Returns Markdown when Accept includes text/markdown or when format=md is supplied.",
      parameters: [
        query("format", { type: "string", enum: ["md", "markdown"] }),
      ],
      responses: fileAnswers(
        "AI profile as HTML or Markdown",
        "text/html",
        "text/markdown",
      ),
    },
  },
  "/ai.md": {
    get: {
      summary: "Canonical Markdown AI and agent profile",
      responses: fileAnswers("Markdown profile", "text/markdown"),
    },
  },
  "/llms.txt": {
    get: {
      summary: "Compact LLM index",
      responses: fileAnswers("Compact plain-text profile", "text/plain"),
    },
  },
  "/llms-full.txt": {
    get: {
      summary: "Full plain-text agent profile",
      responses: fileAnswers("Full plain-text profile", "text/plain"),
    },
  },
  "/agents.md": {
    get: {
      summary: "Full Markdown agent action guide",
      responses: fileAnswers(
        "Full Markdown profile with action guidance",
        "text/markdown",
      ),
    },
  },
  "/faq.md": {
    get: {
      summary: "FAQ-only Markdown",
      responses: fileAnswers("Markdown FAQ", "text/markdown"),
    },
  },
  "/pricing.md": {
    get: {
      summary: "Pricing-only Markdown",
      responses: fileAnswers("Markdown pricing summary", "text/markdown"),
    },
  },
  "/auth.md": {
    get: {
      summary: "auth.md new-user registration instructions",
      description:
        "Agent registration instructions. This v1 flow never issues an API credential or private-data access.",
      responses: fileAnswers("auth.md instructions", "text/markdown"),
    },
  },
  "/agent/identity": {
    post: {
      summary: "Start an agent-initiated new-user registration",
      description:
        "Creates a 15-minute claim for an email that does not already have an OghmaNotes account. The user completes it in the browser with matching verified Google/GitHub OAuth, or a password plus email verification. No access token is issued.",
      requestBody: jsonBody({
        required: ["type", "login_hint"],
        properties: {
          type: { type: "string", enum: ["service_auth"] },
          login_hint: { type: "string", format: "email", maxLength: 255 },
        },
      }),
      responses: answers({
        201: "Claim URI and user code returned",
        400: "Invalid registration request",
        409: "A claim for this email is already pending",
        429: "Rate limited",
      }),
    },
  },
  "/agent/identity/claim": {
    post: {
      summary: "Poll an agent registration claim",
      description:
        "Reports pending, registered, or verified status. Poll at most every 30 seconds; the limit is per IP address. It never returns an API credential.",
      requestBody: jsonBody({
        required: ["claim_token"],
        properties: {
          claim_token: { type: "string", minLength: 64, maxLength: 64 },
        },
      }),
      responses: answers({
        200: "Current claim status",
        400: "Invalid or expired claim",
        429: "Rate limited",
      }),
    },
  },
  "/agent/identity/claim/complete": {
    post: {
      summary: "Complete an agent registration claim with OAuth",
      description:
        "Requires an Auth.js browser session whose provider-verified email matches the new-user claim. It never returns an API credential.",
      requestBody: jsonBody({
        required: ["claim_token", "user_code"],
        properties: {
          claim_token: { type: "string", minLength: 64, maxLength: 64 },
          user_code: { type: "string", pattern: "^[0-9]{6}$" },
        },
      }),
      responses: answers({
        200: "Registration verified",
        400: "Mismatched or expired claim",
        401: "OAuth browser session required",
        429: "Rate limited",
      }),
    },
  },
  "/agent-sitemap.xml": {
    get: {
      summary: "Sitemap for machine-readable resources",
      responses: fileAnswers(
        "XML sitemap for agent and LLM resources",
        "application/xml",
      ),
    },
  },
  "/agent-api.json": {
    get: {
      summary: "Structured agent API document",
      description:
        "OpenAPI-style endpoint guide for agents helping users navigate and operate OghmaNotes.",
      responses: fileAnswers("Structured API document", "application/json"),
    },
  },
  "/openapi.json": {
    get: {
      summary: "Standard OpenAPI alias",
      description:
        "Same structured endpoint guide as /agent-api.json, exposed under a conventional OpenAPI URL.",
      responses: fileAnswers("Structured API document", "application/json"),
    },
  },
  "/api/auth/register": {
    post: {
      summary: "Create a user account",
      description:
        "Creates an account and requires email verification. Agents should prefer the browser-visible registration flow and must not store user passwords.",
      requestBody: jsonBody({
        required: ["email", "password"],
        properties: {
          email: { type: "string", format: "email", maxLength: 255 },
          password: {
            type: "string",
            minLength: 8,
            maxLength: 128,
            description:
              "Must contain an uppercase letter, a lowercase letter, and a number.",
          },
          agentClaimToken: {
            type: "string",
            minLength: 64,
            maxLength: 64,
            description:
              "Completes an /agent/identity claim. Send together with agentUserCode.",
          },
          agentUserCode: { type: "string", pattern: "^[0-9]{6}$" },
        },
      }),
      responses: {
        201: {
          description: "Account created; email verification required",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  success: { type: "boolean" },
                  requiresVerification: { type: "boolean" },
                  message: { type: "string" },
                },
              },
            },
          },
        },
        ...answers({ 400: "Validation failed", 429: "Rate limited" }),
      },
    },
  },
  "/api/auth/login": {
    post: {
      summary: "Create an authenticated session",
      description:
        "Signs in a verified user and sets session cookies. Agents should use a user-controlled browser session rather than requesting credentials in chat.",
      requestBody: jsonBody({
        required: ["email", "password"],
        properties: {
          email: { type: "string", format: "email", maxLength: 255 },
          password: { type: "string", minLength: 1, maxLength: 128 },
          rememberMe: { type: "boolean" },
        },
      }),
      responses: answers({
        200: "Authenticated session created",
        401: "Invalid email or password",
        403: "Email verification required or inactive account",
        429: "Rate limited or account temporarily locked",
      }),
    },
  },
});
