# Session 06: Stage 3, live dashboard

## Goal
Dashboard with live updates over SSE, reconnect, run selector, SLA banner.

## Done
- `src/server/view.ts` (pure): `buildDashboard(runId, state, threshold)` -> stats, waiting calls (longest first, wait = run clock - queued), agents, 20 most recent answered/ended calls with outcome. `maskPhone` keeps the last 4 digits.
- `src/server/stats.ts`: exported `isAnswered`, `isEnded`, `isAbandoned` for reuse by the view.
- `src/server/live.ts`: `createLiveHub({ loadSnapshot, onError, throttleMs=250, heartbeatMs=15000 })` -> `subscribe`, `notify`, `close`.
- `src/server/api.ts`: `GET /api/dashboard?run_id=` (JSON snapshot), `GET /api/live?run_id=` (SSE: `retry: 2000`, `event: snapshot`, `event: ping`). `preClose` hook ends open streams.
- `src/server/webhook.ts`: `onStored(runId)` callback, called only when a new row was inserted (not for duplicates).
- `src/server/app.ts`: one hub per app, closed on `onClose`.
- `src/web/`: `App.tsx`, `live.ts` (hooks `useRuns`, `useLiveDashboard`), `format.ts`, `styles.css`.
- Tests: `test/view.test.ts`, `test/live.test.ts` (fake timers), `/api/dashboard` and real SSE round-trip in `test/api.test.ts`.
- `CLAUDE.md` layout: added `view.ts`, new api routes.

## Decisions
- **Full snapshot every message, never diffs.** A reconnect is the same as a first connect, so recovery needs no client logic. Cost: re-derive the whole run per flush; fine at this scale.
- **Throttle with busy/dirty flags per run.** At most one load in flight per run; a notify during a load sets `dirty` and triggers one more flush, so the last change is never dropped and snapshots never arrive out of order from overlapping loads.
- **`notify` after commit, from the webhook.** No Postgres LISTEN/NOTIFY: single instance on Render. With more than one instance this would need LISTEN/NOTIFY (note for DESIGN.md).
- **Ping is a named event, not an SSE comment.** Comments are invisible to `EventSource`; the client watchdog needs to see pings. Watchdog: no message for 35 s (2 heartbeats + margin) -> close and reopen. Covers silent drops and HTTP-error closes that `EventSource` does not retry.
- **Run list polled every 3 s**, not pushed. It only feeds the selector; "follow newest" is the default (`''` in the select).
- **Snapshot built server-side** (waits computed against `now_ms` there). The browser clock is never used; the web imports only types from `view.ts`.
- Dashboard shows masked caller numbers (`…1234`): the supervisor does not need full numbers.
- `outcome`: `in_progress` (answered, not ended), `answered` (answered and ended, any reason: answered wins), `abandoned`, `ended` (ended `completed` without answer: odd data, shown as is).

## Verification
- `npm test`: 157/157. `npm run typecheck`, `npm run lint`, `npm run format`: clean. `npm run build`: ok.
- `docker compose up --build -d`; `sim.mjs --pack all`: 10/10.
- `curl -N /api/live` during `--check baseline --rate 10`: 13 snapshots in 4 s (throttled), counts increasing.
- Browser (localhost:3000) during `--rate 4`: follows newest run, cards/tables update live, SLA banner shows. `docker compose stop app` -> badge "disconnected"; `start app` -> "connected" and caught up (12 calls) without refresh. No console errors.
- **Not done:** Render.

## Open issues
- `AI_NOTES.md` (user): `deriveRunState` was AI-written (session 05).
- Render: deploy and run `--pack all` + open the dashboard there; check Render's proxy does not buffer SSE.
- Connect snapshot and a concurrent flush can resolve out of order for that one client; the next change corrects it. Accepted.

## Next
Stage 4: CI, README (≤ 5 commands), draft DESIGN.md, fresh-clone test.

## Suggested commit(s)
1. `feat: live dashboard over SSE with throttled snapshots and reconnect` — src/server/{view,live,api,app,webhook,stats}.ts, src/web/*, test/{view,live,api}.test.ts, CLAUDE.md, worklog/2026-12-11-06-stage3-dashboard.md
