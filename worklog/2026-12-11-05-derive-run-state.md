# Session 05: deriveRunState body, Stage 2 end-to-end

## Goal
Implement `deriveRunState`, then finish Stage 2 verification (`npm test` green, `--pack all`).

## Done
- `src/server/state.ts`: `deriveRunState` body, plus helpers `byOccurrence`, `compareStrings`, `emptyCall`.
- **Written by Claude, not the user.** The user overrode KICKOFF.md ("I write the function myself") and CLAUDE.md (user-owned code) in session 05: "write derivestate yourself and proceed". `AI_NOTES.md` must name a different part as written or rewritten by the user (ASSIGNMENT.md requirement), or the user rewrites this one.

## Decisions
- Algorithm: dedupe by `eventId` (Map), sort by `(occurredAtMs, eventId)` ascending, replay once. Call fields are set only while null (= first); agent entries are overwritten (= latest). `nowMs` = occurredAt of the last replayed event. Why: one sort gives both "first" and "latest" rules with no per-field comparisons, so order independence comes from the sort alone.
- `compareStrings` uses `<`/`>` (code-unit order), not `localeCompare`: locale-independent, matches the spec's `'e10' < 'e9'`.
- Calls are mutated in place inside the function only; nothing escapes until the sorted arrays are returned, so the function stays pure.

## Verification
- `npx vitest run test/state.test.ts`: 19/19 pass (each with 50 shuffles + duplicates).
- `npm test`: 134/134 pass.
- `npm run typecheck`, `npm run lint`, `npm run format`: clean.
- `docker compose up --build -d`; `node simulator/sim.mjs ... --pack all`: 10/10; again with `--seed 7`: 10/10.
- **Not done:** Render check (needs the commits pushed and deployed).

## Open issues
- `AI_NOTES.md` (user): reflect that `deriveRunState` was AI-written.
- Render: run `--pack all` against the deployed URL after push.

## Next
1. User commits and pushes; run `--pack all` against Render.
2. Stage 3: dashboard + SSE.

## Suggested commit(s)
1. `feat: deriveRunState` — src/server/state.ts, worklog/2026-12-11-05-derive-run-state.md
