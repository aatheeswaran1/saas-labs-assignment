import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';

const env = { DATABASE_URL: 'postgres://nowhere.invalid/none', WEBHOOK_SECRET: 'test-secret' };

describe('GET /health', () => {
  it('answers ok without touching the database', async () => {
    // The pool points at a host that does not exist; any query would fail.
    const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
    const app = buildApp({ config: loadConfig(env), pool });

    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(pool.totalCount).toBe(0);
    await app.close();
  });
});

describe('loadConfig', () => {
  it('refuses to start without WEBHOOK_SECRET', () => {
    expect(() => loadConfig({ DATABASE_URL: env.DATABASE_URL })).toThrow(/WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...env, WEBHOOK_SECRET: '   ' })).toThrow(/WEBHOOK_SECRET/);
  });

  it('applies defaults and parses numbers', () => {
    const config = loadConfig({ ...env, SLA_THRESHOLD_PERCENT: '75' });
    expect(config.port).toBe(3000);
    expect(config.slaThresholdPercent).toBe(75);
    expect(config.anthropicApiKey).toBeUndefined();
  });

  it('rejects a non-numeric PORT', () => {
    expect(() => loadConfig({ ...env, PORT: 'abc' })).toThrow(/PORT/);
  });
});
