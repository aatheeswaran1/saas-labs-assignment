import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import type pg from 'pg';
import type { Config } from './config.js';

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
export function buildApp({ logger = false, webDir = resolve('dist/web') }: AppDeps) {
  const app = Fastify({ logger, bodyLimit: 64 * 1024 });

  // Liveness only. Must not touch the database: Render and the keep-alive pinger hit it.
  app.get('/health', async () => ({ status: 'ok' }));

  // The built dashboard. Absent in dev (Vite serves it) and in tests.
  if (existsSync(webDir)) app.register(fastifyStatic, { root: webDir });

  return app;
}
