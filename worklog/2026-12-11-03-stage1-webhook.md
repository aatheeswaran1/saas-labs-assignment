# Session 03: Stage 1, webhook with tests

## Goal
`POST /webhooks/calls`: signature -> parse -> validate -> store, with tests against real Postgres.

## Done
- Stage 0 leftover: `docker compose up --build` verified after reboot (see session 02 worklog).
- `src/server/state.ts`: domain types only (`CallCenterEvent` union, `AgentStatus`, `EndReason`). No `deriveRunState` yet (user writes it in Stage 2).
- `src/server/validate.ts`: pure `validateEvent(unknown)` -> `event | ignored | invalid(reason)`.
- `src/server/db.ts`: `insertEvent` (`ON CONFLICT (run_id, event_id) DO NOTHING`, returns whether a row was inserted).
- `src/server/webhook.ts`: `verifySignature` + `webhookRoutes` plugin. Raw-buffer body parser scoped to the plugin.
- `src/server/app.ts`: registers the webhook; error handler keeps 4xx (413 etc.) with a short message, turns everything else into `500 {"error":"internal error"}` plus a log line.
- Tests: `test/validate.test.ts` (pure), `test/webhook.test.ts` (`inject` against compose Postgres, `TEST_DATABASE_URL` overrides the default `localhost:55432`).

## Decisions
- **Envelope first, then type.** Unknown `type` gets `200 {"status":"ignored"}` only if `event_id`, `run_id`, `type`, `occurred_at` are valid; a broken envelope is `400` whatever the type.
- **Strict `occurred_at`:** `YYYY-MM-DDTHH:MM:SS[.fraction](Z|±HH:MM)` plus a calendar check. `Date.parse` alone accepts date-only strings, rolls `2026-02-30` into March, and reads a missing offset as server local time. Stored as integer ms (sub-ms digits dropped) so DB and JS agree on ordering.
- `data` must be an object for `queued`, `ended`, `status_changed`; optional for `ringing`/`answered`. Ids are non-empty strings; extra fields ignored.
- Stored `data` holds only the validated type-specific fields (`from`/`queue`, `reason`, `status`/`name`), not the raw object.
- Domain event types live in `state.ts` (CLAUDE.md: "types + deriveRunState"); `validate.ts` imports them.
- Webhook accepts any content type: the signature authenticates the bytes, the header adds nothing. Signature header must be a single `sha256=<64 hex>` (case-insensitive hex).
- Responses: `200` with `{"status":"stored"|"duplicate"|"ignored"}`. Duplicate = same `(run_id, event_id)`; first payload wins.
- Body over 64 KB: Fastify's `413` (not `400`; the contract does not cover it).
- Logs: one line per event with `runId`, `eventId`, `type`, `duplicate`. Never the body, `data.from`, or the signature.

## Verification
- `npm test`: 87 passed (3 files). `npm run typecheck`, `npm run lint`, `npm run format`: clean.
- Webhook tests cover: stored row content, sequential and 20 concurrent duplicates (one row, one `stored`), same `event_id` in two runs, missing/wrong/garbage signature (401, nothing stored), body modified after signing, signature checked before parsing, raw bytes (odd whitespace) verified, `text/plain` accepted, invalid JSON/empty/non-object (400), missing field (400), bad date (400), >64 KB (413), unknown type (200, not stored), DB down (500, no details).
- `docker compose up --build -d`, then `node simulator/sim.mjs --url http://localhost:3000/webhooks/calls --secret "$WEBHOOK_SECRET" --pack all`: 0 retries, 0 delivery problems on all 10 checks. 464 rows, all distinct; 22 duplicate deliveries absorbed. Stats checks fail as expected (`/api/stats` is Stage 2).
- Logs: no `sha256=` and no phone numbers.

## Open issues
- `webhook.test.ts` needs Postgres on 55432 (`docker compose up -d db`). CI service container is Stage 4.
- Pending Stage 2 decisions: `ended`+`completed` never answered; `answered` before `queued`.

## Status
Stage 1 committed and pushed by the user (2026-12-11). Session ended here.

## Next
Stage 2: Claude writes `RunState` types and tests for `deriveRunState`; the user writes its body. First ask the user to decide the two open Stage 2 cases (above). Then `loadRunEvents`, `computeStats`, `GET /api/stats`, `GET /api/runs`, and `--pack all`.

## Suggested commit(s)
1. `feat: validate webhook events into typed domain events` — src/server/state.ts, src/server/validate.ts, test/validate.test.ts
2. `feat: signed webhook endpoint with idempotent insert` — src/server/webhook.ts, src/server/db.ts, src/server/app.ts, test/webhook.test.ts, worklog/2026-12-11-03-stage1-webhook.md
