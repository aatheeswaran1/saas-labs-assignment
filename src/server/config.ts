export interface Config {
  databaseUrl: string;
  webhookSecret: string;
  port: number;
  slaThresholdPercent: number;
  anthropicApiKey: string | undefined;
}

/** Reads config from an env object. Throws on anything missing or invalid: fail fast at startup. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing required environment variable ${name}`);
    return value;
  };
  const number = (name: string, fallback: number): number => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error(`${name} must be a number`);
    return value;
  };

  return {
    databaseUrl: required('DATABASE_URL'),
    webhookSecret: required('WEBHOOK_SECRET'),
    port: number('PORT', 3000),
    slaThresholdPercent: number('SLA_THRESHOLD_PERCENT', 80),
    anthropicApiKey: env.ANTHROPIC_API_KEY?.trim() || undefined,
  };
}
