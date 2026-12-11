# Design


## High-level design

One Node service (Fastify) and one Postgres. The service stores every accepted webhook event as
a row, and derives everything else from those rows when someone asks.

```
 simulator / vendor                         browser (React, served by the same Fastify)
        |                                        ^                    |
        | POST /webhooks/calls                   | SSE /api/live      | GET /api/runs (poll 3 s)
        v                                        | full snapshots     v
 +--------------------------------------------------------------------------------+
 | Fastify                                                                        |
 |  webhook.ts: verify HMAC -> validate.ts -> db.insertEvent -> live.notify(run)   |
 |  api.ts:     db.loadRunEvents(run) -> deriveRunState -> computeStats/buildDashboard |
 |  live.ts:    per-run subscribers, throttled snapshot (250 ms), heartbeat (15 s) |
 +--------------------------------------------------------------------------------+
        | INSERT ... ON CONFLICT DO NOTHING        ^ SELECT ... WHERE run_id = $1
        v                                          |
 +--------------------------------------------------------------------------------+
 | Postgres: events (append-only, the only source of truth)                       |
 +--------------------------------------------------------------------------------+
```

Code is split into a pure core and a thin shell. `validate.ts`, `state.ts`, `stats.ts` and
`view.ts` are pure functions: no I/O, no clock. `webhook.ts`, `api.ts`, `live.ts` and `db.ts` do
the I/O. Most tests target the pure core; the HTTP tests run against a real Postgres.

## Low-level design

**Data model.** One table:

```sql
events (run_id, event_id, type, occurred_at timestamptz, call_id, agent_id, data jsonb,
        received_at timestamptz, PRIMARY KEY (run_id, event_id))
```

`data` holds only the validated type-specific fields. Call and agent state is never stored.

**Webhook.** In order: HMAC-SHA256 over the raw bytes, compared with `timingSafeEqual` (`401`);
parse and validate into a typed event (`400`); unknown `type` with a valid envelope: `200`, not
stored; insert; `200`. `occurred_at` must be strict ISO-8601 with an offset and a real calendar
date (`Date.parse` alone accepts `2026-02-30` and offset-less local times). Body limit 64 KB.
The insert is a single autocommitted statement, so the event is durable before the `2xx`.

**Call state.** `deriveRunState(events)` dedupes by `event_id`, sorts by
`(occurred_at, event_id)` and replays once:

- a call's `queued`, `answered` and `ended` fields are set only while empty, so the first one wins;
- an agent's status is overwritten each time, so the latest one wins;
- `ringing` only makes the call exist;
- "now" is the latest `occurred_at` in the run. The wall clock and the browser clock are never used.

`computeStats` then applies the contract. Answered wins over abandoned. A call without `queued`,
or answered before it was queued, has no wait: out of the average, outside the SLA. A call ended
`completed` without an answer counts only in `total_calls`. SLA is `wait_ms <= 20000` in
integer milliseconds; rounding to one decimal happens only at the output.

**Duplicates.** Primary key `(run_id, event_id)` plus `ON CONFLICT DO NOTHING`: a retry or a
concurrent duplicate leaves exactly one row (tested with parallel requests). `deriveRunState`
dedupes again, so it is correct on its own input too.

**Ordering.** State depends only on `occurred_at` and `event_id`, never on arrival order,
`received_at` or array position. Tests run each scenario through many shuffles with duplicates
and expect identical output. A late event simply changes the next derivation.

**Live updates.** After a new row is stored (not a duplicate), the webhook calls
`live.notify(run_id)`. Per run, the hub keeps at most one snapshot load in flight; changes during
a load trigger exactly one more. Every message is a full snapshot, so a reconnect needs no
client logic. A named `ping` event every 15 s feeds a client watchdog that reopens the stream
after 35 s of silence.

## Trade-offs

1. **Recompute state on every read instead of storing it.** Every stats request and snapshot
   reloads the run and replays it. Simple, and correct by construction for duplicates and
   ordering, because there is no stored state to repair. Cost: O(events in the run) per read.
   Fine for runs of hundreds of events; long-lived runs would need incremental state or caching.
2. **Full snapshots over SSE instead of diffs.** Larger messages, but a reconnect is the same as
   a first connect and the client cannot drift. SSE rather than WebSockets: one direction is
   enough, and it is plain HTTP.
3. **In-process notify instead of Postgres `LISTEN/NOTIFY`.** Correct only with one instance,
   which is what Render's free tier runs. A second instance would not see the other's webhooks
   until its next change.

## What I cut, known bugs, next steps

**Cut:** the scale design (target is SDE 2), migrations (`CREATE TABLE IF NOT EXISTS` on
startup), dashboard auth, error tracking and metrics, browser end-to-end tests.

**Known issues:**

- On connect, the first snapshot and a concurrent throttled one can reach that client out of
  order. The next change corrects it.
- Render's free tier sleeps after 15 minutes idle; the first request after that waits for a cold
  start. Mitigated by an external pinger on `/health`.
- The dashboard and `/api/*` are public. Caller numbers are masked to the last 4 digits.

**With two more days:**

- Cache derived state per run, invalidated on insert, so reads stop scaling with run size.
- `LISTEN/NOTIFY` (or a queue) so the service can run more than one instance.
- Auth on the dashboard and read API.
- Error tracking (Sentry) and request metrics.
- A Playwright test of the dashboard, including reconnect.
