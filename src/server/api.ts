import type { ServerResponse } from 'node:http';
import type { FastifyPluginAsync } from 'fastify';
import type pg from 'pg';
import { listRuns, loadRunEvents } from './db.js';
import type { LiveHub, SseMessage } from './live.js';
import { deriveRunState } from './state.js';
import { computeStats } from './stats.js';
import { buildDashboard, type Dashboard } from './view.js';

export interface ApiOptions {
  pool: pg.Pool;
  hub: LiveHub;
  slaThresholdPercent: number;
}

/** Loads a run and builds its dashboard snapshot. Used by GET /api/dashboard and the hub. */
export async function loadDashboard(
  pool: pg.Pool,
  runId: string,
  slaThresholdPercent: number,
): Promise<Dashboard> {
  const state = deriveRunState(await loadRunEvents(pool, runId));
  return buildDashboard(runId, state, slaThresholdPercent);
}

/** Read endpoints for the dashboard and the stats checks. State is derived on every request. */
export const apiRoutes: FastifyPluginAsync<ApiOptions> = async (
  app,
  { pool, hub, slaThresholdPercent },
) => {
  app.get('/api/stats', async (req, reply) => {
    const runId = runIdFrom(req.query);
    if (!runId) return reply.code(400).send({ error: 'run_id is required' });
    // An unknown run has no events and so gives all zeros, as the contract asks.
    return computeStats(deriveRunState(await loadRunEvents(pool, runId)));
  });

  app.get('/api/runs', async () => ({ runs: await listRuns(pool) }));

  app.get('/api/dashboard', async (req, reply) => {
    const runId = runIdFrom(req.query);
    if (!runId) return reply.code(400).send({ error: 'run_id is required' });
    return loadDashboard(pool, runId, slaThresholdPercent);
  });

  // Open SSE responses, so shutdown can end them (otherwise app.close() waits forever).
  const streams = new Set<ServerResponse>();
  app.addHook('preClose', async () => {
    for (const res of streams) res.end();
  });

  // Server-Sent Events: a snapshot on connect, then after every change (throttled), plus pings.
  app.get('/api/live', (req, reply) => {
    const runId = runIdFrom(req.query);
    if (!runId) return reply.code(400).send({ error: 'run_id is required' });

    reply.hijack(); // we write the stream ourselves
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no', // ask proxies not to buffer the stream
    });
    res.write('retry: 2000\n\n'); // browser reconnect delay
    streams.add(res);

    const send = (m: SseMessage) => {
      if (!res.writableEnded) res.write(`event: ${m.event}\ndata: ${JSON.stringify(m.data)}\n\n`);
    };
    const unsubscribe = hub.subscribe(runId, send);
    res.on('close', () => {
      unsubscribe();
      streams.delete(res);
    });
  });
};

/** The `run_id` query parameter, if it is a single non-empty string. */
function runIdFrom(query: unknown): string | undefined {
  if (typeof query !== 'object' || query === null || !('run_id' in query)) return undefined;
  const { run_id } = query;
  return typeof run_id === 'string' && run_id.trim() !== '' ? run_id : undefined;
}
