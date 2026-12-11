import pg from 'pg';
import type { FastifyBaseLogger } from 'fastify';

// All SQL lives in this file.

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS events (
    run_id      text        NOT NULL,
    event_id    text        NOT NULL,
    type        text        NOT NULL,
    occurred_at timestamptz NOT NULL,
    call_id     text,
    agent_id    text,
    data        jsonb       NOT NULL DEFAULT '{}',
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (run_id, event_id)
  )`;

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000 });
}

/** Creates the schema, retrying with backoff until the database accepts connections. */
export async function ensureSchema(
  pool: pg.Pool,
  log: FastifyBaseLogger,
  maxAttempts = 30,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query(SCHEMA);
      log.info('database schema ready');
      return;
    } catch (err) {
      if (attempt >= maxAttempts) throw err;
      const delayMs = Math.min(1000 * attempt, 5000);
      log.warn({ attempt, delayMs, err: String(err) }, 'database not ready, retrying');
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
