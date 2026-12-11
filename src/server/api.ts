import type { FastifyPluginAsync } from 'fastify';
import type pg from 'pg';
import { listRuns, loadRunEvents } from './db.js';
import { deriveRunState } from './state.js';
import { computeStats } from './stats.js';

export interface ApiOptions {
  pool: pg.Pool;
}

/** Read endpoints for the dashboard and the stats checks. State is derived on every request. */
export const apiRoutes: FastifyPluginAsync<ApiOptions> = async (app, { pool }) => {
  app.get('/api/stats', async (req, reply) => {
    const runId = runIdFrom(req.query);
    if (!runId) return reply.code(400).send({ error: 'run_id is required' });
    // An unknown run has no events and so gives all zeros, as the contract asks.
    return computeStats(deriveRunState(await loadRunEvents(pool, runId)));
  });

  app.get('/api/runs', async () => ({ runs: await listRuns(pool) }));
};

/** The `run_id` query parameter, if it is a single non-empty string. */
function runIdFrom(query: unknown): string | undefined {
  if (typeof query !== 'object' || query === null || !('run_id' in query)) return undefined;
  const { run_id } = query;
  return typeof run_id === 'string' && run_id.trim() !== '' ? run_id : undefined;
}
