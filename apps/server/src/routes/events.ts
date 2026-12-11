import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SSE_EVENTS } from '@nsc/contracts';
import { AppError } from '../errors.ts';
import { requireSession } from '../http-helpers.ts';
import type { Services } from '../services.ts';

export async function eventRoutes(app: FastifyInstance, { s }: { s: Services }) {
  app.get(
    '/api/v1/events',
    {
      config: {
        // Per session, not per address: several users of one household share an IP.
        rateLimit: {
          max: 30,
          timeWindow: '1 minute',
          keyGenerator: (req: FastifyRequest) => req.session?.idHash ?? req.ip,
        },
      },
    },
    async (req, res) => {
      const { session, user } = requireSession(req);
      if (!s.broadcaster.canAccept())
        throw new AppError(503, 'too_many_streams', 'Too many open event streams');
      res.hijack();
      req.log.debug({ clients: s.broadcaster.size + 1 }, 'event stream opened');
      s.broadcaster.add(
        res.raw,
        { sessionHash: session.idHash, userId: user.id },
        {
          event: SSE_EVENTS.snapshot,
          data: s.sync.getDashboard(),
        },
      );
    },
  );
}
