# CLAUDE.md

Live call center dashboard: a service that ingests signed telephony webhooks, derives call and agent state, serves `GET /api/stats`, and pushes a live dashboard over SSE.

**Source of truth:** `ASSIGNMENT.md`. Then `KICKOFF.md`. Then this file. If they disagree, stop and tell the user. Target level: **SDE 2** (every `clean` check passes, core deployed, code clean and explainable).

## Hard rules

- **Never run `git commit` or `git push`.** Not even when a stage is done. Propose a commit message and the files; the user commits.
- Work one stage at a time (stages are in `KICKOFF.md`). After each stage: show how to verify it, write the worklog entry, stop and wait.
- Ask before adding any dependency not already in `package.json`.
- Never ask for, print, log or commit secrets. Read them from `.env` (git-ignored). `.env.example` holds safe samples only.
- **User-owned code, do not write it:** the body of `deriveRunState` (`src/server/state.ts`), and `AI_NOTES.md`. You may write its types and tests.
- Keep code small enough for the user to change live in an interview. Prefer the boring solution.

## Stack

Node 24, TypeScript strict, ESM. Fastify. PostgreSQL via `pg` with plain SQL (no ORM). React + Vite, built to static files served by Fastify. SSE for live updates. Vitest. GitHub Actions. Local: `docker compose up --build`. Production: Render free web service + Neon.

## Layout

```
src/server/
  index.ts      entry: load config, ensure schema (retry), listen
  app.ts        buildApp(deps): registers routes; no side effects at import
  config.ts     reads and validates env; refuses to start without WEBHOOK_SECRET
  db.ts         pool, schema, insertEvent, loadRunEvents, listRuns (all SQL lives here)
  webhook.ts    POST /webhooks/calls: signature -> parse -> validate -> store
  api.ts        GET /api/stats, /api/runs, /api/dashboard, /api/live (SSE): load -> derive -> compute
  validate.ts   pure: raw JSON -> typed event or a 400 reason
  state.ts      pure: types + deriveRunState(events)  (body written by the user)
  stats.ts      pure: computeStats(state)
  view.ts       pure: buildDashboard(state): the snapshot the dashboard renders (web imports its types)
  live.ts       SSE hub: subscribers per run, throttled snapshots, heartbeat
src/web/        React dashboard
test/           Vitest, mirrors src/server
worklog/        session logs (see below). Not code: excluded from lint, prettier, typecheck
transcripts/    exported AI sessions. Excluded from lint, prettier, typecheck
```

## Design principles

1. **Functional core, imperative shell.** Validation, state derivation and stats are pure functions of their input: no I/O, no clock, no globals. Fastify handlers, SQL and SSE are thin shells around them. Pure code gets the bulk of the tests.
2. **Store facts, derive state.** The `events` table is append-only and the only source of truth. Call and agent state is never stored; it is recomputed by `deriveRunState`. This is what makes duplicates and arrival order harmless.
3. **Order independence.** `deriveRunState` must return the same result for any permutation of its input, including duplicates. Decide by `occurred_at`, tie-break by `event_id` (string compare). Never use `received_at` or array position for logic.
4. **Idempotency at the boundary.** Primary key `(run_id, event_id)` plus `ON CONFLICT DO NOTHING`. Commit before returning `2xx`.
5. **Validate at the edge, trust inside.** Untrusted input is checked once (`validate.ts`) and becomes a typed value. Inner code does not re-check it.
6. **Single responsibility, one-way dependencies.** `routes -> (validate, db, state, stats, live)`. Pure modules import nothing from the shell. All SQL lives in `db.ts`.
7. **Explicit dependencies.** `buildApp` receives config and the db pool so tests can build an app against a test database. No module-level singletons beyond `index.ts`.
8. **Fail fast on config, degrade gracefully at runtime.** Missing secret: refuse to start. Database not ready: retry with backoff. Pool errors: log, do not crash.
9. **KISS and YAGNI.** No abstractions for a second implementation that does not exist. No classes where a function will do. Duplicate twice before extracting.
10. **Exact arithmetic for contracts.** Times in integer milliseconds. SLA is `wait_ms <= 20000`. Round to 1 decimal only at the output.

## Code conventions

- TypeScript `strict`. No `any`; use `unknown` and narrow. No non-null `!` assertions on untrusted data.
- Small named functions; early returns over nesting. Names say what, comments say why.
- Errors: return `400`/`401` with a short reason; never leak stack traces. Unexpected errors -> `500` and a log line.
- Logging: Fastify's pino, structured. Never log the secret, signature header or full phone numbers (mask to last 4 digits). Never log full request bodies.
- SQL is parameterised. Never build SQL with string concatenation.

## Webhook contract (summary; ASSIGNMENT.md wins)

Order: verify `X-Signature: sha256=<hex>` over raw bytes with `timingSafeEqual` (`401`) -> parse JSON and validate (`400`) -> unknown `type`: `2xx`, not stored -> insert -> `2xx`. Body limit 64 KB. `occurred_at` must be a strict ISO-8601 string that parses.

## Testing

- Every behaviour in `KICKOFF.md` "Edge cases to test" has a test.
- Order-independence tests run each scenario through many shuffles with duplicates.
- Webhook tests use `fastify.inject` against a real Postgres (`docker compose` locally, a service container in CI). Concurrent duplicates must leave exactly one row.
- Run the simulator for end-to-end checks: `node simulator/sim.mjs --url http://localhost:3000/webhooks/calls --secret "$WEBHOOK_SECRET" --pack all`.

## Commands

```
npm run dev           # API server on :3000 (tsx watch, reads .env)
npm run dev:web       # dashboard on :5173 (Vite), proxies /api, /webhooks, /health to :3000
npm run build         # server (tsc -> dist/server) + web (vite -> dist/web)
npm start             # run the built server
npm test              # vitest
npm run typecheck     # tsc on server+tests, then on src/web
npm run lint          # eslint
npm run format        # prettier --check  (format:write to fix)
docker compose up --build   # app on :3000 + Postgres on host port 55432
```

Local Postgres for dev and tests is the compose `db` service on **host port 55432** (5432 is often taken). Do not touch a system Postgres. If Docker is unavailable, start a throwaway cluster in the scratchpad with `initdb`/`pg_ctl` on port 55432 and stop it afterwards.

## Worklog

`worklog/` is the memory between sessions. **At the start of a session, read the newest entries. At the end of each session (or stage), write one.**

- One file per session: `worklog/YYYY-MM-DD-NN-<topic>.md` (`NN` = session number, zero padded).
- Sections: **Goal**, **Done**, **Decisions** (with why), **Verification** (commands and results), **Open issues**, **Next**, **Suggested commit(s)**.
- Facts, not narrative. Record decisions the code cannot show.
- `worklog/` and `transcripts/` must be listed in `.prettierignore`, ESLint `ignores`, and kept outside `tsconfig` `include`, so lint, format and typecheck never touch them.

## End of session checklist

1. Write the worklog entry.
2. Remind the user to export the transcript: `/export` to `transcripts/NN-claude-code.md` (unedited; redact secrets only).
3. List the suggested commit(s). Do not commit.
