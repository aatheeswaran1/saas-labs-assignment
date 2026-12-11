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
  // Written by the user (see CLAUDE.md). test/state.test.ts is the spec.
  throw new Error(`deriveRunState not implemented (${events.length} events)`);
}
