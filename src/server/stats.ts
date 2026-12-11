// Pure: the stats contract (ASSIGNMENT.md) computed from a derived RunState.

import type { AgentStatus, CallState, RunState } from './state.js';

export const SLA_MAX_WAIT_MS = 20_000;

export interface Stats {
  total_calls: number;
  answered: number;
  abandoned: number;
  in_progress: number;
  waiting: number;
  avg_wait_seconds: number;
  sla_percent: number;
  agents: Record<AgentStatus, number>;
}

/**
 * Answered time minus queued time, in ms. Null when there is no valid wait: never answered,
 * no `call.queued`, or answered before queued (bad data; treated like a missing queued).
 */
export function waitMs(call: CallState): number | null {
  if (call.queuedAtMs === null || call.answeredAtMs === null) return null;
  const wait = call.answeredAtMs - call.queuedAtMs;
  return wait >= 0 ? wait : null;
}

export const isAnswered = (c: CallState) => c.answeredAtMs !== null;
export const isEnded = (c: CallState) => c.endReason !== null;
/** Answered wins: an answered call is never abandoned. */
export const isAbandoned = (c: CallState) => !isAnswered(c) && c.endReason === 'abandoned';

/** Rounds to 1 decimal. Only applied at the output. */
const round1 = (x: number) => Math.round(x * 10) / 10;

export function computeStats(state: RunState): Stats {
  const answered = state.calls.filter(isAnswered);
  const abandoned = state.calls.filter(isAbandoned).length;
  const waits = answered.map(waitMs).filter((w) => w !== null);
  // Answered calls without a valid wait count as outside SLA: they stay in the denominator.
  const offered = answered.length + abandoned;
  const withinSla = waits.filter((w) => w <= SLA_MAX_WAIT_MS).length;
  const totalWaitMs = waits.reduce((sum, w) => sum + w, 0);

  const agents: Record<AgentStatus, number> = { available: 0, on_call: 0, break: 0, offline: 0 };
  for (const a of state.agents) agents[a.status]++;

  return {
    total_calls: state.calls.length,
    answered: answered.length,
    abandoned,
    in_progress: answered.filter((c) => !isEnded(c)).length,
    // A call that ended `completed` without an answer is in none of these: total only.
    waiting: state.calls.filter((c) => !isAnswered(c) && !isEnded(c)).length,
    avg_wait_seconds: waits.length ? round1(totalWaitMs / waits.length / 1000) : 0,
    sla_percent: offered ? round1((100 * withinSla) / offered) : 0,
    agents,
  };
}
