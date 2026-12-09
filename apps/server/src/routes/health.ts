import type { FastifyInstance } from 'fastify';
import { HealthResponseSchema } from '@nsc/contracts';
import { reply } from '../http-helpers.ts';
import { APP_VERSION } from '../version.ts';

/** Liveness only: no medical data, no configuration, no secrets. */
export async function healthRoutes(app: FastifyInstance) {
  app.get('/api/v1/health', { config: { rateLimit: false } }, async () =>
    reply(HealthResponseSchema, { status: 'ok', version: APP_VERSION }),
  );
}
