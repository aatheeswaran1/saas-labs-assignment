import { existsSync } from 'node:fs';
import { buildApp, loggerOptions } from './app.js';
import { loadConfig } from './config.js';
import { createPool, ensureSchema } from './db.js';

// Local development reads .env. In Docker and on Render the environment is set directly,
// and variables already in the environment win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');

async function main() {
  const config = loadConfig(process.env);
  const pool = createPool(config.databaseUrl);
  const app = buildApp({ config, pool, logger: loggerOptions });

  // An idle client can be dropped by the server (Neon suspends when idle).
  // Without this handler that error would crash the process.
  pool.on('error', (err) => app.log.warn({ err }, 'idle database client error'));

  await ensureSchema(pool, app.log);
  await app.listen({ host: '0.0.0.0', port: config.port });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  // Config errors land here before a logger exists. The message never contains a secret value.
  console.error('failed to start:', err instanceof Error ? err.message : err);
  process.exit(1);
});
