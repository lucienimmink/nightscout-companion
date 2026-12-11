import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  CreateDeviceTokenRequestSchema,
  CreateDeviceTokenResponseSchema,
  DeviceTokenListResponseSchema,
  formatDelta,
  formatGlucose,
  TREND_ARROWS,
  WidgetQuerySchema,
  WidgetResponseSchema,
  type WidgetResponse,
} from '@nsc/contracts';
import { AppError, unauthorized } from '../errors.ts';
import {
  noContent,
  parse,
  reply,
  requireAdmin,
  requireCsrf,
  requireSession,
} from '../http-helpers.ts';
import type { Services } from '../services.ts';

function bearer(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7).trim() : undefined;
}

export async function widgetRoutes(app: FastifyInstance, { s }: { s: Services }) {
  app.get('/api/v1/device-tokens', async (req) => {
    const { user } = requireSession(req);
    return reply(DeviceTokenListResponseSchema, { tokens: s.deviceTokens.list(user.id) });
  });

  /** Only administrators create tokens; everyone can list and revoke their own. */
  app.post('/api/v1/device-tokens', async (req) => {
    const { user } = requireAdmin(req);
    const body = parse(CreateDeviceTokenRequestSchema, req.body);
    const created = s.deviceTokens.create(user.id, body.name);
    req.log.info({ tokenId: created.id }, 'device token created');
    return reply(CreateDeviceTokenResponseSchema, created);
  });

  app.delete('/api/v1/device-tokens/:id', async (req, res) => {
    const { session, user } = requireSession(req);
    requireCsrf(req, session);
    const { id } = req.params as { id: string };
    if (!s.deviceTokens.delete(user.id, id)) {
      throw new AppError(404, 'not_found', 'Device token not found');
    }
    req.log.info({ tokenId: id }, 'device token revoked');
    return noContent(res);
  });

  /**
   * The current value for widgets. Only a device token opens it (header, or `?token=` for
   * tools that cannot send headers); a browser session does not.
   */
  app.get(
    '/api/v1/widget',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req) => {
      const q = parse(WidgetQuerySchema, req.query);
      if (!s.deviceTokens.verify(bearer(req) ?? q.token)) throw unauthorized();

      const snap = s.sync.getSnapshot();
      const current = snap.current;
      const base = { unit: q.unit, connectionStatus: snap.connectionStatus };
      if (!current) {
        return reply(WidgetResponseSchema, {
          ...base,
          status: 'no_data',
          text: '—',
          value: null,
          valueMgDl: null,
          direction: null,
          arrow: null,
          delta: null,
          timestamp: null,
          ageMinutes: null,
        });
      }
      const now = Date.now();
      const stale =
        snap.stale ||
        !snap.latestReadingAt ||
        now - Date.parse(snap.latestReadingAt) > snap.staleAfterSeconds * 1000;
      const value = formatGlucose(current.valueMgDl, q.unit);
      // Stale data never gets a trend: an arrow would suggest the value is current.
      const arrow = !stale && current.direction ? TREND_ARROWS[current.direction] : null;
      const res: WidgetResponse = {
        ...base,
        status: stale ? 'stale' : 'ok',
        text: stale ? `⚠ ${value}` : arrow ? `${value} ${arrow}` : value,
        value,
        valueMgDl: current.valueMgDl,
        direction: current.direction ?? null,
        arrow,
        delta:
          !stale && current.deltaMgDl !== undefined
            ? formatDelta(current.deltaMgDl, q.unit).replace('−', '-')
            : null,
        timestamp: current.timestamp,
        ageMinutes: Math.max(0, Math.floor((now - Date.parse(current.timestamp)) / 60_000)),
      };
      return reply(WidgetResponseSchema, res);
    },
  );
}
