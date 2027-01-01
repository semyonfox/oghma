# Agent notes

attribution: on

- `main` is production (oghmanotes.ie) and `dev` is development (dev.oghmanotes.ie). Jenkins jobs `oghma-prod` and `oghma-dev` deploy them onto the homelab Docker stack. Never push to `main`. Work reaches `dev` by PR and `main` only through a `dev` → `main` release PR.
- Jenkins runs `scripts/prebuild-migrate.ts` against the live database before each app deploy, and people use production daily. Never lose or corrupt user data. Deployed migration state is whatever `app.schema_migrations` says, not the files.
- Runtime env lives in `/home/semyon/server-stacks/jenkins/env/oghma-prod.env` and `oghma-dev.env`, and persistent services in `/home/semyon/server-stacks/oghma/`. Jenkins replaces only the app and worker containers.
- Never drop uncommitted work or run destructive git operations without a backup branch or stash first.
- Before a product, interface, data or architecture decision, read `docs/principles.md` and name the rule that decides it. Ask Semyon when none does. Only he changes a confirmed rule.
- Name the goal in `docs/goals.md` that a piece of work moves before starting it. If none fits or it hits a non-goal, ask Semyon. Only he changes targets.
- Don't send new Canvas invitations until connecting an account uses Canvas's own sign-in (OAuth) instead of a pasted token. Semyon decided this on 2026-12-31 and only he lifts it.
