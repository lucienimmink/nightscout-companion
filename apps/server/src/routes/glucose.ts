import type { FastifyInstance } from 'fastify';
import {
  DashboardResponseSchema,
  GlucoseCurrentResponseSchema,
  HistoryQuerySchema,
  HistoryResponseSchema,
  SeriesQuerySchema,
  SeriesResponseSchema,
} from '@nsc/contracts';
import { describeFailure } from '../connections/tester.ts';
import { AppError } from '../errors.ts';
import { parse, reply, requireSession } from '../http-helpers.ts';
import { UpstreamError } from '../nightscout/http.ts';
import type { Services } from '../services.ts';

export async function glucoseRoutes(app: FastifyInstance, { s }: { s: Services }) {
  app.get('/api/v1/dashboard', async (req) => {
    requireSession(req);
    return reply(DashboardResponseSchema, s.sync.getDashboard());
  });

  app.get('/api/v1/glucose/current', async (req) => {
    requireSession(req);
    const snap = s.sync.getSnapshot();
    return reply(GlucoseCurrentResponseSchema, {
      current: snap.current,
      latestReadingAt: snap.latestReadingAt,
      stale: snap.stale,
      connectionStatus: snap.connectionStatus,
    });
  });

  app.get('/api/v1/glucose/series', async (req) => {
    requireSession(req);
    const q = parse(SeriesQuerySchema, req.query);
    if (!s.sync.hasActiveConnection()) {
      throw new AppError(
        409,
        'no_active_connection',
        'No active Nightscout connection is configured',
      );
    }
    return reply(
      SeriesResponseSchema,
      await s.sync.getSeries(Date.parse(q.from), Date.parse(q.to)),
    );
  });

  app.get('/api/v1/glucose/history', async (req) => {
    requireSession(req);
    const q = parse(HistoryQuerySchema, req.query);
    if (!s.sync.hasActiveConnection()) {
      throw new AppError(
        409,
        'no_active_connection',
        'No active Nightscout connection is configured',
      );
    }
    try {
      return reply(
        HistoryResponseSchema,
        await s.sync.getHistory(Date.parse(q.from), Date.parse(q.to)),
      );
    } catch (err) {
      if (err instanceof UpstreamError) {
        throw new AppError(502, 'upstream_error', describeFailure(err).message);
      }
      throw err;
    }
  });
}
