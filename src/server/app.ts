import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import type pg from 'pg';
import type { Config } from './config.js';
import { apiRoutes, loadDashboard } from './api.js';
import { createLiveHub } from './live.js';
import { webhookRoutes } from './webhook.js';

export interface AppDeps {
  config: Config;
  pool: pg.Pool;
  logger?: FastifyServerOptions['logger'];
  webDir?: string;
}

export const loggerOptions = {
  level: 'info',
  // Belt and braces: we never log headers or bodies, but if we ever do, these stay hidden.
  redact: ['req.headers["x-signature"]', 'req.headers.authorization'],
};

/** Builds the app without starting it. Tests call this and use app.inject(). */
export function buildApp({ config, pool, logger = false, webDir = resolve('dist/web') }: AppDeps) {
  const app = Fastify({ logger, bodyLimit: 64 * 1024 });

  // Client errors (413 body too large, 415, ...) keep their status and short message.
  // Anything else is ours: log it, and do not leak details to the caller.
  app.setErrorHandler((err, req, reply) => {
    const status = clientErrorStatus(err);
    if (status && err instanceof Error) return reply.code(status).send({ error: err.message });
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: 'internal error' });
  });

  // Liveness only. Must not touch the database: Render and the keep-alive pinger hit it.
  app.get('/health', async () => ({ status: 'ok' }));

  // One hub per app (not a module singleton), so each test app gets its own.
  const hub = createLiveHub({
    loadSnapshot: (runId) => loadDashboard(pool, runId, config.slaThresholdPercent),
    onError: (err, runId) => app.log.error({ err, runId }, 'live snapshot failed'),
  });
  app.addHook('onClose', async () => hub.close());

  app.register(webhookRoutes, { pool, webhookSecret: config.webhookSecret, onStored: hub.notify });
  app.register(apiRoutes, { pool, hub, slaThresholdPercent: config.slaThresholdPercent });

  // The built dashboard. Absent in dev (Vite serves it) and in tests.
  if (existsSync(webDir)) app.register(fastifyStatic, { root: webDir });

  return app;
}

/** The 4xx status Fastify attached to an error (e.g. 413 body too large), if any. */
function clientErrorStatus(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null || !('statusCode' in err)) return undefined;
  const { statusCode } = err;
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500
    ? statusCode
    : undefined;
}
