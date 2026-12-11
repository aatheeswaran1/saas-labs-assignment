// Pure: the dashboard snapshot, built from a derived RunState. No I/O, no clock.
// The web app imports these types, so this file must stay free of Node-only imports.

import type { AgentStatus, CallState, RunState } from './state.js';
import { computeStats, isAbandoned, isAnswered, isEnded, waitMs, type Stats } from './stats.js';

export const RECENT_LIMIT = 20;

export type Outcome = 'in_progress' | 'answered' | 'abandoned' | 'ended';

export interface WaitingCall {
  call_id: string;
  from: string | null;
  queue: string | null;
  /** "now" minus queued time. Null when the call has no `call.queued`. */
  wait_ms: number | null;
}

export interface AgentRow {
  agent_id: string;
  name: string;
  status: AgentStatus;
  since_ms: number;
}

export interface RecentCall {
  call_id: string;
  outcome: Outcome;
  agent_id: string | null;
  /** Queued to answered, as in the stats. Null when there is no valid wait. */
  wait_ms: number | null;
  /** Latest of answered and ended time: what makes it "recent". */
  at_ms: number;
}

export interface Dashboard {
  run_id: string;
  /** Latest `occurred_at` in the run. The dashboard's clock; null for an empty run. */
  now_ms: number | null;
  stats: Stats;
  sla_threshold_percent: number;
  waiting: WaitingCall[];
  agents: AgentRow[];
  recent: RecentCall[];
}

/** Keeps the last 4 digits. The dashboard never needs a full caller number. */
export function maskPhone(phone: string | null): string | null {
  if (phone === null) return null;
  return phone.length <= 4 ? phone : '…' + phone.slice(-4);
}

export function outcome(call: CallState): Outcome {
  if (isAbandoned(call)) return 'abandoned';
  if (isAnswered(call)) return isEnded(call) ? 'answered' : 'in_progress';
  return 'ended'; // ended `completed` without an answer: odd data, shown as is
}

export function buildDashboard(
  runId: string,
  state: RunState,
  slaThresholdPercent: number,
): Dashboard {
  const now = state.nowMs;

  const waiting = state.calls
    .filter((c) => !isAnswered(c) && !isEnded(c))
    .map((c) => ({
      call_id: c.callId,
      from: maskPhone(c.from),
      queue: c.queue,
      wait_ms: c.queuedAtMs !== null && now !== null ? now - c.queuedAtMs : null,
    }))
    // Longest wait first; calls without a queued time last.
    .sort((a, b) => (b.wait_ms ?? -1) - (a.wait_ms ?? -1));

  const recent = state.calls
    .filter((c) => isAnswered(c) || isEnded(c))
    .map((c) => ({
      call_id: c.callId,
      outcome: outcome(c),
      agent_id: c.agentId,
      wait_ms: waitMs(c),
      at_ms: Math.max(c.answeredAtMs ?? -Infinity, c.endedAtMs ?? -Infinity),
    }))
    .sort((a, b) => b.at_ms - a.at_ms)
    .slice(0, RECENT_LIMIT);

  return {
    run_id: runId,
    now_ms: now,
    stats: computeStats(state),
    sla_threshold_percent: slaThresholdPercent,
    waiting,
    agents: state.agents.map((a) => ({
      agent_id: a.agentId,
      name: a.name,
      status: a.status,
      since_ms: a.changedAtMs,
    })),
    recent,
  };
}
