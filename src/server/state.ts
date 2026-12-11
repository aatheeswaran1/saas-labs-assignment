// Pure domain types and state derivation. No I/O, no clock, no globals.

export const AGENT_STATUSES = ['available', 'on_call', 'break', 'offline'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const END_REASONS = ['completed', 'abandoned'] as const;
export type EndReason = (typeof END_REASONS)[number];

interface EventBase {
  eventId: string;
  runId: string;
  /** When it happened at the vendor, in integer epoch milliseconds. */
  occurredAtMs: number;
}

/** A validated event. Produced only by validate.ts (from the wire) or db.ts (from stored rows). */
export type CallCenterEvent = EventBase &
  (
    | { type: 'call.queued'; callId: string; from: string; queue: string }
    | { type: 'call.ringing'; callId: string; agentId: string }
    | { type: 'call.answered'; callId: string; agentId: string }
    | { type: 'call.ended'; callId: string; reason: EndReason }
    | { type: 'agent.status_changed'; agentId: string; status: AgentStatus; name: string }
  );

/**
 * One call, as far as its events tell us. A field is null when no event has set it yet.
 * "First" means earliest `occurred_at`, ties broken by the lowest `event_id`.
 */
export interface CallState {
  callId: string;
  /** From the first `call.queued`. */
  from: string | null;
  queue: string | null;
  queuedAtMs: number | null;
  /** From the first `call.answered`; `agentId` is that event's agent. */
  answeredAtMs: number | null;
  agentId: string | null;
  /** From the first `call.ended`. */
  endedAtMs: number | null;
  endReason: EndReason | null;
}

/**
 * An agent that sent at least one `agent.status_changed`. Status and name come from the
 * latest one: latest `occurred_at`, ties broken by the highest `event_id`.
 */
export interface AgentState {
  agentId: string;
  name: string;
  status: AgentStatus;
  changedAtMs: number;
}

export interface RunState {
  /** Latest `occurred_at` of any event in the run: "now" on the simulated clock. Null if no events. */
  nowMs: number | null;
  /** Every distinct `call_id` seen in a call event, sorted by `callId`. */
  calls: CallState[];
  /** Agents with a status event, sorted by `agentId`. */
  agents: AgentState[];
}

/**
 * Derives the state of one run from its events. Pure, and the same result for any order
 * of `events`, including duplicates (same `eventId` more than once).
 */
export function deriveRunState(events: readonly CallCenterEvent[]): RunState {
  // Dedupe by eventId, then replay in (occurred_at, event_id) order. In that order,
  // "first" for a call means "set only if still null" and "latest" for an agent means
  // "always overwrite". Arrival order never matters.
  const unique = new Map(events.map((e) => [e.eventId, e]));
  const ordered = [...unique.values()].sort(byOccurrence);

  const calls = new Map<string, CallState>();
  const agents = new Map<string, AgentState>();
  let nowMs: number | null = null;

  for (const e of ordered) {
    nowMs = e.occurredAtMs; // ascending order: the last one is the latest
    if (e.type === 'agent.status_changed') {
      agents.set(e.agentId, {
        agentId: e.agentId,
        name: e.name,
        status: e.status,
        changedAtMs: e.occurredAtMs,
      });
      continue;
    }
    const call = calls.get(e.callId) ?? emptyCall(e.callId);
    calls.set(e.callId, call);
    if (e.type === 'call.queued' && call.queuedAtMs === null) {
      call.from = e.from;
      call.queue = e.queue;
      call.queuedAtMs = e.occurredAtMs;
    } else if (e.type === 'call.answered' && call.answeredAtMs === null) {
      call.answeredAtMs = e.occurredAtMs;
      call.agentId = e.agentId;
    } else if (e.type === 'call.ended' && call.endedAtMs === null) {
      call.endedAtMs = e.occurredAtMs;
      call.endReason = e.reason;
    }
    // call.ringing only makes the call exist.
  }

  return {
    nowMs,
    calls: [...calls.values()].sort((a, b) => compareStrings(a.callId, b.callId)),
    agents: [...agents.values()].sort((a, b) => compareStrings(a.agentId, b.agentId)),
  };
}

function byOccurrence(a: CallCenterEvent, b: CallCenterEvent): number {
  return a.occurredAtMs - b.occurredAtMs || compareStrings(a.eventId, b.eventId);
}

/** Plain code-unit comparison: deterministic, unlike localeCompare. */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function emptyCall(callId: string): CallState {
  return {
    callId,
    from: null,
    queue: null,
    queuedAtMs: null,
    answeredAtMs: null,
    agentId: null,
    endedAtMs: null,
    endReason: null,
  };
}
