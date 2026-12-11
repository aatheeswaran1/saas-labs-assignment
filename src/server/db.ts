import pg from 'pg';
import type { FastifyBaseLogger } from 'fastify';
import type { CallCenterEvent } from './state.js';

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

/** Splits a typed event into the columns we store. Type-specific fields go in `data`. */
function toRow(e: CallCenterEvent) {
  switch (e.type) {
    case 'call.queued':
      return { callId: e.callId, agentId: null, data: { from: e.from, queue: e.queue } };
    case 'call.ringing':
    case 'call.answered':
      return { callId: e.callId, agentId: e.agentId, data: {} };
    case 'call.ended':
      return { callId: e.callId, agentId: null, data: { reason: e.reason } };
    case 'agent.status_changed':
      return { callId: null, agentId: e.agentId, data: { status: e.status, name: e.name } };
  }
}

/**
 * Stores an event once. Returns false if (run_id, event_id) was already stored.
 * A single statement autocommits, so when this resolves the event is durable.
 */
export async function insertEvent(pool: pg.Pool, e: CallCenterEvent): Promise<boolean> {
  const { callId, agentId, data } = toRow(e);
  const result = await pool.query(
    `INSERT INTO events (run_id, event_id, type, occurred_at, call_id, agent_id, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (run_id, event_id) DO NOTHING`,
    [e.runId, e.eventId, e.type, new Date(e.occurredAtMs), callId, agentId, data],
  );
  return result.rowCount === 1;
}
