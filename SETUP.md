# Local setup

> **Status:** Current developer guide
> **Last reviewed:** 2026-10-16
> **Source of truth for:** Running OghmaNotes locally

Use `npm` for every package and script command.

## Requirements

- Node.js `^24.15.0` or `>=26.0.0` (see `engines` in `package.json`)
- npm
- Docker with Compose support

## Recommended: disposable mock environment

This path starts PostgreSQL, Redis, Qdrant, RustFS, Mailpit, and a deterministic fake AI provider. It uses synthetic data and does not need production credentials.

```bash
npm ci
cp .env.mock.example .env.mock
npm run mock:up
npm run mock:seed
npm run dev:mock
```

Streamed chat runs in the background worker. Start the worker with the same
mock configuration in a second terminal before testing chat or any other
queued job:

```bash
node --experimental-strip-types scripts/dev/run-mock.ts npm run worker

# Third terminal, while the worker is running
node --experimental-strip-types scripts/dev/run-mock.ts npm run worker:healthcheck
```

Open `http://127.0.0.1:3311/login`. In a linked Git worktree, replace 3311
with the port printed by Next.js. Sign in with:

- Email: `student.e2e@example.com`
- Password: `E2ePassword123!`

The seed includes a sample paper and Markdown note. Keyword search works normally; the fake embedding provider returns a constant vector, so semantic-result ordering is intentionally not representative.

When finished, stop the services and delete their disposable volumes:

```bash
npm run mock:down
```

## Develop against your own services

Copy the committed template, then provide services you control:

```bash
cp .env.example .env.local
npm run dev
```

The app runs at `http://localhost:3000`. `.env.example` is the key inventory; keep real values only in ignored environment files or a secret store.

At minimum, configure these groups for the features you exercise:

| Area | Configuration |
|---|---|
| Database | `DATABASE_URL`; use `MIGRATION_DATABASE_URL` only for migrations |
| Vector search | `QDRANT_URL`, `QDRANT_COLLECTION`, and `QDRANT_API_KEY` when required by the provider |
| Object storage | `STORAGE_*` endpoint, bucket, region, credentials, and path-style settings |
| Authentication | App/auth signing secrets, encryption secret, and any enabled OAuth provider |
| Queues | Redis/BullMQ settings for the local worker, or the explicitly selected queue provider |
| AI | LLM, embedding, and optional OCR/Marker provider settings |
| Email | Cloudflare Email Sending account/token/from-address settings when testing real mail |

Numeric settings (`DB_*` pool and timeout values, `UPLOAD_MAX_FILE_SIZE`, `CANVAS_POLL_INTERVAL_MS`) must be positive integers. An empty value means the default; anything else, such as `100MB`, stops startup with the variable's name.

Start the background worker in a second terminal when testing streamed chat,
imports, or vault jobs.
The worker does not load `.env.local` itself, so load the same configuration as
the app first:

```bash
set -a
. ./.env.local
set +a
npm run worker
```

## Common commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the normal development server |
| `npm run dev:mock` | Start the app against `.env.mock` on the port shown by Next.js |
| `npm run worker` | Start the background worker |
| `npm run build` | Create a production build |
| `npm run start` | Run the production build |
| `npm run lint` | Run ESLint |
| `npm run lint:all` | Run the fast repository-wide quality gate |
| `npm run test:ci` | Run root and Canvas MCP Vitest suites once |
| `npm run test:integration` | Run integration tests against configured test services |
| `npm run e2e:smoke` | Run the Playwright smoke suite |
| `npm run migrate` | Apply migrations using the migration connection |

## Troubleshooting

- **Mock services are unhealthy:** run `node --experimental-strip-types scripts/e2e/run-with-env.ts docker compose -f docker-compose.e2e.yml ps` and inspect the failing service logs.
- **Imports never advance:** make sure `npm run worker` uses the same database, queue prefix, Redis, storage, and Qdrant configuration as the app.
- **Chat accepts a message but never answers:** verify that the worker is running with the same database, Redis, and `QUEUE_PREFIX` as the app, then run `npm run worker:healthcheck` in that environment.
- **Uploads fail:** verify that the bucket exists and that endpoint/path-style settings match the storage provider.
- **Search fails:** verify Qdrant connectivity and that the configured collection matches the environment.
- **Schema errors appear:** apply migrations with the intended migration connection; never point a migration command at an unverified database. `node --experimental-strip-types scripts/run-migration.ts --status` lists applied, pending and changed migrations. For a fresh local database, use the mock environment (`npm run mock:seed`); the old `standalone-migration` bootstrap is gone.

Deployment is intentionally out of scope here. See [infra/HOMELAB.md](infra/HOMELAB.md) for the running environment and [docs/operations/import-worker.md](docs/operations/import-worker.md) for workload-specific operations.
For suite scope and disposable-service safety, use [the testing workflow](docs/engineering/testing.md).
