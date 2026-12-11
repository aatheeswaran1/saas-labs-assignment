# Session 02: Stage 0, skeleton

## Goal
Skeleton, docker compose, `/health`, ready to deploy to Render.

## Done
- `package.json` (single package, ESM). Deps: fastify, @fastify/static, pg, react, react-dom.
  Dev: typescript, tsx, vite, @vitejs/plugin-react, vitest, @types/{node@24,pg,react,react-dom},
  eslint, @eslint/js, typescript-eslint, eslint-plugin-react-hooks, prettier.
- TS configs: `tsconfig.json` (server + tests + tool configs, NodeNext, noEmit), `tsconfig.build.json` (emits `dist/server`), `src/web/tsconfig.json` (Bundler, DOM, JSX).
- ESLint flat config (`tseslint.configs.strict`, react-hooks on `src/web`), Prettier. Both ignore `worklog/`, `transcripts/`, `simulator/`, `dist/`. `tsconfig` `include` does not cover them either.
- `src/server/config.ts`: `loadConfig(env)` throws on missing `DATABASE_URL`/`WEBHOOK_SECRET` or non-numeric numbers.
- `src/server/db.ts`: `createPool`, `ensureSchema` (retry with backoff, 30 attempts, max 5 s delay). Schema = `events` table per KICKOFF.
- `src/server/app.ts`: `buildApp(deps)`, body limit 64 KB, `/health` (no DB), serves `dist/web` if it exists. Logger redacts `x-signature` and `authorization`.
- `src/server/index.ts`: loads `.env` if present (`process.loadEnvFile`), builds app, attaches pool `error` handler, ensures schema, listens on `0.0.0.0:$PORT`, graceful SIGTERM/SIGINT.
- `src/web`: placeholder React page.
- `Dockerfile` (multi-stage, node:24-alpine, runs as `node`), `docker-compose.yml` (postgres:17-alpine + healthcheck, app), `.dockerignore`, `render.yaml` blueprint, `.env.example`, `.gitignore`.
- `test/health.test.ts`: `/health` returns ok with zero pool connections; config refuses without secret.

## Decisions
- Compose Postgres published on host port **55432**, not 5432: this machine already runs a system Postgres on 5432; reviewers' machines may too. `.env.example` points there.
- Did not import `pino` directly (it is only Fastify's transitive dependency). `index.ts` builds the app first and uses `app.log`.
- Schema created before `listen`, so "listening" means "ready". Render health check waits for it.
- Startup errors before the logger exists go to `console.error` with the message only (never contains a secret).
- `PORT` not set on Render: Render injects it.

## Verification
- `npm run typecheck`, `npm run lint`, `npm run format`: clean. `npm test`: 4 passed.
- `npm run build` then `node dist/server/index.js` against a scratch Postgres 19 cluster on 55432: schema created, `/health` -> `{"status":"ok"}`, `/` serves dashboard HTML, structured JSON logs, clean SIGTERM shutdown.
- No `WEBHOOK_SECRET`: exits 1 with `Missing required environment variable WEBHOOK_SECRET`.
- Database unreachable: logs `database not ready, retrying` with growing delay.
- `docker compose up --build -d` (after reboot, user in `docker` group): db healthy, app started, log `database schema ready`, `/health` -> `{"status":"ok"}`, `/` serves dashboard HTML, `events` table with PK `(run_id, event_id)`. `npm test` still 4 passed with compose running.
- **Not done:** Render deploy (user account steps).

## Open issues
- Resolved: Docker group permission (reboot). `.env` created from `.env.example` (sample values only, git-ignored).
- Render, Neon, keep-alive pinger to be set up by the user.
- Pending Stage 2 decisions: `ended`+`completed` never answered; `answered` before `queued`.

## Next
User: git init, commit, push, deploy. Then Stage 1: webhook with tests.

## Suggested commit(s)
1. `docs: add CLAUDE.md and planning worklog` — CLAUDE.md, worklog/2026-12-11-01-planning.md, ASSIGNMENT.md, KICKOFF.md, simulator/
2. `chore: project skeleton with tooling` — package.json, package-lock.json, tsconfig*.json, eslint.config.js, .prettierrc.json, .prettierignore, .gitignore, .env.example, vite.config.ts, vitest.config.ts
3. `feat: fastify server with /health, schema bootstrap and placeholder dashboard` — src/, test/health.test.ts
4. `chore: docker compose and Render blueprint` — Dockerfile, .dockerignore, docker-compose.yml, render.yaml, worklog/2026-12-11-02-stage0-skeleton.md
