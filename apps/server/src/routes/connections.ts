import type { FastifyInstance } from 'fastify';
import {
  ConnectionListResponseSchema,
  ConnectionSchema,
  ConnectionTestResultSchema,
  CreateConnectionRequestSchema,
  TestDraftRequestSchema,
  UpdateConnectionRequestSchema,
} from '@nsc/contracts';
import { toDto } from '../connections/repository.ts';
import { testConnection } from '../connections/tester.ts';
import { AppError, notFound } from '../errors.ts';
import {
  noContent,
  parse,
  reply,
  requireAdmin,
  requireCsrf,
  requireSession,
} from '../http-helpers.ts';
import { UrlPolicyError } from '../nightscout/ssrf.ts';
import type { Services } from '../services.ts';

/** Per address on purpose: it protects the Nightscout server from all users together. */
const testRateLimit = { rateLimit: { max: 20, timeWindow: '1 minute' } };

export async function connectionRoutes(app: FastifyInstance, { s }: { s: Services }) {
  const checkUrl = (url: string) => {
    try {
      return s.policy.validateUrl(url);
    } catch (err) {
      if (err instanceof UrlPolicyError) throw new AppError(400, 'url_not_allowed', err.message);
      throw err;
    }
  };
  const getOr404 = (id: string) =>
    s.connections.get(id) ??
    (() => {
      throw notFound('Connection');
    })();

  app.get('/api/v1/connections', async (req) => {
    requireSession(req);
    return reply(ConnectionListResponseSchema, { connections: s.connections.list().map(toDto) });
  });

  app.post('/api/v1/connections', async (req, res) => {
    requireAdmin(req);
    const body = parse(CreateConnectionRequestSchema, req.body);
    checkUrl(body.baseUrl);
    let created = s.connections.create(body);
    req.log.info({ connectionId: created.id }, 'connection created');
    if (body.activate || !s.connections.getActive()) {
      created = s.connections.activate(created.id)!;
      s.sync.reload();
    }
    return res.code(201).send(reply(ConnectionSchema, toDto(created)));
  });

  app.patch<{ Params: { id: string } }>('/api/v1/connections/:id', async (req) => {
    requireAdmin(req);
    const body = parse(UpdateConnectionRequestSchema, req.body);
    const current = getOr404(req.params.id);
    if (body.baseUrl) checkUrl(body.baseUrl);
    const authType = body.authType ?? current.authType;
    if (
      authType !== 'none' &&
      body.secret === undefined &&
      (current.secretRef === null || authType !== current.authType)
    ) {
      throw new AppError(
        400,
        'validation_error',
        'A secret is required for this authentication type',
        [{ path: 'secret', message: 'Required' }],
      );
    }
    const updated = s.connections.update(current.id, body)!;
    req.log.info({ connectionId: updated.id }, 'connection updated');
    if (current.active) s.sync.reload();
    return reply(ConnectionSchema, toDto(updated));
  });

  app.delete<{ Params: { id: string } }>('/api/v1/connections/:id', async (req, res) => {
    requireAdmin(req);
    const current = getOr404(req.params.id);
    s.connections.delete(current.id);
    req.log.info({ connectionId: current.id }, 'connection deleted');
    if (current.active) s.sync.reload();
    return noContent(res);
  });

  app.post<{ Params: { id: string } }>('/api/v1/connections/:id/activate', async (req) => {
    requireAdmin(req);
    getOr404(req.params.id);
    const updated = s.connections.activate(req.params.id)!;
    s.sync.reload();
    return reply(ConnectionSchema, toDto(updated));
  });

  app.post<{ Params: { id: string } }>(
    '/api/v1/connections/:id/test',
    { config: testRateLimit },
    async (req) => {
      // Anyone signed in may test a stored connection; changing connections is for admins.
      const { session } = requireSession(req);
      requireCsrf(req, session);
      const c = getOr404(req.params.id);
      const result = await testConnection(
        { baseUrl: c.baseUrl, authType: c.authType, secret: s.connections.readSecret(c) },
        s.clientOptions,
      );
      return reply(ConnectionTestResultSchema, result);
    },
  );

  app.post('/api/v1/connections/test', { config: testRateLimit }, async (req) => {
    requireAdmin(req);
    const body = parse(TestDraftRequestSchema, req.body);
    let secret = body.secret;
    if (secret === undefined && body.connectionId && body.authType !== 'none') {
      const stored = getOr404(body.connectionId);
      if (stored.authType === body.authType) secret = s.connections.readSecret(stored);
    }
    const result = await testConnection(
      { baseUrl: body.baseUrl, authType: body.authType, secret },
      s.clientOptions,
    );
    return reply(ConnectionTestResultSchema, result);
  });
}
