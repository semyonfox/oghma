# Testing and verification

> **Status:** Active engineering workflow
>
> **Last verified:** 2026-10-16 against `package.json`, test configuration,
> GitHub Actions workflows and the e2e reset guard

Use this page to choose a check that proves the change you made. It describes
local verification; a CI run provides check evidence but does not by itself prove
that a branch requires the check.

## Fast checks

Run the smallest relevant test file while iterating:

```bash
npm run test -- --run src/__tests__/lib/uuid-validation.test.ts
```

For the fast web and Canvas MCP quality gate, run:

```bash
npm run lint:all
```

`lint:all` runs the comment check, ESLint, the repository layout test, the i18n
audit, TypeScript 7 checks for the app, Canvas MCP and exam-paper scripts, the root
Vitest suite (including TSX tests), the Canvas MCP Vitest suite and the
exam-paper script tests. All first-party web-app tests under `src/` are TypeScript/TSX.
ESLint rejects explicit `any`; parse untrusted data as `unknown` and narrow it
at the boundary instead. This command does not run the separate mobile app,
Python Marker tests, integration tests, or Playwright.

The i18n audit parses source syntax instead of guessing with regular
expressions. It proves that literal `t(...)` keys exist in the base catalog,
every locale has the same string-key shape, and interpolation variables agree.
Catalog values passed dynamically (for example blog content) are valid runtime
usage and are not mislabeled as unused. Linguistic quality still needs a
native-language review; it is not something a static script can establish.

## Mobile and Marker checks

The Android app has its own lockfile and Node contract tests. Install its
dependencies separately, then run its type check and tests:

```bash
npm ci --prefix apps/mobile
npm run mobile:check
```

The current Marker deployment unit tests cover the hosted-vision adapter and
the RunPod handler. They use fake Marker and RunPod modules plus a local HTTP
server, so they do not need a GPU, cloud credentials, or a running service.
The same command syntax-checks the active Python modules and RunPod shell
entrypoint.
Install their pinned test-only dependencies before running them:

```bash
python3 -m pip install --requirement infra/runpod-marker/requirements-test.txt
npm run test:marker
```

The retired AWS-era `infra/marker` pytest files are not part of this command
or CI. Benchmark harness tests remain an explicit manual check through
`npm run benchmark:marker:test`.

## Disposable-service checks

Integration and browser tests mutate their database and object-storage test
state. Use only the disposable services configured by `.env.e2e`; never point
these commands at a development or production environment.

```bash
cp .env.e2e.example .env.e2e
npm run e2e:services:up
npm run e2e:reset
npm run test:integration
```

For browser tests, keep the services up and run `npm run e2e:worker` in a
second terminal. Leave it running while you run the smoke suite in the first:

```bash
npm run e2e:smoke -- --workers=1
```

Stop the worker with Ctrl+C when finished. Run `npm run e2e:services:down` to
remove the services and their volumes, even if you skipped the browser tests.
The mock environment uses the same services, so resetting or removing them also
clears its data.

A linked git worktree gets its own ports, containers and data for these services
and the app, so several can run at once. The example env files keep the default
ports and `scripts/e2e/lib/env.ts` moves them. The main clone and CI are
unchanged.

`e2e:reset` intentionally clears the configured test database, flushes the
Redis DB on `REDIS_HOST` and recreates `QDRANT_COLLECTION`. Before wiping
anything it checks all three targets: the database must be a disposable test
database, and Redis and Qdrant must be local hosts. `E2E_ALLOW_NONLOCAL_DB_RESET=1`
is the single opt-in that allows non-local targets for all three, so a stray
shell export can't wipe the shared homelab Redis or Qdrant. The background
worker is required for streamed chat and other queued work. `e2e:worker` loads
the same `.env.e2e` files as Playwright, which keeps its database, Redis, queue
prefix, provider, and storage configuration identical to the app.
See the [chat runbook](../operations/chat.md) and
[import-worker runbook](../operations/import-worker.md).

## CI scope

CI is light on `dev` and full on release PRs into `main`. Updated 2026-11-12.

| Event          | Test | Build | Smoke E2E |
| -------------- | ---- | ----- | --------- |
| PR into `dev`  | yes  | yes   | no        |
| push to `dev`  | yes  | no    | no        |
| PR into `main` | yes  | yes   | yes       |
| push to `main` | yes  | yes   | no        |

The [test workflow](../../.github/workflows/test.yml) splits the root
Vitest suite over two runners, and the first also runs `npm run test:packages`
for the Canvas MCP and exam paper suites. `npm run test:ci` runs all of it on one
machine. The build workflow runs
ESLint, the i18n audit and `npm run build`. That script generates the route
types, runs `npm run typecheck` and then builds, so the images GitHub builds from
each push are type checked too. Dev pushes skip the build workflow because the
image build compiles the same tree before deploy.
The path-filtered mobile workflow installs the mobile lockfile and runs its
type check and Node contract tests. The path-filtered Marker workflow installs
only pinned Pydantic and Pillow dependencies, syntax-checks the active
entrypoints, then runs the credential-free adapter and RunPod handler tests.
Both run on PRs only.

`scripts/select-ci-checks.mjs` skips web tests, the i18n audit and the Next.js
build when changes only affect Markdown documentation, the native app or the
separate Marker Python service. Mobile changes retain root ESLint coverage.
Shared files, web code and unknown paths run every web check. Unavailable Git
comparisons also run every check, and renames include both the old and new
paths. Pushes to `main` and manual runs retain the full scope of their
workflows. Run the selector's Git fixture tests locally with
`node --test scripts/select-ci-checks.test.mjs`. The same step runs
`scripts/repo-layout.test.mjs` on every PR, including documentation-only ones. Superseded PR runs cancel
automatically.

Jenkins `oghma-dev` waits for `test` on the exact deployment commit and
`oghma-prod` waits for `build`. The `test` job always reports success or
failure, even when the selector skips its steps, because Jenkins rejects a
skipped check.

The [E2E workflow](../../.github/workflows/e2e.yml) runs integration contracts
and the Playwright smoke suite with disposable services and a real background
worker on PRs into `main`. A small selection job lets unrelated PRs skip
starting its databases, browser and worker. The nightly/manual `full` workflow
runs that isolated smoke/integration job alongside the extended scenarios
under `tests/e2e/full`. Run the smoke suite locally before merging risky work
into `dev`, since dev no longer runs it.

Keep tests focused on observable contracts: response/status behavior, durable
state, ownership, provider-boundary requests, or race/failure handling. Avoid
asserting incidental helper calls unless ordering or a transaction boundary is
the behavior being protected.

## Dependency update constraints

Verified 2026-09-15 against the npm registry and local checks:

- Keep NextAuth on its current v5 beta line. Its npm `latest` tag still points
  to v4, which would be a downgrade. Keep Node typings on the supported runtime
  line rather than admitting Node 26 APIs into code that runs on Node 24.
- Mobile uses Expo 58's recommended React, React Native, native modules and
  TypeScript versions. Run `npm exec -- expo install --check` from `apps/mobile`
  after updates. See the [Expo upgrade guide](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/).
- Vitest 5 requires Vite as a peer, so both test packages list Vite
  explicitly. Root installs resolve peers normally, without `legacy-peer-deps`.
- Vitest runs React Compiler over `src` (see `vitest.config.ts`), so component
  tests exercise the same memoisation as production builds.
- The root `lodash-es` override was added for a vulnerable copy Mermaid pinned.
  Mermaid 13 no longer uses it, only Milkdown does. Mobile's scoped
  `xcode > uuid` override uses the patched CommonJS v11 release. Recheck
  these overrides when the upstream packages update.
- React-PDF 11 uses PDF.js 6. Copy the matching `build/pdf.worker.mjs` from the
  `pdfjs-dist` package resolved by `react-pdf` into `public/pdf.worker.js` when
  upgrading. The worker-version regression prevents mismatched copied assets.
  `suspense={false}` preserves the viewer's loading/error UI.
- React-PDF 11 raises browser requirements to Chrome 125 and Safari 18, with
  additional compatibility work potentially needed below current browsers.
  See its [upgrade guide](https://github.com/wojtekmaj/react-pdf/wiki/Upgrade-guide-from-version-10.x-to-11.x).
  Mermaid 13 draws labels as SVG text only. HTML labels, typeset maths, the
  hand-drawn look and ELK layout are separate plugins, which aren't installed.
