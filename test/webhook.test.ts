import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import { createPool, ensureSchema } from '../src/server/db.js';
import { verifySignature } from '../src/server/webhook.js';

// Runs against a real Postgres: the compose `db` service locally, a service container in CI.
// Every test uses its own run_id, so no cleanup is needed and a dev database is safe to use.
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

const sign = (body: string, secret = SECRET) =>
  'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

/** `signature: null` sends no X-Signature header. */
function post(body: string, signature: string | null = sign(body)) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (signature !== null) headers['x-signature'] = signature;
  return app.inject({ method: 'POST', url: '/webhooks/calls', headers, payload: body });
}

function answered(runId: string, n = 1) {
  return JSON.stringify({
    event_id: `${runId}-e${n}`,
    run_id: runId,
    type: 'call.answered',
    occurred_at: '2026-01-15T23:52:07.000Z',
    call_id: `${runId}-c1`,
    agent_id: 'a1',
    data: {},
  });
}

async function rowsFor(runId: string) {
  const { rows } = await pool.query('SELECT * FROM events WHERE run_id = $1', [runId]);
  return rows;
}

const newRun = () => `test-${randomUUID()}`;

describe('verifySignature', () => {
  const body = Buffer.from('{"a":1}');
  it.each([
    ['correct', sign('{"a":1}'), true],
    [
      'uppercase hex',
      sign('{"a":1}')
        .replace(/[a-f]/g, (c) => c.toUpperCase())
        .replace('SHA', 'sha'),
      true,
    ],
    ['other secret', sign('{"a":1}', 'other'), false],
    ['other body', sign('{"a":2}'), false],
    ['no prefix', sign('{"a":1}').slice('sha256='.length), false],
    ['truncated', sign('{"a":1}').slice(0, -2), false],
    ['empty', '', false],
    ['missing', undefined, false],
    ['sent twice', [sign('{"a":1}'), sign('{"a":1}')], false],
  ])('%s', (_name, header, ok) => {
    expect(verifySignature(SECRET, body, header)).toBe(ok);
  });
});

describe('POST /webhooks/calls', () => {
  it('stores a valid event and answers 2xx', async () => {
    const runId = newRun();
    const res = await post(answered(runId));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'stored' });
    const rows = await rowsFor(runId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event_id: `${runId}-e1`,
      type: 'call.answered',
      call_id: `${runId}-c1`,
      agent_id: 'a1',
      occurred_at: new Date('2026-01-15T23:52:07.000Z'),
    });
  });

  it('stores type-specific fields in data', async () => {
    const runId = newRun();
    const body = JSON.stringify({
      event_id: `${runId}-e1`,
      run_id: runId,
      type: 'agent.status_changed',
      occurred_at: '2026-01-15T23:50:00Z',
      agent_id: 'a1',
      data: { status: 'on_call', name: 'Ada' },
    });
    expect((await post(body)).statusCode).toBe(200);
    const [row] = await rowsFor(runId);
    expect(row).toMatchObject({
      call_id: null,
      agent_id: 'a1',
      data: { status: 'on_call', name: 'Ada' },
    });
  });

  it('accepts a sequential duplicate and keeps one row', async () => {
    const runId = newRun();
    const body = answered(runId);
    await post(body);
    const res = await post(body);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'duplicate' });
    expect(await rowsFor(runId)).toHaveLength(1);
  });

  it('keeps exactly one row for concurrent duplicates', async () => {
    const runId = newRun();
    const body = answered(runId);
    const responses = await Promise.all(Array.from({ length: 20 }, () => post(body)));

    expect(responses.map((r) => r.statusCode)).toEqual(Array(20).fill(200));
    expect(responses.filter((r) => r.json().status === 'stored')).toHaveLength(1);
    expect(await rowsFor(runId)).toHaveLength(1);
  });

  it('treats the same event_id in another run as a different event', async () => {
    const runA = newRun();
    const runB = newRun();
    const a = answered(runA);
    await post(a);
    await post(a.replaceAll(runA, runB));
    expect(await rowsFor(runA)).toHaveLength(1);
    expect(await rowsFor(runB)).toHaveLength(1);
  });

  describe('signature', () => {
    it.each([
      ['missing', null],
      ['wrong secret', sign('{}', 'wrong-secret')],
      ['garbage', 'sha256=not-hex'],
    ])('rejects a %s signature with 401 and stores nothing', async (_name, signature) => {
      const runId = newRun();
      const res = await post(answered(runId), signature);
      expect(res.statusCode).toBe(401);
      expect(await rowsFor(runId)).toHaveLength(0);
    });

    it('rejects a body changed after signing', async () => {
      const runId = newRun();
      const body = answered(runId);
      const res = await post(body.replace('a1', 'a2'), sign(body));
      expect(res.statusCode).toBe(401);
      expect(await rowsFor(runId)).toHaveLength(0);
    });

    it('checks the signature before parsing: unsigned junk is 401, not 400', async () => {
      expect((await post('{not json', null)).statusCode).toBe(401);
    });

    it('verifies the raw bytes, not re-serialised JSON', async () => {
      const runId = newRun();
      // Whitespace and key order that JSON.stringify would not reproduce.
      const body = `{ "run_id":"${runId}",  "event_id":"${runId}-e1", "type":"call.ringing",
        "occurred_at":"2026-01-15T23:52:07Z", "call_id":"c1", "agent_id":"a1" }`;
      expect((await post(body)).statusCode).toBe(200);
      expect(await rowsFor(runId)).toHaveLength(1);
    });

    it('does not depend on the content type', async () => {
      const runId = newRun();
      const body = answered(runId);
      const res = await app.inject({
        method: 'POST',
        url: '/webhooks/calls',
        headers: { 'content-type': 'text/plain', 'x-signature': sign(body) },
        payload: body,
      });
      expect(res.statusCode).toBe(200);
    });
  });

  describe('malformed bodies', () => {
    it.each([
      ['invalid JSON', '{"event_id":'],
      ['empty body', ''],
      ['not an object', '[1,2]'],
    ])('rejects %s with 400', async (_name, body) => {
      const res = await post(body);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toHaveProperty('error');
    });

    it('rejects a missing required field with 400 and stores nothing', async () => {
      const runId = newRun();
      const event = JSON.parse(answered(runId)) as Record<string, unknown>;
      delete event.agent_id;
      const res = await post(JSON.stringify(event));
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatch(/agent_id/);
      expect(await rowsFor(runId)).toHaveLength(0);
    });

    it('rejects an unparseable occurred_at with 400 and stores nothing', async () => {
      const runId = newRun();
      const res = await post(
        answered(runId).replace('2026-01-15T23:52:07.000Z', '2026-02-30T00:00:00Z'),
      );
      expect(res.statusCode).toBe(400);
      expect(await rowsFor(runId)).toHaveLength(0);
    });

    it('rejects a body over 64 KB with 413', async () => {
      const body = JSON.stringify({ padding: 'x'.repeat(64 * 1024) });
      const res = await post(body);
      expect(res.statusCode).toBe(413);
      expect(res.json()).toEqual({ error: expect.any(String) });
    });
  });

  it('answers 2xx to an unknown event type and does not store it', async () => {
    const runId = newRun();
    const body = answered(runId).replace('call.answered', 'call.transferred');
    const res = await post(body);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ignored' });
    expect(await rowsFor(runId)).toHaveLength(0);
  });

  it('answers 500 without details when the database fails', async () => {
    const broken = createPool('postgres://app:app@localhost:1/none');
    const brokenApp = buildApp({ config, pool: broken });
    const body = answered(newRun());
    const res = await brokenApp.inject({
      method: 'POST',
      url: '/webhooks/calls',
      headers: { 'content-type': 'application/json', 'x-signature': sign(body) },
      payload: body,
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'internal error' });
    await brokenApp.close();
    await broken.end();
  });
});
