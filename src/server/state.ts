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
