import { describe, expect, it } from 'vitest';
import type { CallState, RunState } from '../src/server/state.js';
import { buildDashboard, maskPhone, outcome, RECENT_LIMIT } from '../src/server/view.js';

const T0 = Date.parse('2026-01-15T23:50:00.000Z');
const at = (seconds: number) => T0 + seconds * 1000;

function call(callId: string, fields: Partial<CallState> = {}): CallState {
  return {
    callId,
    from: null,
    queue: null,
    queuedAtMs: null,
    answeredAtMs: null,
    agentId: null,
    endedAtMs: null,
    endReason: null,
    ...fields,
  };
}

const run = (calls: CallState[], nowMs: number | null = at(100)): RunState => ({
  nowMs,
  calls,
  agents: [],
});

describe('maskPhone', () => {
  it('keeps only the last 4 digits', () => {
    expect(maskPhone('+15550001234')).toBe('…1234');
  });
  it('leaves short or missing values alone', () => {
    expect(maskPhone('123')).toBe('123');
    expect(maskPhone(null)).toBeNull();
  });
});

describe('outcome', () => {
  it.each([
    ['in_progress', { answeredAtMs: at(1) }],
    ['answered', { answeredAtMs: at(1), endedAtMs: at(2), endReason: 'completed' }],
    // Answered wins, as in the stats.
    ['answered', { answeredAtMs: at(1), endedAtMs: at(2), endReason: 'abandoned' }],
    ['abandoned', { endedAtMs: at(2), endReason: 'abandoned' }],
    ['ended', { endedAtMs: at(2), endReason: 'completed' }],
  ] as const)('%s for %o', (expected, fields) => {
    expect(outcome(call('c', fields))).toBe(expected);
  });
});

describe('buildDashboard', () => {
  it('lists waiting calls longest wait first, measured against the run clock', () => {
    const state = run([
      call('c1', { queuedAtMs: at(90), from: '+15550001111', queue: 'support' }),
      call('c2', { queuedAtMs: at(40) }),
      call('c3'), // ringing only: waiting, no known wait
      call('c4', { queuedAtMs: at(10), answeredAtMs: at(20) }), // not waiting
    ]);
    expect(buildDashboard('r1', state, 80).waiting).toEqual([
      { call_id: 'c2', from: null, queue: null, wait_ms: 60_000 },
      { call_id: 'c1', from: '…1111', queue: 'support', wait_ms: 10_000 },
      { call_id: 'c3', from: null, queue: null, wait_ms: null },
    ]);
  });

  it('lists recent calls newest activity first, with outcome and wait', () => {
    const state = run([
      call('c1', { queuedAtMs: at(0), answeredAtMs: at(15), agentId: 'a1' }),
      call('c2', { queuedAtMs: at(5), endedAtMs: at(30), endReason: 'abandoned' }),
      call('c3', { queuedAtMs: at(50) }), // waiting: not recent
      call('c4', { answeredAtMs: at(20), endedAtMs: at(90), endReason: 'completed' }),
    ]);
    expect(buildDashboard('r1', state, 80).recent).toEqual([
      { call_id: 'c4', outcome: 'answered', agent_id: null, wait_ms: null, at_ms: at(90) },
      { call_id: 'c2', outcome: 'abandoned', agent_id: null, wait_ms: null, at_ms: at(30) },
      { call_id: 'c1', outcome: 'in_progress', agent_id: 'a1', wait_ms: 15_000, at_ms: at(15) },
    ]);
  });

  it(`keeps only the ${RECENT_LIMIT} most recent calls`, () => {
    const calls = Array.from({ length: RECENT_LIMIT + 5 }, (_, i) =>
      call(`c${String(i).padStart(2, '0')}`, { answeredAtMs: at(i) }),
    );
    const recent = buildDashboard('r1', run(calls), 80).recent;
    expect(recent).toHaveLength(RECENT_LIMIT);
    expect(recent[0]?.at_ms).toBe(at(RECENT_LIMIT + 4));
  });

  it('carries stats, agents, the run clock and the SLA threshold', () => {
    const state: RunState = {
      nowMs: at(5),
      calls: [call('c1', { queuedAtMs: at(0) })],
      agents: [{ agentId: 'a1', name: 'Ada', status: 'break', changedAtMs: at(3) }],
    };
    const d = buildDashboard('r1', state, 75);
    expect(d.run_id).toBe('r1');
    expect(d.now_ms).toBe(at(5));
    expect(d.sla_threshold_percent).toBe(75);
    expect(d.stats.waiting).toBe(1);
    expect(d.agents).toEqual([{ agent_id: 'a1', name: 'Ada', status: 'break', since_ms: at(3) }]);
  });

  it('is empty, not an error, for a run with no events', () => {
    const d = buildDashboard('r1', { nowMs: null, calls: [], agents: [] }, 80);
    expect(d).toMatchObject({ now_ms: null, waiting: [], agents: [], recent: [] });
    expect(d.stats.total_calls).toBe(0);
  });
});
