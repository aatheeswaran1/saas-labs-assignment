import { describe, expect, it } from 'vitest';
import type { AgentState, CallState, RunState } from '../src/server/state.js';
import { computeStats, waitMs } from '../src/server/stats.js';

// Built from hand-made RunState values, so these tests do not depend on deriveRunState.

const T0 = Date.parse('2026-01-15T23:50:00.000Z');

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
/** Queued at T0, answered `waitMs` later. */
const answeredAfter = (callId: string, wait: number, fields: Partial<CallState> = {}) =>
  call(callId, { queuedAtMs: T0, answeredAtMs: T0 + wait, agentId: 'a1', ...fields });
const agent = (agentId: string, status: AgentState['status']): AgentState => ({
  agentId,
  name: agentId,
  status,
  changedAtMs: T0,
});
const run = (calls: CallState[], agents: AgentState[] = []): RunState => ({
  nowMs: T0,
  calls,
  agents,
});

const ZERO_AGENTS = { available: 0, on_call: 0, break: 0, offline: 0 };

describe('computeStats', () => {
  it('returns all zeros for an empty run', () => {
    expect(computeStats({ nowMs: null, calls: [], agents: [] })).toEqual({
      total_calls: 0,
      answered: 0,
      abandoned: 0,
      in_progress: 0,
      waiting: 0,
      avg_wait_seconds: 0,
      sla_percent: 0,
      agents: ZERO_AGENTS,
    });
  });

  it('classifies each kind of call', () => {
    const stats = computeStats(
      run([
        answeredAfter('completed', 5000, { endedAtMs: T0 + 60_000, endReason: 'completed' }),
        answeredAfter('in-progress', 5000),
        call('abandoned', { queuedAtMs: T0, endedAtMs: T0 + 9000, endReason: 'abandoned' }),
        call('waiting', { queuedAtMs: T0 }),
      ]),
    );
    expect(stats).toMatchObject({
      total_calls: 4,
      answered: 2,
      abandoned: 1,
      in_progress: 1,
      waiting: 1,
    });
  });

  it('never counts an answered call as abandoned', () => {
    const stats = computeStats(
      run([answeredAfter('c1', 5000, { endedAtMs: T0 + 9000, endReason: 'abandoned' })]),
    );
    expect(stats).toMatchObject({
      answered: 1,
      abandoned: 0,
      in_progress: 0,
      waiting: 0,
      sla_percent: 100,
    });
  });

  it('counts a completed end without an answer in total only', () => {
    const stats = computeStats(
      run([call('c1', { queuedAtMs: T0, endedAtMs: T0 + 9000, endReason: 'completed' })]),
    );
    expect(stats).toEqual({
      total_calls: 1,
      answered: 0,
      abandoned: 0,
      in_progress: 0,
      waiting: 0,
      avg_wait_seconds: 0,
      sla_percent: 0,
      agents: ZERO_AGENTS,
    });
  });

  it('counts a call that only rang as waiting', () => {
    expect(computeStats(run([call('c1')]))).toMatchObject({ total_calls: 1, waiting: 1 });
  });

  it('puts waits of 19.999s and 20.000s within SLA and 20.001s outside', () => {
    const stats = computeStats(
      run([answeredAfter('c1', 19_999), answeredAfter('c2', 20_000), answeredAfter('c3', 20_001)]),
    );
    expect(stats.sla_percent).toBe(66.7);
    expect(stats.avg_wait_seconds).toBe(20);
  });

  it('matches the simulator sla_boundary shape', () => {
    const waits = [20_000, 20_000, 20_001, 20_001, 19_999, 5_000];
    const stats = computeStats(run(waits.map((w, i) => answeredAfter(`c${i}`, w))));
    expect(stats.sla_percent).toBe(66.7); // 4 of 6
    expect(stats.avg_wait_seconds).toBe(17.5); // 105001 / 6 ms
  });

  it('includes abandoned calls in the SLA denominator', () => {
    const stats = computeStats(
      run([
        answeredAfter('c1', 1000),
        call('c2', { queuedAtMs: T0, endedAtMs: T0 + 5000, endReason: 'abandoned' }),
      ]),
    );
    expect(stats.sla_percent).toBe(50);
    expect(stats.avg_wait_seconds).toBe(1);
  });

  it('leaves a call with no queued out of the average and outside SLA', () => {
    const stats = computeStats(
      run([answeredAfter('c1', 10_000), call('c2', { answeredAtMs: T0, agentId: 'a1' })]),
    );
    expect(stats).toMatchObject({ answered: 2, avg_wait_seconds: 10, sla_percent: 50 });
  });

  it('treats answered before queued like a missing queued', () => {
    const stats = computeStats(run([answeredAfter('c1', 10_000), answeredAfter('c2', -3000)]));
    expect(stats).toMatchObject({ answered: 2, avg_wait_seconds: 10, sla_percent: 50 });
  });

  it('returns 0 when nothing can be divided', () => {
    const stats = computeStats(run([call('c1', { answeredAtMs: T0 })]));
    expect(stats).toMatchObject({ answered: 1, avg_wait_seconds: 0, sla_percent: 0 });
  });

  it('rounds to 1 decimal only at the output', () => {
    // 1001 + 1001 + 1002 ms = 1.001333 s mean
    const stats = computeStats(
      run([answeredAfter('c1', 1001), answeredAfter('c2', 1001), answeredAfter('c3', 1002)]),
    );
    expect(stats.avg_wait_seconds).toBe(1);
  });

  it('counts agents by current status', () => {
    const stats = computeStats(
      run(
        [],
        [
          agent('a1', 'available'),
          agent('a2', 'available'),
          agent('a3', 'on_call'),
          agent('a4', 'break'),
          agent('a5', 'offline'),
        ],
      ),
    );
    expect(stats.agents).toEqual({ available: 2, on_call: 1, break: 1, offline: 1 });
  });
});

describe('waitMs', () => {
  it.each([
    ['answered after queued', answeredAfter('c', 1234), 1234],
    ['zero wait', answeredAfter('c', 0), 0],
    ['never answered', call('c', { queuedAtMs: T0 }), null],
    ['no queued', call('c', { answeredAtMs: T0 }), null],
    ['answered before queued', answeredAfter('c', -1), null],
  ])('%s', (_name, c, expected) => {
    expect(waitMs(c)).toBe(expected);
  });
});
