# Agent notes

attribution: on

- `main` is production (oghmanotes.ie) and `dev` is development (dev.oghmanotes.ie). Jenkins jobs `oghma-prod` and `oghma-dev` deploy them onto the homelab Docker stack. Never push to `main`. Work reaches `dev` by PR and `main` only through a `dev` → `main` release PR.
- Jenkins runs `scripts/prebuild-migrate.ts` against the live database before each app deploy, and people use production daily. Never lose or corrupt user data. Deployed migration state is whatever `app.schema_migrations` says, not the files.
- Runtime env lives in `/home/semyon/server-stacks/jenkins/env/oghma-prod.env` and `oghma-dev.env`, and persistent services in `/home/semyon/server-stacks/oghma/`. Jenkins replaces only the app and worker containers.
- Never drop uncommitted work or run destructive git operations without a backup branch or stash first.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
