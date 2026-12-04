# Agent notes

attribution: on

Checks cover the mechanical rules: ESLint (`npm run lint:all`), `scripts/repo-layout.test.mjs` for docs and file layout, the migration catalog test, and a `preinstall` guard that rejects anything but npm. This file holds what they can't catch.

## Production and live data

- `main` is production (oghmanotes.ie) and `dev` is development (dev.oghmanotes.ie). Jenkins jobs `oghma-prod` and `oghma-dev` deploy them onto the homelab Docker stack. People use production daily, so treat its data as live.
- Work reaches `dev` by PR and `main` only through a `dev` → `main` release PR. Never push to `main`.
- Jenkins runs `scripts/prebuild-migrate.ts` against the live database before each app deploy, so merging a migration runs it on real data. Deployed migration state is whatever `app.schema_migrations` says, not the files.
- Runtime env lives in `/home/semyon/server-stacks/jenkins/env/oghma-prod.env` and `oghma-dev.env`, read by both app and worker containers. Persistent services (`oghma-postgres`, `oghma-redis`, `oghma-rustfs`, `oghma-nginx`, tunnels) live in `/home/semyon/server-stacks/oghma/`. Jenkins replaces only the app and worker containers. The GitHub webhook goes to `https://jenkins.semyon.ie/github-webhook/`.
- AWS is not the app host. It keeps Route 53, SES and any explicitly documented external service.

## Working tree

- Never drop uncommitted work or run destructive git operations without a backup branch or stash first.

## Docs

- Start at `docs/README.md`. It names the owner of each fact, so link to the owner instead of copying prices, launch gates, deploy details or env inventories.
- Finished handovers and decision records move to `docs/history/`. They are context, not runbooks.
- Don't rewrite licenses, attribution records, generated PDFs, dependency manifests or Markdown test fixtures.
