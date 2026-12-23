/** public pages, machine-readable files, registration and sign-in. built fresh each time because the document decorates it in place */
export const discoveryPaths = () => ({
  "/info": {
    get: {
      summary: "Compact human and agent-readable product profile",
      description:
        "Returns HTML by default. Returns compact Markdown when Accept includes text/markdown or when format=md is supplied.",
      parameters: [
        {
          name: "format",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["md", "markdown"] },
        },
      ],
      responses: {
        "200": {
          description: "Compact profile as HTML or Markdown",
          content: {
            "text/html": { schema: { type: "string" } },
            "text/markdown": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/info.md": {
    get: {
      summary: "Compact Markdown product and agent factsheet",
      responses: {
        "200": {
          description: "Compact Markdown profile",
          content: {
            "text/markdown": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/ai": {
    get: {
      summary: "Human and agent-readable AI profile",
      description:
        "Returns HTML by default. Returns Markdown when Accept includes text/markdown or when format=md is supplied.",
      parameters: [
        {
          name: "format",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["md", "markdown"] },
        },
      ],
      responses: {
        "200": {
          description: "AI profile as HTML or Markdown",
          content: {
            "text/html": { schema: { type: "string" } },
            "text/markdown": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/ai.md": {
    get: {
      summary: "Canonical Markdown AI and agent profile",
      responses: {
        "200": {
          description: "Markdown profile",
          content: {
            "text/markdown": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/llms.txt": {
    get: {
      summary: "Compact LLM index",
      responses: {
        "200": {
          description: "Compact plain-text profile",
          content: {
            "text/plain": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/llms-full.txt": {
    get: {
      summary: "Full plain-text agent profile",
      responses: {
        "200": {
          description: "Full plain-text profile",
          content: {
            "text/plain": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/agents.md": {
    get: {
      summary: "Full Markdown agent action guide",
      responses: {
        "200": {
          description: "Full Markdown profile with action guidance",
          content: {
            "text/markdown": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/faq.md": {
    get: {
      summary: "FAQ-only Markdown",
      responses: {
        "200": {
          description: "Markdown FAQ",
          content: {
            "text/markdown": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/pricing.md": {
    get: {
      summary: "Pricing-only Markdown",
      responses: {
        "200": {
          description: "Markdown pricing summary",
          content: {
            "text/markdown": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/auth.md": {
    get: {
      summary: "auth.md new-user registration instructions",
      description:
        "Agent registration instructions. This v1 flow never issues an API credential or private-data access.",
      responses: {
        "200": {
          description: "auth.md instructions",
          content: { "text/markdown": { schema: { type: "string" } } },
        },
      },
    },
  },
  "/agent/identity": {
    post: {
      summary: "Start an agent-initiated new-user registration",
      description:
        "Creates a 15-minute claim for an email that does not already have an OghmaNotes account. The user completes it in the browser with matching verified Google/GitHub OAuth, or a password plus email verification. No access token is issued.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["type", "login_hint"],
              properties: {
                type: { type: "string", enum: ["service_auth"] },
                login_hint: { type: "string", format: "email", maxLength: 255 },
              },
            },
          },
        },
      },
      responses: {
        "201": { description: "Claim URI and user code returned" },
        "400": { description: "Invalid registration request" },
        "409": { description: "A claim for this email is already pending" },
        "429": { description: "Rate limited" },
      },
    },
  },
  "/agent/identity/claim": {
    post: {
      summary: "Poll an agent registration claim",
      description:
        "Reports pending, registered, or verified status. Poll at most every 30 seconds; the limit is per IP address. It never returns an API credential.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["claim_token"],
              properties: { claim_token: { type: "string", minLength: 64, maxLength: 64 } },
            },
          },
        },
      },
      responses: {
        "200": { description: "Current claim status" },
        "400": { description: "Invalid or expired claim" },
        "429": { description: "Rate limited" },
      },
    },
  },
  "/agent/identity/claim/complete": {
    post: {
      summary: "Complete an agent registration claim with OAuth",
      description:
        "Requires an Auth.js browser session whose provider-verified email matches the new-user claim. It never returns an API credential.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["claim_token", "user_code"],
              properties: {
                claim_token: { type: "string", minLength: 64, maxLength: 64 },
                user_code: { type: "string", pattern: "^[0-9]{6}$" },
              },
            },
          },
        },
      },
      responses: {
        "200": { description: "Registration verified" },
        "400": { description: "Mismatched or expired claim" },
        "401": { description: "OAuth browser session required" },
        "429": { description: "Rate limited" },
      },
    },
  },
  "/agent-sitemap.xml": {
    get: {
      summary: "Sitemap for machine-readable resources",
      responses: {
        "200": {
          description: "XML sitemap for agent and LLM resources",
          content: {
            "application/xml": { schema: { type: "string" } },
          },
        },
      },
    },
  },
  "/agent-api.json": {
    get: {
      summary: "Structured agent API document",
      description:
        "OpenAPI-style endpoint guide for agents helping users navigate and operate OghmaNotes.",
      responses: {
        "200": {
          description: "Structured API document",
          content: {
            "application/json": { schema: { type: "object" } },
          },
        },
      },
    },
  },
  "/openapi.json": {
    get: {
      summary: "Standard OpenAPI alias",
      description:
        "Same structured endpoint guide as /agent-api.json, exposed under a conventional OpenAPI URL.",
      responses: {
        "200": {
          description: "Structured API document",
          content: {
            "application/json": { schema: { type: "object" } },
          },
        },
      },
    },
  },
  "/api/auth/register": {
    post: {
      summary: "Create a user account",
      description:
        "Creates an account and requires email verification. Agents should prefer the browser-visible registration flow and must not store user passwords.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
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
            },
          },
        },
      },
      responses: {
        "201": {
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
        "400": { description: "Validation failed" },
        "429": { description: "Rate limited" },
      },
    },
  },
  "/api/auth/login": {
    post: {
      summary: "Create an authenticated session",
      description:
        "Signs in a verified user and sets session cookies. Agents should use a user-controlled browser session rather than requesting credentials in chat.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["email", "password"],
              properties: {
                email: { type: "string", format: "email", maxLength: 255 },
                password: { type: "string", minLength: 1, maxLength: 128 },
                rememberMe: { type: "boolean" },
              },
            },
          },
        },
      },
      responses: {
        "200": { description: "Authenticated session created" },
        "401": { description: "Invalid email or password" },
        "403": {
          description: "Email verification required or inactive account",
        },
        "429": { description: "Rate limited or account temporarily locked" },
      },
    },
  },
});
