import { describe, expect, it } from 'vitest';
import {
  deriveRunState,
  type AgentStatus,
  type CallCenterEvent,
  type CallState,
  type EndReason,
  type RunState,
} from '../src/server/state.js';

// The spec for deriveRunState. Every scenario is checked in the given order and through
// SHUFFLES seeded permutations with random duplicates: the result must never change.

const T0 = Date.parse('2026-01-15T23:50:00.000Z');
const at = (seconds: number) => T0 + seconds * 1000;
const base = (eventId: string, seconds: number) => ({
  eventId,
  runId: 'r1',
  occurredAtMs: at(seconds),
});

const queued = (
  id: string,
  s: number,
  callId: string,
  from = '+15550001234',
  queue = 'support',
): CallCenterEvent => ({
  ...base(id, s),
  type: 'call.queued',
  callId,
  from,
  queue,
});
const ringing = (id: string, s: number, callId: string, agentId: string): CallCenterEvent => ({
  ...base(id, s),
  type: 'call.ringing',
  callId,
  agentId,
});
const answered = (id: string, s: number, callId: string, agentId: string): CallCenterEvent => ({
  ...base(id, s),
  type: 'call.answered',
  callId,
  agentId,
});
const ended = (id: string, s: number, callId: string, reason: EndReason): CallCenterEvent => ({
  ...base(id, s),
  type: 'call.ended',
  callId,
  reason,
});
const status = (
  id: string,
  s: number,
  agentId: string,
  st: AgentStatus,
  name = 'Ada',
): CallCenterEvent => ({
  ...base(id, s),
  type: 'agent.status_changed',
  agentId,
  status: st,
  name,
});

/** A call with nothing known yet; override what the events set. */
const call = (callId: string, fields: Partial<CallState> = {}): CallState => ({
  callId,
  from: null,
  queue: null,
  queuedAtMs: null,
  answeredAtMs: null,
  agentId: null,
  endedAtMs: null,
  endReason: null,
  ...fields,
});

/** Small seeded PRNG so a failing shuffle is reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A copy of `events` with up to as many again duplicated, in a random order. */
function shuffledWithDuplicates(
  events: readonly CallCenterEvent[],
  seed: number,
): CallCenterEvent[] {
  const rand = mulberry32(seed);
  const out = [...events];
  const dupes = Math.floor(rand() * (events.length + 1));
  for (let i = 0; i < dupes; i++) {
    const e = events[Math.floor(rand() * events.length)];
    if (e) out.push({ ...e }); // a fresh object: duplicates are equal by eventId, not identity
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as CallCenterEvent, out[i] as CallCenterEvent];
  }
  return out;
}

const SHUFFLES = 50;

/** Asserts the expected state for the events as given and for every shuffle of them. */
function expectState(events: readonly CallCenterEvent[], expected: RunState) {
  expect(deriveRunState(events)).toEqual(expected);
  for (let seed = 1; seed <= SHUFFLES; seed++) {
    expect(deriveRunState(shuffledWithDuplicates(events, seed)), `seed ${seed}`).toEqual(expected);
  }
}

describe('deriveRunState: calls', () => {
  it('returns an empty state for no events', () => {
    expect(deriveRunState([])).toEqual({ nowMs: null, calls: [], agents: [] });
  });

  it('follows a full call: queued, ringing, answered, ended', () => {
    expectState(
      [
        queued('e1', 0, 'c1', '+15550009999', 'sales'),
        ringing('e2', 10, 'c1', 'a1'),
        answered('e3', 12, 'c1', 'a1'),
        ended('e4', 90, 'c1', 'completed'),
      ],
      {
        nowMs: at(90),
        calls: [
          call('c1', {
            from: '+15550009999',
            queue: 'sales',
            queuedAtMs: at(0),
            answeredAtMs: at(12),
            agentId: 'a1',
            endedAtMs: at(90),
            endReason: 'completed',
          }),
        ],
        agents: [],
      },
    );
  });

  it('keeps a queued call open: nothing answered or ended', () => {
    expectState([queued('e1', 0, 'c1')], {
      nowMs: at(0),
      calls: [call('c1', { from: '+15550001234', queue: 'support', queuedAtMs: at(0) })],
      agents: [],
    });
  });

  it('counts a call whose only event is ringing', () => {
    expectState([ringing('e1', 5, 'c1', 'a1')], { nowMs: at(5), calls: [call('c1')], agents: [] });
  });

  it('handles a call with no queued event', () => {
    expectState([answered('e1', 10, 'c1', 'a1'), ended('e2', 60, 'c1', 'completed')], {
      nowMs: at(60),
      calls: [
        call('c1', {
          answeredAtMs: at(10),
          agentId: 'a1',
          endedAtMs: at(60),
          endReason: 'completed',
        }),
      ],
      agents: [],
    });
  });

  it('handles a call whose only event is ended + abandoned', () => {
    expectState([ended('e1', 30, 'c1', 'abandoned')], {
      nowMs: at(30),
      calls: [call('c1', { endedAtMs: at(30), endReason: 'abandoned' })],
      agents: [],
    });
  });

  it('keeps both answered and an abandoned end (stats decide that answered wins)', () => {
    expectState(
      [queued('e1', 0, 'c1'), answered('e2', 5, 'c1', 'a1'), ended('e3', 50, 'c1', 'abandoned')],
      {
        nowMs: at(50),
        calls: [
          call('c1', {
            from: '+15550001234',
            queue: 'support',
            queuedAtMs: at(0),
            answeredAtMs: at(5),
            agentId: 'a1',
            endedAtMs: at(50),
            endReason: 'abandoned',
          }),
        ],
        agents: [],
      },
    );
  });

  it('ignores ringing that arrives after the call ended', () => {
    // Shuffles cover arrival order; here ringing is also later on the vendor clock.
    expectState(
      [
        queued('e1', 0, 'c1'),
        answered('e2', 5, 'c1', 'a1'),
        ended('e3', 40, 'c1', 'completed'),
        ringing('e4', 45, 'c1', 'a2'),
      ],
      {
        nowMs: at(45),
        calls: [
          call('c1', {
            from: '+15550001234',
            queue: 'support',
            queuedAtMs: at(0),
            answeredAtMs: at(5),
            agentId: 'a1',
            endedAtMs: at(40),
            endReason: 'completed',
          }),
        ],
        agents: [],
      },
    );
  });

  it('records a completed end without an answer as is (decision: counted in total only)', () => {
    expectState([queued('e1', 0, 'c1'), ended('e2', 30, 'c1', 'completed')], {
      nowMs: at(30),
      calls: [
        call('c1', {
          from: '+15550001234',
          queue: 'support',
          queuedAtMs: at(0),
          endedAtMs: at(30),
          endReason: 'completed',
        }),
      ],
      agents: [],
    });
  });

  it('records answered before queued as is (decision: stats treat it as no wait)', () => {
    expectState([queued('e1', 10, 'c1'), answered('e2', 4, 'c1', 'a1')], {
      nowMs: at(10),
      calls: [
        call('c1', {
          from: '+15550001234',
          queue: 'support',
          queuedAtMs: at(10),
          answeredAtMs: at(4),
          agentId: 'a1',
        }),
      ],
      agents: [],
    });
  });

  it('takes the first of each call event by occurred_at when there are several', () => {
    expectState(
      [
        queued('e5', 3, 'c1', '+15550000002', 'late'),
        queued('e1', 1, 'c1', '+15550000001', 'early'),
        answered('e6', 20, 'c1', 'a2'),
        answered('e2', 10, 'c1', 'a1'),
        ended('e7', 80, 'c1', 'completed'),
        ended('e3', 70, 'c1', 'abandoned'),
      ],
      {
        nowMs: at(80),
        calls: [
          call('c1', {
            from: '+15550000001',
            queue: 'early',
            queuedAtMs: at(1),
            answeredAtMs: at(10),
            agentId: 'a1',
            endedAtMs: at(70),
            endReason: 'abandoned',
          }),
        ],
        agents: [],
      },
    );
  });

  it('breaks a tie on equal occurred_at by the lowest event_id', () => {
    expectState([answered('e9', 10, 'c1', 'a9'), answered('e10', 10, 'c1', 'a10')], {
      // 'e10' < 'e9' as strings
      nowMs: at(10),
      calls: [call('c1', { answeredAtMs: at(10), agentId: 'a10' })],
      agents: [],
    });
  });

  it('collapses duplicate deliveries of the same event', () => {
    const e = queued('e1', 0, 'c1');
    expectState([e, { ...e }, { ...e }], {
      nowMs: at(0),
      calls: [call('c1', { from: '+15550001234', queue: 'support', queuedAtMs: at(0) })],
      agents: [],
    });
  });

  it('sorts calls by callId', () => {
    expectState([queued('e1', 0, 'c2'), queued('e2', 1, 'c1'), queued('e3', 2, 'c3')], {
      nowMs: at(2),
      calls: ['c1', 'c2', 'c3'].map((id, i) =>
        call(id, { from: '+15550001234', queue: 'support', queuedAtMs: at([1, 0, 2][i] ?? 0) }),
      ),
      agents: [],
    });
  });
});

describe('deriveRunState: agents', () => {
  it('uses the latest status_changed by occurred_at, not arrival order', () => {
    expectState(
      [
        status('e1', 0, 'a1', 'available'),
        status('e3', 30, 'a1', 'break'),
        status('e2', 10, 'a1', 'on_call'),
      ],
      {
        nowMs: at(30),
        calls: [],
        agents: [{ agentId: 'a1', name: 'Ada', status: 'break', changedAtMs: at(30) }],
      },
    );
  });

  it('breaks a tie on equal occurred_at by the highest event_id, name included', () => {
    expectState(
      [status('e1', 10, 'a1', 'available', 'Ada'), status('e2', 10, 'a1', 'offline', 'Ada L.')],
      {
        nowMs: at(10),
        calls: [],
        agents: [{ agentId: 'a1', name: 'Ada L.', status: 'offline', changedAtMs: at(10) }],
      },
    );
  });

  it('leaves out an agent that never sent a status event', () => {
    expectState([status('e1', 0, 'a1', 'available'), answered('e2', 5, 'c1', 'a2')], {
      nowMs: at(5),
      calls: [call('c1', { answeredAtMs: at(5), agentId: 'a2' })],
      agents: [{ agentId: 'a1', name: 'Ada', status: 'available', changedAtMs: at(0) }],
    });
  });

  it('sorts agents by agentId', () => {
    expectState([status('e1', 0, 'a2', 'break', 'Bo'), status('e2', 0, 'a1', 'on_call', 'Al')], {
      nowMs: at(0),
      calls: [],
      agents: [
        { agentId: 'a1', name: 'Al', status: 'on_call', changedAtMs: at(0) },
        { agentId: 'a2', name: 'Bo', status: 'break', changedAtMs: at(0) },
      ],
    });
  });
});

describe('deriveRunState: now', () => {
  it('is the latest occurred_at of any event, agent events included', () => {
    expectState([queued('e1', 0, 'c1'), status('e2', 99, 'a1', 'available')], {
      nowMs: at(99),
      calls: [call('c1', { from: '+15550001234', queue: 'support', queuedAtMs: at(0) })],
      agents: [{ agentId: 'a1', name: 'Ada', status: 'available', changedAtMs: at(99) }],
    });
  });
});
