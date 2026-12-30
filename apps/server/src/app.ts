import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Writable } from 'node:stream';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { SESSION_COOKIE } from './auth/sessions.ts';
import type { AppConfig } from './config.ts';
import { AppError } from './errors.ts';
import { assertSameOrigin } from './http-helpers.ts';
import { textLogStream } from './log-format.ts';
import { connectionRoutes } from './routes/connections.ts';
import { eventRoutes } from './routes/events.ts';
import { glucoseRoutes } from './routes/glucose.ts';
import { healthRoutes } from './routes/health.ts';
import { openApiRoutes } from './routes/openapi.ts';
import { passkeyRoutes } from './routes/passkeys.ts';
import { preferenceRoutes } from './routes/preferences.ts';
import { sessionRoutes } from './routes/session.ts';
import { storageRoutes } from './routes/storage.ts';
import { userRoutes } from './routes/users.ts';
import { widgetRoutes } from './routes/widget.ts';
import { createServices, type Services } from './services.ts';

/** Device tokens may be sent as ?token= (tools without headers): never log them. */
const redactUrl = (url: string) => url.replace(/([?&]token=)[^&#]*/gi, '$1[redacted]');

/** Client-side routes of the web app (see apps/web/src/app/router.ts). */
const APP_PAGES = new Set(['', 'history', 'settings']);

/** A loop, not a regex: /\/+$/ takes quadratic time on long runs of slashes. */
function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end--;
  return value.slice(0, end);
}

export interface BuildOptions {
  /** Pass false to silence logs (tests). */
  logger?: boolean;
  /** Alternative log destination (tests). */
  logStream?: Writable;
}

export async function buildApp(
  config: AppConfig,
  options: BuildOptions = {},
): Promise<{ app: FastifyInstance; services: Services }> {
  const app = Fastify({
    trustProxy: config.trustProxy,
    // Fastify logs two lines per request at info: far too much for polling widgets and
    // streams. Requests are logged once, at debug, by the onResponse hook below.
    disableRequestLogging: true,
    bodyLimit: 64 * 1024,
    logger:
      options.logger === false
        ? false
        : {
            level: config.logLevel,
            // Plain text lines instead of pino's JSON.
            stream: textLogStream(options.logStream),
            serializers: {
              // Fastify's default request fields, with device tokens taken out of the URL.
              req: (req: FastifyRequest) => ({
                method: req.method,
                url: redactUrl(req.url),
                host: req.host,
                remoteAddress: req.ip,
                remotePort: req.socket?.remotePort,
              }),
            },
            // Never log credentials, cookies or CSRF tokens.
            redact: {
              paths: [
                'req.headers.cookie',
                'req.headers.authorization',
                'req.headers["api-secret"]',
                'req.headers["x-csrf-token"]',
                'res.headers["set-cookie"]',
              ],
              censor: '[redacted]',
            },
          },
  });

  const services = createServices(config, app.log);

  app.addHook('onRequest', async (req) => {
    req.log.trace({ req }, 'incoming request');
  });
  app.addHook('onResponse', async (req, res) => {
    req.log.debug(
      { req, res: { statusCode: res.statusCode }, responseTime: Math.round(res.elapsedTime) },
      'request completed',
    );
  });
  const s = services;

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    // HSTS belongs to the TLS-terminating reverse proxy.
    strictTransportSecurity: false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
  });
  await app.register(cookie);
  // Only the API counts: the web app's static files are cheap to serve, and one load of the app
  // (with its service worker) fetches dozens of them, which would use up the API's budget.
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: '1 minute',
    allowList: (req) => !/^\/api(?:[/?]|$)/.test(req.url),
  });

  // Resolve the session (if any) for every API request.
  app.decorateRequest('session', undefined);
  // Self-hosted instance with personal health data: keep every response out of search
  // engines. (robots.txt allows crawling, so crawlers can actually see this.)
  app.addHook('onSend', async (_req, res, payload) => {
    res.header('x-robots-tag', 'noindex, nofollow');
    return payload;
  });
  app.decorateRequest('user', undefined);
  app.addHook('onRequest', async (req, res) => {
    if (!req.url.startsWith('/api/')) return;
    res.header('cache-control', 'no-store');
    const session = s.sessions.get(req.cookies[SESSION_COOKIE]);
    if (session) {
      const user = s.users.findById(session.userId);
      if (user) {
        req.session = session;
        req.user = user;
      }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS')
      assertSameOrigin(req);
  });

  app.setErrorHandler((err, req, res) => {
    if (err instanceof AppError) {
      return res.code(err.statusCode).send({
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode === 429) {
      return res
        .code(429)
        .send({ code: 'rate_limited', message: 'Too many requests, try again later' });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return res
        .code(e.statusCode)
        .send({ code: 'bad_request', message: e.message ?? 'Bad request' });
    }
    req.log.error({ err }, 'unhandled error');
    return res.code(500).send({ code: 'internal_error', message: 'Internal server error' });
  });

  await app.register(healthRoutes);
  await app.register(sessionRoutes, { s });
  await app.register(connectionRoutes, { s });
  await app.register(glucoseRoutes, { s });
  await app.register(eventRoutes, { s });
  await app.register(widgetRoutes, { s });
  await app.register(passkeyRoutes, { s });
  await app.register(preferenceRoutes, { s });
  await app.register(userRoutes, { s });
  await app.register(storageRoutes, { s });
  await app.register(openApiRoutes);

  const webDir = config.webDir;
  const hasWeb = !!webDir && existsSync(path.join(webDir, 'index.html'));
  if (hasWeb) {
    const webRoot = path.resolve(webDir);
    await app.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      setHeaders(res, filePath) {
        res.header(
          'cache-control',
          filePath.includes(`${path.sep}assets${path.sep}`)
            ? 'public, max-age=31536000, immutable'
            : 'no-cache',
        );
      },
    });
    app.get('/*', async (req, res) => {
      const p = (req.params as { '*': string })['*'];
      // Check that the path stays inside the web root before touching the disk: otherwise the
      // status code would tell which files exist elsewhere on the server.
      const file = path.resolve(webRoot, `./${p}`);
      if (file.startsWith(webRoot + path.sep) && /\.[a-z0-9]+$/i.test(p) && existsSync(file))
        return res.sendFile(p);
      // The app's own pages get 200; anything else is a real 404 (the app shows "not found").
      const page = trimTrailingSlashes(p);
      return res
        .code(APP_PAGES.has(page) ? 200 : 404)
        .header('cache-control', 'no-cache')
        .sendFile('index.html');
    });
  }

  app.setNotFoundHandler((req, res) => {
    res.code(404).send({
      code: 'not_found',
      message: `Route ${req.method} ${req.url.split('?')[0]} not found`,
    });
  });

  // Open SSE streams would keep the server from closing: end them first.
  app.addHook('preClose', async () => {
    await services.stop();
  });
  app.addHook('onClose', async () => {
    services.db.close();
  });

  return { app, services };
}
