import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { CSRF_HEADER } from '@nsc/contracts';
import { AppError, forbidden, unauthorized } from './errors.ts';
import type { Session } from './auth/sessions.ts';
import type { User } from './auth/users.ts';

declare module 'fastify' {
  interface FastifyRequest {
    session: Session | undefined;
    user: User | undefined;
  }
}

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(
      400,
      'validation_error',
      'The request is invalid',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}

/** Validates outgoing data against the contract, so the API never drifts from it. */
export function reply<S extends z.ZodType>(schema: S, value: z.input<S>): z.infer<S> {
  return schema.parse(value);
}

export function requireSession(req: FastifyRequest): { session: Session; user: User } {
  if (!req.session || !req.user) throw unauthorized();
  return { session: req.session, user: req.user };
}

/** Admin role plus a valid CSRF token: required for every mutation. Reads may skip the CSRF check. */
export function requireAdmin(
  req: FastifyRequest,
  { csrf = true }: { csrf?: boolean } = {},
): { session: Session; user: User } {
  const ctx = requireSession(req);
  if (csrf) requireCsrf(req, ctx.session);
  if (ctx.user.role !== 'admin') throw forbidden('Administrator rights required');
  return ctx;
}

export function requireCsrf(req: FastifyRequest, session: Session): void {
  const header = req.headers[CSRF_HEADER];
  if (typeof header !== 'string' || header !== session.csrfToken) {
    throw new AppError(403, 'csrf_failed', 'Missing or invalid CSRF token');
  }
}

/**
 * Same-origin check for state-changing requests, in addition to SameSite cookies and the
 * CSRF token. Browsers always send Origin on cross-origin POST/PATCH/DELETE.
 */
export function assertSameOrigin(req: FastifyRequest): void {
  if (req.headers['sec-fetch-site'] === 'cross-site') throw forbidden('Cross-site request blocked');
  const origin = req.headers.origin;
  if (!origin) return;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    throw forbidden('Invalid Origin');
  }
  // req.host honours X-Forwarded-Host only when NSC_TRUST_PROXY is configured.
  if (host !== req.host) throw forbidden('Cross-origin request blocked');
}

export function noContent(res: FastifyReply): FastifyReply {
  return res.code(204).send();
}
