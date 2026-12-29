# canvas-mcp

> Status: Experimental standalone server; OghmaNotes itself only imports the tool arrays
>
> Audience: Maintainers and operators integrating Canvas LMS with MCP clients
>
> Last verified: 2026-10-06 against the registered tool arrays and server entry

`canvas-mcp` is a TypeScript Streamable HTTP MCP server over the Canvas LMS
REST API. It exposes 128 registered tools across 15 domains.

OghmaNotes does not deploy this server. The app imports `src/tools` and
`src/canvas/client.ts` and serves a filtered, confirmation-gated student
profile from `/api/mcp/canvas` (see `src/lib/canvas/mcp.ts` in the app).

**All 128 tools are registered by default.** The surface includes reads,
self-state updates, creates, grading, messaging, and destructive
educator/admin operations. Canvas permissions limit what a token can do, but
they do not replace caller authentication, least privilege, human
confirmation, or agent policy.

Read [the tool manifest](TOOL_MANIFEST.md) before connecting any model.

## Security Boundary

This server is suitable only for a trusted local environment or behind an
authenticated, authorized proxy that controls who can call it and which Canvas
domains/tokens they may use.

The server itself does **not** provide:

- per-caller authentication;
- OAuth or user identity;
- per-tool authorization or feature flags;
- human-confirmation prompts;
- audit logging;
- tenant isolation beyond selecting credentials for one request.

`CANVAS_MCP_AUTH_TOKEN` is one token shared by all callers. When it is set, every
`POST` must send it, but it does not show who the caller is. Canvas access is
separate and comes from the Canvas token used for the request. Callers who send
no `X-Canvas-Token` get the server's `CANVAS_API_TOKEN` for its configured
domain, if one is set, so they all have the same Canvas access.

Do not expose the server directly to the public Internet. Do not treat a
student token as proof that an arbitrary caller is the student. Instructor and
admin tokens have a much larger blast radius.

Use a least-privileged Canvas token, narrow the registered tools in code, and
put the service behind a trusted boundary before connecting an agent.

## Tool Surface

The registered domains are:

- courses;
- assignments;
- submissions;
- grades;
- modules;
- pages;
- calendar and planner;
- announcements;
- discussions;
- files and folders;
- conversations/messages;
- notifications/activity;
- profile/settings;
- quizzes;
- rubrics.

The manifest separates primarily read-oriented tools from mutating or
elevated-permission tools for review. That grouping is descriptive only:
both groups are live in `tools/list`.

Notable limitations:

- there is no file upload tool. Canvas upload is a multi-step multipart
  handshake that one bounded call cannot complete.
- `canvas_submit_assignment` only accepts `online_text_entry` and
  `online_url`; file and media submissions fail validation.
- list tools stop after 20 pages of 100 items.

Pre-authenticated download URLs are credentials until they expire. Do not log
or expose them unnecessarily.

## Requirements

- Node.js 22 or newer to run the server. Building it from this repository needs
  `^24.15.0` or `>=26.0.0`, the range in the root `package.json`
- npm
- a Canvas user API token and Canvas host for local single-user use, or a
  trusted proxy that supplies them per request

## Local Trusted Use

The native server listens on `127.0.0.1` by default, so other machines can't
connect to it directly. Any local process still can, and the server accepts any
caller unless `CANVAS_MCP_AUTH_TOKEN` is set. It refuses to start on a
non-loopback `CANVAS_MCP_HOST` without that token. If you do use one, add
firewall rules that prevent untrusted access.

The build and type check use the compiler installed at the repository root, which
also has the server's dependencies. For an isolated native run, start from the
repository root:

```bash
npm ci
cd src/lib/canvas-mcp
cp .env.example .env
# Fill CANVAS_API_TOKEN and CANVAS_DOMAIN in the ignored .env file.
chmod 600 .env
npm run build
node --env-file=.env dist/index.js
```

For a production build:

```bash
npm run build
npm start
```

`GET /health` returns `{"ok":true}`. MCP Streamable HTTP `POST` traffic is
handled at the root path on port `3001` by default. The server is stateless:
each request gets a fresh MCP server and transport, there is no session or SSE
stream, and other methods return `405`.

Example local client configuration:

```json
{
  "mcpServers": {
    "canvas": {
      "type": "http",
      "url": "http://127.0.0.1:3001"
    }
  }
}
```

Keep the service on a trusted interface/network unless a proper proxy boundary
has been added.

## Environment

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `CANVAS_API_TOKEN` | No | None | Fallback Canvas token when the request has no `X-Canvas-Token` |
| `CANVAS_DOMAIN` | No | None | Fallback Canvas host, without a scheme |
| `CANVAS_MCP_HOST` | No | `127.0.0.1` | Listen address. A container must use `0.0.0.0` or the published port is refused |
| `CANVAS_MCP_AUTH_TOKEN` | When the host is not loopback | None | Bearer required on every `POST` if `CANVAS_MCP_HOST` is not loopback |
| `PORT` | No | `3001` | HTTP listen port |
| `LOG_LEVEL` | No | `info` | Parsed log level: `debug`, `info`, `warn`, or `error` |

If neither the request nor the environment supplies a domain, the server returns
`400`. If there is a domain but no token to use with it, the server returns
`401`. Both happen before any Canvas request.

## Credential Modes

### Environment fallback

Set `CANVAS_API_TOKEN` and `CANVAS_DOMAIN` for a personal or single-user
trusted deployment. Store the token in an ignored env file or deployment
secret, never in the image or repository.

### Per-request headers

Requests may supply:

- `X-Canvas-Token`;
- `X-Canvas-Domain`.

The token is held in memory for the request. The domain must be a plain host
name; a leading `https://` is stripped, and paths, ports, credentials and raw
IPs are rejected. The environment token is
only used for the environment domain: a request that names another domain
without its own `X-Canvas-Token` gets `401`, so the server's token is never
sent to a caller-chosen host.

This is a credential-passthrough mechanism, **not multi-tenant
authentication**. On loopback the server accepts any caller
unless `CANVAS_MCP_AUTH_TOKEN` is set, and a caller
with their own token can still point it at any public host name. A non-loopback
bind requires `Authorization: Bearer` matching `CANVAS_MCP_AUTH_TOKEN`. Use it only when a trusted upstream service has already authenticated
the user, authorized the Canvas account, constrained the destination, and
protected the headers in transit.

## Request Flow

1. `src/index.ts` loads config and listens; `src/server.ts` handles requests.
2. `/health` answers directly; anything other than `POST` gets `405`.
3. Token and domain are resolved from headers, then environment fallbacks.
4. A request-scoped `CanvasClient`, MCP server and transport are created and
   closed when the response ends.
5. The tool's Zod schema validates arguments before the handler runs.
6. The handler calls Canvas and returns JSON as MCP text content.
7. Canvas failures become MCP error results with status/message context.

Reads that fail with a 5xx are retried once. Writes are never retried, since
Canvas may have applied them. There is no response cache, queue, or MCP
session state.

## Docker

From this directory:

```bash
docker build -t canvas-mcp .
docker run --rm -p 127.0.0.1:3001:3001 \
  --env-file .env \
  -e CANVAS_MCP_HOST=0.0.0.0 \
  -e CANVAS_MCP_AUTH_TOKEN \
  canvas-mcp
```

The image uses a two-stage build, a distroless Node 22 runtime, and a non-root
user. The published port stays on the host loopback. Inside the container the
process has to listen on all interfaces, and that bind is refused unless
`CANVAS_MCP_AUTH_TOKEN` is set. Send it as `Authorization: Bearer <token>`.

## Deployment

The target deployment is a long-lived Node process or container behind a
trusted network/proxy boundary. The process handles `SIGTERM`/`SIGINT` for
graceful shutdown.

The code calls `http.listen()` and does not export a Lambda/function handler.
Stateless MCP transport does not by itself make this package deployable on a
function platform; an explicit adapter and lifecycle tests would be required.

Any remote deployment must add, outside or inside this package:

- TLS;
- caller authentication;
- authorization and domain constraints;
- rate limits and request-size limits;
- structured audit logs with credential redaction;
- explicit confirmation for state-changing tools;
- monitoring and incident response.

## Narrowing Tools

There is no runtime tool allowlist. To create a narrower build:

1. remove unwanted tool objects from `src/tools/<domain>.ts`;
2. update tests and `TOOL_MANIFEST.md`;
3. run the full package verification;
4. rebuild and inspect `tools/list`;
5. review the resulting token permissions and agent policy.

Removing destructive tools in code is preferable to relying only on prompting.

## Verification

Local verification:

```bash
npm test
npm run typecheck
npm run build
```

`npm run verify-tools` (after `npm run build`) is a representative,
read-focused live smoke script, not exhaustive verification of all 128 tools.
It skips the self-state tools and redacts `verifier`/token query parameters
from previews, but it still prints real course data, so only run it against a
test account and keep the output private.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Every tool change must update code,
tests, and the manifest together. Changes to mutating tools also require a
security and confirmation-boundary review.

## Provenance and License

The package was synthesized from multiple open-source Canvas MCP projects.
[ATTRIBUTION.md](ATTRIBUTION.md) records known influences and unresolved
license-label questions. Verify upstream licenses at the relevant revisions
before redistributing derived code.

The local license text is in [LICENSE](LICENSE). The package is not affiliated
with or endorsed by Instructure.

## Disclaimer

Any connected client can call every registered tool. A privileged Canvas token
can allow an agent to alter courses, assignments, grades, messages, files, or
accounts. Canvas may log calls, but that does not make changes reversible.

You are responsible for deployment security, token scope, tool selection,
human confirmation, and the actions of connected clients.
