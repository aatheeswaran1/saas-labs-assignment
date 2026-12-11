# Kickoff: live call center dashboard

Read `ASSIGNMENT.md` and `simulator/sim.mjs` fully before writing code. `ASSIGNMENT.md` is the source of truth. If this file disagrees with it, tell me.

## How we work
- Work one stage at a time. After each stage, show me how to verify it, then stop and wait.
- Commit in small, real steps. Never squash.
- Keep the code small and explainable. I have to change it live in an interview.
- Ask before adding a dependency not listed here.
- Never ask me to paste secrets. Read them from `.env`, which is git-ignored.

## Stack
- Node 24, TypeScript (strict)
- Fastify
- PostgreSQL with `pg` and plain SQL, no ORM
- React + Vite, built to static files and served by the same Fastify server
- Server-Sent Events for live updates
- Vitest, GitHub Actions
- Local: `docker compose up --build` runs both the app and Postgres
- Production: Render (free web service) + Neon

## Data model
One table, `events`: `run_id`, `event_id`, `type`, `occurred_at timestamptz`, `call_id`, `agent_id`, `data jsonb`, `received_at`.
Primary key `(run_id, event_id)`. Insert with `ON CONFLICT DO NOTHING`.
Create the schema on startup, retrying until the database is ready.

Call and agent state is **derived from the stored events** by one pure function, `deriveRunState(events)`. It must give the same result for any arrival order. Stats and the dashboard both use it.

## Webhook: `POST /webhooks/calls`
1. Verify `X-Signature` (HMAC-SHA256 of the **raw bytes**) with a timing-safe comparison. Wrong or missing: `401`.
2. Parse and validate. Invalid JSON, a missing required field or a bad `occurred_at`: `400`.
   - Every event: `event_id`, `run_id`, `type`, `occurred_at`
   - `call.queued`: `call_id`, `data.from`, `data.queue`
   - `call.ringing`, `call.answered`: `call_id`, `agent_id`
   - `call.ended`: `call_id`, `data.reason` (`completed` or `abandoned`)
   - `agent.status_changed`: `agent_id`, `data.status` (`available`, `on_call`, `break`, `offline`), `data.name`
3. Unknown type: `2xx`, ignored.
4. Commit to the database, then return `2xx`.

Limit the body size. Refuse to start without `WEBHOOK_SECRET`.

## State and stats rules: `GET /api/stats?run_id=`
Follow the stats contract exactly. Edge cases to test:
- Duplicate events, including concurrent ones
- Any arrival order; `ringing` after `ended`
- A call with no `queued`: counted, no wait time, outside SLA
- A call whose only event is `ended` + `abandoned`
- Answered wins: an answered call is never counted as abandoned
- Waits of 19.999s, 20.000s (within SLA) and 20.001s
- Agent status comes only from the latest `agent.status_changed` by `occurred_at`, with a deterministic tie-break
- An agent with no status event is not counted
- Unknown or empty run: all zeros

## Dashboard
- Metric cards, waiting calls with wait time, agents with status, recent calls with outcome
- "Now" is the latest `occurred_at` in the run, not the browser clock
- Run selector (`GET /api/runs`) that follows the newest run by default
- SSE sends a full snapshot on connect and after changes (throttled), so reconnecting recovers by itself. Add a heartbeat and a connected/disconnected indicator
- Red banner when `sla_percent` is below `SLA_THRESHOLD_PERCENT`, only once there are answered or abandoned calls

## Operations
- `GET /health` must not touch the database
- Structured logs, without the secret or full phone numbers
- `.env.example`: `DATABASE_URL`, `WEBHOOK_SECRET`, `PORT`, `SLA_THRESHOLD_PERCENT`, `ANTHROPIC_API_KEY` (optional)

## Stages
0. Skeleton, docker compose, `/health`, deployed to Render
1. Webhook with tests
2. Types and tests for `deriveRunState`. **I write the function myself.** Then wire up the stats endpoint and run `--pack all`
3. Dashboard with live updates and reconnect
4. CI, `README.md` (five commands or fewer), a draft `DESIGN.md` for me to edit. Test a fresh clone
5. Only if everything passes: optional AI shift summary, hidden without a key, cached and rate limited

I write `AI_NOTES.md` myself.
