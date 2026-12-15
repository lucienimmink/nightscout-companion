import type { FastifyInstance } from 'fastify';
import { StorageStatsResponseSchema } from '@nsc/contracts';
import { reply, requireSession } from '../http-helpers.ts';
import type { Services } from '../services.ts';

/** Counts and sizes of the stored readings, for the "Stored data" settings page. No data itself. */
export async function storageRoutes(app: FastifyInstance, { s }: { s: Services }) {
  app.get('/api/v1/storage', async (req) => {
    requireSession(req);
    return reply(StorageStatsResponseSchema, {
      readings: s.sync.storedReadings(),
    });
  });
}
