import type { FastifyInstance } from 'fastify';
import { PreferencesResponseSchema, PreferencesSchema, SSE_EVENTS } from '@nsc/contracts';
import { parse, reply, requireCsrf, requireSession } from '../http-helpers.ts';
import type { Services } from '../services.ts';

/** The own display preferences, shared by all devices of the user. */
export async function preferenceRoutes(app: FastifyInstance, { s }: { s: Services }) {
  app.get('/api/v1/preferences', async (req) => {
    const { user } = requireSession(req);
    return reply(PreferencesResponseSchema, s.preferences.get(user.id));
  });

  app.put('/api/v1/preferences', async (req) => {
    const { session, user } = requireSession(req);
    requireCsrf(req, session);
    const body = parse(PreferencesSchema, req.body);
    const saved = reply(PreferencesResponseSchema, s.preferences.save(user.id, body));
    // Other open devices of this user switch along right away.
    s.broadcaster.sendToUser(user.id, SSE_EVENTS.preferencesUpdated, saved);
    return saved;
  });
}
