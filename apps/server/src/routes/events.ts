import type { FastifyInstance } from 'fastify';
import { SSE_EVENTS } from '@nsc/contracts';
import { AppError } from '../errors.ts';
import { requireSession } from '../http-helpers.ts';
import type { Services } from '../services.ts';

export async function eventRoutes(app: FastifyInstance, { s }: { s: Services }) {
  app.get(
    '/api/v1/events',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, res) => {
      const { session } = requireSession(req);
      if (!s.broadcaster.canAccept())
        throw new AppError(503, 'too_many_streams', 'Too many open event streams');
      res.hijack();
      s.broadcaster.add(res.raw, session.idHash, {
        event: SSE_EVENTS.snapshot,
        data: s.sync.getDashboard(),
      });
    },
  );
}
