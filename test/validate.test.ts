import { describe, expect, it } from 'vitest';
import { validateEvent } from '../src/server/validate.js';

const envelope = {
  event_id: 'r1-e1',
  run_id: 'r1',
  occurred_at: '2026-01-15T23:52:07.000Z',
};
const T = Date.parse(envelope.occurred_at);

const valid = {
  'call.queued': {
    ...envelope,
    type: 'call.queued',
    call_id: 'c1',
    data: { from: '+15550001234', queue: 'support' },
  },
  'call.ringing': { ...envelope, type: 'call.ringing', call_id: 'c1', agent_id: 'a1', data: {} },
  'call.answered': { ...envelope, type: 'call.answered', call_id: 'c1', agent_id: 'a1', data: {} },
  'call.ended': { ...envelope, type: 'call.ended', call_id: 'c1', data: { reason: 'abandoned' } },
  'agent.status_changed': {
    ...envelope,
    type: 'agent.status_changed',
    agent_id: 'a1',
    data: { status: 'break', name: 'Ada' },
  },
};

const without = (obj: Record<string, unknown>, key: string) =>
  Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));

function reasonOf(raw: unknown): string {
  const result = validateEvent(raw);
  if (result.kind !== 'invalid') throw new Error(`expected invalid, got ${result.kind}`);
  return result.reason;
}

describe('validateEvent: valid events', () => {
  it('turns each known type into a typed event', () => {
    const base = { eventId: 'r1-e1', runId: 'r1', occurredAtMs: T };
    expect(validateEvent(valid['call.queued'])).toEqual({
      kind: 'event',
      event: { ...base, type: 'call.queued', callId: 'c1', from: '+15550001234', queue: 'support' },
    });
    expect(validateEvent(valid['call.ringing'])).toEqual({
      kind: 'event',
      event: { ...base, type: 'call.ringing', callId: 'c1', agentId: 'a1' },
    });
    expect(validateEvent(valid['call.answered'])).toEqual({
      kind: 'event',
      event: { ...base, type: 'call.answered', callId: 'c1', agentId: 'a1' },
    });
    expect(validateEvent(valid['call.ended'])).toEqual({
      kind: 'event',
      event: { ...base, type: 'call.ended', callId: 'c1', reason: 'abandoned' },
    });
    expect(validateEvent(valid['agent.status_changed'])).toEqual({
      kind: 'event',
      event: { ...base, type: 'agent.status_changed', agentId: 'a1', status: 'break', name: 'Ada' },
    });
  });

  it('does not need data for ringing and answered', () => {
    expect(validateEvent(without(valid['call.answered'], 'data')).kind).toBe('event');
  });

  it('ignores extra fields', () => {
    expect(validateEvent({ ...valid['call.ringing'], extra: 1 }).kind).toBe('event');
  });

  it.each([
    ['2026-01-15T23:52:07Z', T],
    ['2026-01-15T23:52:07.5Z', T + 500],
    ['2026-01-15T23:52:07.123456Z', T + 123],
    ['2026-01-16T05:22:07+05:30', T],
    ['2026-01-15T18:52:07-05:00', T],
    ['2028-02-29T00:00:00Z', Date.UTC(2028, 1, 29)],
  ])('accepts occurred_at %s', (occurred_at, ms) => {
    const result = validateEvent({ ...valid['call.ringing'], occurred_at });
    expect(result.kind === 'event' && result.event.occurredAtMs).toBe(ms);
  });
});

describe('validateEvent: unknown types', () => {
  it('ignores a well-formed event of an unknown type', () => {
    expect(validateEvent({ ...envelope, type: 'call.transferred', data: 'anything' })).toEqual({
      kind: 'ignored',
      type: 'call.transferred',
    });
  });

  it('still requires the envelope', () => {
    expect(reasonOf({ ...without(envelope, 'event_id'), type: 'call.transferred' })).toMatch(
      /event_id/,
    );
  });
});

describe('validateEvent: invalid events', () => {
  it.each([null, [], 'text', 42, true])('rejects a body that is not an object: %j', (raw) => {
    expect(reasonOf(raw)).toMatch(/object/);
  });

  it.each(['event_id', 'run_id', 'type', 'occurred_at'])('rejects a missing %s', (key) => {
    expect(reasonOf(without(valid['call.ringing'], key))).toMatch(key);
  });

  it.each(['', '   ', 7, null])('rejects event_id %j', (event_id) => {
    expect(reasonOf({ ...valid['call.ringing'], event_id })).toMatch(/event_id/);
  });

  it.each([
    ['call.queued', 'call_id'],
    ['call.ringing', 'call_id'],
    ['call.ringing', 'agent_id'],
    ['call.answered', 'call_id'],
    ['call.answered', 'agent_id'],
    ['call.ended', 'call_id'],
    ['agent.status_changed', 'agent_id'],
  ] as const)('%s without %s', (type, key) => {
    expect(reasonOf(without(valid[type], key))).toMatch(key);
  });

  it.each([
    ['call.queued', { queue: 'support' }, /data\.from/],
    ['call.queued', { from: '+15550001234' }, /data\.queue/],
    ['call.ended', {}, /data\.reason/],
    ['call.ended', { reason: 'dropped' }, /data\.reason/],
    ['agent.status_changed', { name: 'Ada' }, /data\.status/],
    ['agent.status_changed', { status: 'lunch', name: 'Ada' }, /data\.status/],
    ['agent.status_changed', { status: 'break' }, /data\.name/],
  ] as const)('%s with data %j', (type, data, reason) => {
    expect(reasonOf({ ...valid[type], data })).toMatch(reason);
  });

  it.each(['call.queued', 'call.ended', 'agent.status_changed'] as const)(
    '%s without a data object',
    (type) => {
      expect(reasonOf(without(valid[type], 'data'))).toMatch(/data/);
      expect(reasonOf({ ...valid[type], data: [] })).toMatch(/data/);
    },
  );

  it.each([
    'not a date',
    '2026-01-15', // date only
    '2026-01-15T23:52:07', // no offset: would be read as server local time
    '2026-01-15 23:52:07Z', // space instead of T
    '2026-01-15T23:52:07z',
    '2026-02-30T00:00:00Z', // Date.parse rolls this over to March 2
    '2026-02-29T00:00:00Z', // not a leap year
    '2026-13-01T00:00:00Z',
    '2026-01-15T24:00:00Z',
    '2026-01-15T23:60:00Z',
    '2026-01-15T23:52:07+25:00',
    1768521127000,
    null,
  ])('rejects occurred_at %j', (occurred_at) => {
    expect(reasonOf({ ...valid['call.ringing'], occurred_at })).toMatch(/occurred_at/);
  });
});
