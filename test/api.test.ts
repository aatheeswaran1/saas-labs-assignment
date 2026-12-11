import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import { createPool, ensureSchema, listRuns, loadRunEvents } from '../src/server/db.js';
import { validateEvent } from '../src/server/validate.js';
import type { Dashboard } from '../src/server/view.js';

// Runs against a real Postgres, like webhook.test.ts. Each test uses its own run_id.
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://app:app@localhost:55432/app';
const SECRET = 'test-secret';

const config = loadConfig({ DATABASE_URL, WEBHOOK_SECRET: SECRET });
const pool = createPool(DATABASE_URL);
const app = buildApp({ config, pool });

beforeAll(async () => {
  await ensureSchema(pool, app.log, 1);
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

const newRun = () => `test-${randomUUID()}`;
const T0 = Date.parse('2026-01-15T23:50:00.000Z');
const iso = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();

/** Sends one event through the real webhook, signed, and expects it stored. */
async function send(event: Record<string, unknown>) {
  const body = JSON.stringify(event);
  const signature = 'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex');
  const res = await app.inject({
    method: 'POST',
    url: '/webhooks/calls',
    headers: { 'content-type': 'application/json', 'x-signature': signature },
    payload: body,
  });
  expect(res.statusCode).toBe(200);
}

/** A run with one of each outcome and two agents, as wire events. */
function scenario(runId: string) {
  let n = 0;
  const ev = (type: string, seconds: number, fields: Record<string, unknown>) => ({
    event_id: `${runId}-e${++n}`,
    run_id: runId,
    type,
    occurred_at: iso(seconds),
    data: {},
    ...fields,
  });
  const q = (callId: string, s: number) =>
    ev('call.queued', s, { call_id: callId, data: { from: '+15550001234', queue: 'support' } });
  return [
    ev('agent.status_changed', 0, { agent_id: 'a1', data: { status: 'available', name: 'Ada' } }),
    ev('agent.status_changed', 0, { agent_id: 'a2', data: { status: 'break', name: 'Bo' } }),
    // completed, waited 10s
    q('c1', 0),
    ev('call.ringing', 8, { call_id: 'c1', agent_id: 'a1' }),
    ev('call.answered', 10, { call_id: 'c1', agent_id: 'a1' }),
    ev('call.ended', 60, { call_id: 'c1', data: { reason: 'completed' } }),
    // abandoned
    q('c2', 5),
    ev('call.ended', 30, { call_id: 'c2', data: { reason: 'abandoned' } }),
    // in progress, waited 30s
    q('c3', 20),
    ev('call.answered', 50, { call_id: 'c3', agent_id: 'a1' }),
    ev('agent.status_changed', 51, { agent_id: 'a1', data: { status: 'on_call', name: 'Ada' } }),
    // waiting
    q('c4', 70),
  ];
}

describe('loadRunEvents', () => {
  it('reads back exactly the events the webhook validated', async () => {
    const runId = newRun();
    const wire = scenario(runId);
    for (const e of wire) await send(e);

    const expected = wire.map((e) => {
      const r = validateEvent(e);
      if (r.kind !== 'event') throw new Error('scenario event is invalid');
      return r.event;
    });
    const byId = (a: { eventId: string }, b: { eventId: string }) =>
      a.eventId.localeCompare(b.eventId);
    expect((await loadRunEvents(pool, runId)).sort(byId)).toEqual(expected.sort(byId));
  });

  it('returns nothing for an unknown run', async () => {
    expect(await loadRunEvents(pool, newRun())).toEqual([]);
  });
});

describe('GET /api/stats', () => {
  it('computes the contract from stored events, duplicates and order included', async () => {
    const runId = newRun();
    const wire = scenario(runId);
    for (const e of [...wire].reverse()) await send(e);
    for (const e of wire.slice(0, 5)) await send(e); // duplicate deliveries

    const res = await app.inject(`/api/stats?run_id=${encodeURIComponent(runId)}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      total_calls: 4,
      answered: 2,
      abandoned: 1,
      in_progress: 1,
      waiting: 1,
      avg_wait_seconds: 20,
      sla_percent: 33.3,
      agents: { available: 0, on_call: 1, break: 1, offline: 0 },
    });
  });

  it('returns all zeros for an unknown run', async () => {
    const res = await app.inject(`/api/stats?run_id=${newRun()}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      total_calls: 0,
      answered: 0,
      abandoned: 0,
      in_progress: 0,
      waiting: 0,
      avg_wait_seconds: 0,
      sla_percent: 0,
      agents: { available: 0, on_call: 0, break: 0, offline: 0 },
    });
  });

  it.each([
    ['missing', '/api/stats'],
    ['empty', '/api/stats?run_id='],
    ['blank', '/api/stats?run_id=%20'],
    ['repeated', '/api/stats?run_id=a&run_id=b'],
  ])('answers 400 when run_id is %s', async (_name, url) => {
    const res = await app.inject(url);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'run_id is required' });
  });
});

describe('listRuns and GET /api/runs', () => {
  it('lists runs most recently active first, with event counts', async () => {
    const older = newRun();
    const newer = newRun();
    for (const e of scenario(older).slice(0, 3)) await send(e);
    for (const e of scenario(newer).slice(0, 2)) await send(e);

    // A large limit: other test files create runs in parallel.
    const ours = (await listRuns(pool, 10_000)).filter(
      (r) => r.run_id === older || r.run_id === newer,
    );
    expect(ours.map((r) => [r.run_id, r.events])).toEqual([
      [newer, 2],
      [older, 3],
    ]);
  });

  it('serves the list as JSON', async () => {
    await send(scenario(newRun())[0] ?? {});
    const res = await app.inject('/api/runs');
    expect(res.statusCode).toBe(200);
    const { runs } = res.json<{
      runs: { run_id: string; events: number; last_received_at: string }[];
    }>();
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.length).toBeLessThanOrEqual(50);
    expect(runs[0]).toEqual({
      run_id: expect.any(String),
      events: expect.any(Number),
      last_received_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
    });
  });
});

describe('GET /api/dashboard', () => {
  it('builds the dashboard snapshot from stored events', async () => {
    const runId = newRun();
    for (const e of scenario(runId)) await send(e);
    const res = await app.inject(`/api/dashboard?run_id=${encodeURIComponent(runId)}`);
    expect(res.statusCode).toBe(200);
    const d = res.json<Dashboard>();
    expect(d.run_id).toBe(runId);
    expect(d.now_ms).toBe(T0 + 70_000);
    expect(d.sla_threshold_percent).toBe(80);
    expect(d.waiting).toEqual([{ call_id: 'c4', from: '…1234', queue: 'support', wait_ms: 0 }]);
    expect(d.recent.map((c) => [c.call_id, c.outcome])).toEqual([
      ['c1', 'answered'],
      ['c3', 'in_progress'],
      ['c2', 'abandoned'],
    ]);
  });

  it('answers 400 without run_id', async () => {
    expect((await app.inject('/api/dashboard')).statusCode).toBe(400);
  });
});

describe('GET /api/live (SSE)', () => {
  /** Reads SSE messages from a live response until `count` snapshots have arrived. */
  async function readSnapshots(res: Response, count: number): Promise<Dashboard[]> {
    const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader();
    if (!reader) throw new Error('no body');
    const snapshots: Dashboard[] = [];
    let buffer = '';
    while (snapshots.length < count) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let end: number;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (block.includes('event: snapshot') && data) snapshots.push(JSON.parse(data));
      }
    }
    await reader.cancel();
    return snapshots;
  }

  it('sends a snapshot on connect and a fresh one after a stored event', async () => {
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const runId = newRun();
    const [first, ...rest] = scenario(runId);
    if (first) await send(first);

    const res = await fetch(`${address}/api/live?run_id=${encodeURIComponent(runId)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream');

    const reading = readSnapshots(res, 2);
    await new Promise((r) => setTimeout(r, 100)); // let the connect snapshot go out first
    for (const e of rest) await send(e);
    const [onConnect, afterChange] = await reading;

    expect(onConnect?.stats.total_calls).toBe(0);
    expect(onConnect?.agents).toHaveLength(1);
    expect(afterChange?.run_id).toBe(runId);
    // Throttled: may not include every event yet, but it saw at least one more.
    expect(afterChange?.stats.total_calls).toBeGreaterThan(0);
  });

  it('answers 400 without run_id', async () => {
    expect((await app.inject('/api/live')).statusCode).toBe(400);
  });
});
