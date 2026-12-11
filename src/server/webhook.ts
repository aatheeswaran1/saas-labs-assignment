import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type pg from 'pg';
import { insertEvent } from './db.js';
import { validateEvent } from './validate.js';

export interface WebhookOptions {
  pool: pg.Pool;
  webhookSecret: string;
  /** Called after an event is committed (not for duplicates). Feeds the live dashboard. */
  onStored: (runId: string) => void;
}

const SIGNATURE = /^sha256=([0-9a-f]{64})$/i;

/** True if `header` is `sha256=<hex>` of the HMAC-SHA256 of `body`. Constant-time compare. */
export function verifySignature(secret: string, body: Buffer, header: unknown): boolean {
  if (typeof header !== 'string') return false; // missing, or sent twice (array)
  const hex = SIGNATURE.exec(header)?.[1];
  if (!hex) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(hex, 'hex')); // both 32 bytes, checked by the regex
}

/** POST /webhooks/calls: signature -> parse -> validate -> store, in that order. */
export const webhookRoutes: FastifyPluginAsync<WebhookOptions> = async (
  app,
  { pool, webhookSecret, onStored },
) => {
  // The signature covers the raw bytes, so this plugin takes every body as a Buffer.
  // Registered as a plugin, this parser does not leak to other routes.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.post('/webhooks/calls', async (req, reply) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    if (!verifySignature(webhookSecret, raw, req.headers['x-signature'])) {
      req.log.warn('webhook rejected: bad or missing signature');
      return reply.code(401).send({ error: 'invalid signature' });
    }

    let json: unknown;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      return reply.code(400).send({ error: 'invalid JSON' });
    }

    const result = validateEvent(json);
    if (result.kind === 'invalid') {
      req.log.info({ reason: result.reason }, 'webhook rejected: invalid event');
      return reply.code(400).send({ error: result.reason });
    }
    if (result.kind === 'ignored') {
      req.log.info({ type: result.type }, 'webhook ignored: unknown event type');
      return reply.code(200).send({ status: 'ignored' });
    }

    const { runId, eventId, type } = result.event;
    const stored = await insertEvent(pool, result.event);
    req.log.info({ runId, eventId, type, duplicate: !stored }, 'webhook event');
    if (stored) onStored(runId);
    return reply.code(200).send({ status: stored ? 'stored' : 'duplicate' });
  });
};
