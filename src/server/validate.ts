import { AGENT_STATUSES, END_REASONS, type CallCenterEvent } from './state.js';

// Pure: parsed JSON in, a typed event (or the reason it was refused) out.

export type ValidationResult =
  | { kind: 'event'; event: CallCenterEvent }
  | { kind: 'ignored'; type: string } // well-formed envelope, event type we do not know
  | { kind: 'invalid'; reason: string };

type Obj = Record<string, unknown>;

class InvalidEvent extends Error {}

export function validateEvent(raw: unknown): ValidationResult {
  try {
    return check(raw);
  } catch (err) {
    if (err instanceof InvalidEvent) return { kind: 'invalid', reason: err.message };
    throw err;
  }
}

function check(raw: unknown): ValidationResult {
  if (!isObject(raw)) throw new InvalidEvent('body must be a JSON object');

  // The envelope is required for every event, known type or not.
  const base = {
    eventId: text(raw, 'event_id'),
    runId: text(raw, 'run_id'),
    occurredAtMs: timestamp(raw, 'occurred_at'),
  };
  const type = text(raw, 'type');

  switch (type) {
    case 'call.queued': {
      const data = dataOf(raw);
      const from = text(data, 'from', 'data.from');
      const queue = text(data, 'queue', 'data.queue');
      return event({ ...base, type, callId: text(raw, 'call_id'), from, queue });
    }
    case 'call.ringing':
    case 'call.answered':
      return event({ ...base, type, callId: text(raw, 'call_id'), agentId: text(raw, 'agent_id') });
    case 'call.ended': {
      const reason = oneOf(dataOf(raw), 'reason', END_REASONS, 'data.reason');
      return event({ ...base, type, callId: text(raw, 'call_id'), reason });
    }
    case 'agent.status_changed': {
      const data = dataOf(raw);
      const status = oneOf(data, 'status', AGENT_STATUSES, 'data.status');
      const name = text(data, 'name', 'data.name');
      return event({ ...base, type, agentId: text(raw, 'agent_id'), status, name });
    }
    default:
      return { kind: 'ignored', type };
  }
}

const event = (e: CallCenterEvent): ValidationResult => ({ kind: 'event', event: e });

function isObject(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(obj: Obj, key: string, label = key): string {
  const value = obj[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new InvalidEvent(`${label} must be a non-empty string`);
  }
  return value;
}

function oneOf<T extends string>(obj: Obj, key: string, allowed: readonly T[], label: string): T {
  const value = obj[key];
  const match = allowed.find((a) => a === value);
  if (match === undefined) throw new InvalidEvent(`${label} must be one of ${allowed.join(', ')}`);
  return match;
}

function dataOf(raw: Obj): Obj {
  if (!isObject(raw.data)) throw new InvalidEvent('data must be an object');
  return raw.data;
}

// Full date, time and an explicit offset. Date.parse alone is too lenient: it accepts
// "2026-01-15", rolls "2026-02-30" over into March, and reads a missing offset as local time.
const ISO_8601 =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

function timestamp(obj: Obj, key: string): number {
  const value = obj[key];
  const invalid = new InvalidEvent(`${key} must be an ISO-8601 timestamp with a time zone`);
  if (typeof value !== 'string') throw invalid;

  const m = ISO_8601.exec(value);
  if (!m) throw invalid;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) throw invalid;

  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw invalid;
  return ms;
}
