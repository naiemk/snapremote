# SnapRemote: working rules for agents

Product and scope: `docs/01-product.md`, `docs/09-v1-beta-scope.md` (v1 wins on conflicts), stories in `work-items/stories/`.
Status, PR stack and follow-ups: `STATUS.md`.

## Toolchain
- pnpm 9.15.9 via `npx -y pnpm@9.15.9` (not global). Node 22. TS strict. Turborepo: `npx -y pnpm@9.15.9 turbo run lint typecheck test`.
- Integration tests need Postgres. Testcontainers ports are unreachable locally, so run them in a container:
  `docker network create srt-$X; docker run -d --name srt-$X-pg --network srt-$X -e POSTGRES_PASSWORD=p postgres:17-alpine; sleep 6;`
  `docker run --rm --network srt-$X -v "$PWD":/w -w /w/apps/api -e TEST_DATABASE_URL=postgres://postgres:p@srt-$X-pg:5432/postgres node:22-alpine /w/node_modules/.bin/vitest run <file>`
  then remove the container and network. Use a unique `$X` per worker.

## API conventions (apps/api)
- Every capability is a route in the registry: define it with `defineRoute` in `packages/schemas/src/<area>.ts` (zod in/out, scopes),
  implement it with `implement()` in `apps/api/src/routes/<area>.ts`, and spread it into `routes/index.ts` (one line).
  The same definition serves REST, OpenAPI and an MCP tool. No REST-only or UI-only features: the AI agent must be able to do it.
- Money: integer minor units (`bigint`) via `packages/money`; never floats. Every money movement posts a balanced journal entry.
- Mutations from staff/agents write an audit row (`recordAudit`). State-changing POSTs take an `Idempotency-Key`.
- Errors via `ApiError`. Validation via zod only.

## Database
- Drizzle schema in `packages/db/src`, SQL migrations in `packages/db/drizzle/NNNN_*.sql` plus `meta/` snapshot and `_journal.json`.
- Migrations conflict when built in parallel. Add at most ONE migration per PR, named `NNNN_<area>.sql`, and say so in the PR body;
  the merger renumbers on rebase. Never edit a merged migration.
- Ledger tables are append-only (triggers). Payments are immutable after insert; refunds are capped by DB triggers.

## Frontends
- `apps/shop` (Next 15): buyer site, mobile-first (360 px), EN/SV/FA/TR with RTL for fa; strings in `packages/i18n` under your area's namespace.
- `apps/backoffice`: one app, two hosts. `admin.*` → `/admin/*`, `ops.*` → `/ops/*` (middleware). Port screens from `mockup/src/pages`.
- UIs call the API through the shared client only; server components use `INTERNAL_API_URL`/`API_URL`.
- One catalog; every order ships to Iran (buyer region NA/EU/AE/TR/SE by IP). Sample data follows language (EN American, SV Swedish, FA Iranian).

## Git
- Branch from `main`, one PR per change, squash-merged. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- PR body ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. `gh` account: `naiemk` (`gh auth switch -u naiemk`).
- Never commit secrets or `.env` files.

## Dev box
Hosts `https://khonevadeh.com` (shop), `https://{admin,ops,api}.khonevadeh.com`; e2e hosts `https://{shop,admin,ops,api}.snapremote.57-131-150-182.sslip.io`; deploy files in `deploy/vps/`.
E2E against it: `E2E_DOMAIN=snapremote.57-131-150-182.sslip.io` in `apps/e2e`.
