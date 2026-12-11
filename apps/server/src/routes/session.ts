import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import {
  ChangePasswordRequestSchema,
  LoginRequestSchema,
  PasskeyLoginRequestSchema,
  SessionResponseSchema,
  SetupRequestSchema,
} from '@nsc/contracts';
import { DUMMY_HASH_PROMISE, hashPassword, verifyPassword } from '../auth/passwords.ts';
import { SESSION_COOKIE } from '../auth/sessions.ts';
import { AppError } from '../errors.ts';
import { noContent, parse, reply, requireCsrf, requireSession } from '../http-helpers.ts';
import type { Services } from '../services.ts';
import { relyingParty } from './passkeys.ts';

/** Short-lived cookie that ties a passkey sign-in to the challenge it was given. */
const PASSKEY_CHALLENGE_COOKIE = 'nsc_webauthn';

export async function sessionRoutes(app: FastifyInstance, { s }: { s: Services }) {
  const authRateLimit = { rateLimit: { max: s.config.loginRateLimit, timeWindow: '1 minute' } };
  const cookieOptions = (req: FastifyRequest) => ({
    path: '/',
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: s.config.cookieSecure === 'auto' ? req.protocol === 'https' : s.config.cookieSecure,
    maxAge: Math.floor(s.config.sessionTtlMs / 1000),
  });

  const startSession = (req: FastifyRequest, res: FastifyReply, userId: string) => {
    const { id, session } = s.sessions.create(userId);
    res.setCookie(SESSION_COOKIE, id, cookieOptions(req));
    const user = s.users.findById(userId)!;
    return reply(SessionResponseSchema, {
      authenticated: true,
      setupRequired: false,
      user: { username: user.username, role: user.role },
      csrfToken: session.csrfToken,
    });
  };

  app.get('/api/v1/session', async (req) =>
    reply(SessionResponseSchema, {
      authenticated: !!req.user,
      setupRequired: s.users.count() === 0,
      user: req.user ? { username: req.user.username, role: req.user.role } : null,
      csrfToken: req.session?.csrfToken ?? null,
    }),
  );

  app.post('/api/v1/session/setup', { config: authRateLimit }, async (req, res) => {
    const body = parse(SetupRequestSchema, req.body);
    if (s.users.count() > 0)
      throw new AppError(409, 'setup_completed', 'Setup has already been completed');
    if (!s.setupGuard.verify(body.setupToken)) {
      req.log.warn('first-run setup attempted with an invalid setup token');
      throw new AppError(403, 'invalid_setup_token', 'The setup token is not valid');
    }
    const user = s.users.create(body.username, await hashPassword(body.password), 'admin');
    s.setupGuard.consume();
    req.log.info({ username: user.username }, 'first administrator created');
    return startSession(req, res, user.id);
  });

  app.post('/api/v1/session/login', { config: authRateLimit }, async (req, res) => {
    const body = parse(LoginRequestSchema, req.body);
    const user = s.users.findByUsername(body.username);
    const ok = await verifyPassword(
      body.password,
      user?.passwordHash ?? (await DUMMY_HASH_PROMISE),
    );
    if (!user || !ok) {
      req.log.info('failed login attempt');
      throw new AppError(401, 'invalid_credentials', 'Invalid username or password');
    }
    if (req.session) s.sessions.deleteByHash(req.session.idHash);
    req.log.info({ username: user.username }, 'signed in with a password');
    return startSession(req, res, user.id);
  });

  /** Step 1 of signing in with a passkey: options for navigator.credentials.get(). */
  app.post('/api/v1/session/passkey/options', { config: authRateLimit }, async (req, res) => {
    const options = await generateAuthenticationOptions({
      rpID: relyingParty(req, s.config.publicOrigin).rpID,
      // No allowCredentials: the browser offers the passkeys it has for this site.
      userVerification: 'required',
    });
    const key = s.challenges.put(options.challenge);
    res.setCookie(PASSKEY_CHALLENGE_COOKIE, key, {
      ...cookieOptions(req),
      path: '/api/v1/session/passkey',
      maxAge: 300,
    });
    return options; // Built by the WebAuthn library.
  });

  /** Step 2: verify the signed challenge and start a session for the passkey's user. */
  app.post('/api/v1/session/passkey', { config: authRateLimit }, async (req, res) => {
    const body = parse(PasskeyLoginRequestSchema, req.body);
    const challenge = s.challenges.take(req.cookies[PASSKEY_CHALLENGE_COOKIE]);
    res.clearCookie(PASSKEY_CHALLENGE_COOKIE, { path: '/api/v1/session/passkey' });
    if (!challenge) {
      throw new AppError(400, 'challenge_expired', 'The passkey request expired. Try again.');
    }
    const failed = () =>
      new AppError(
        401,
        'invalid_passkey',
        'This passkey is not registered or could not be verified',
      );
    const stored = s.passkeys.find(body.response.id);
    const user = stored && s.users.findById(stored.userId);
    if (!stored || !user) {
      req.log.info('passkey sign-in with an unknown passkey');
      throw failed();
    }
    const { rpID, origin } = relyingParty(req, s.config.publicOrigin);
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response: body.response as unknown as AuthenticationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: stored.credential,
        requireUserVerification: true,
      });
    } catch (err) {
      req.log.warn(
        { reason: (err as Error).message, expectedOrigin: origin },
        'passkey sign-in rejected',
      );
      throw failed();
    }
    if (!result.verified) throw failed();
    const info = result.authenticationInfo;
    s.passkeys.markUsed(stored.credential.id, info.newCounter, info.credentialBackedUp);
    if (req.session) s.sessions.deleteByHash(req.session.idHash);
    req.log.info({ username: user.username }, 'signed in with a passkey');
    return startSession(req, res, user.id);
  });

  /** Changes the own password and signs out all other sessions of this user. */
  app.post('/api/v1/session/password', { config: authRateLimit }, async (req, res) => {
    const { session, user } = requireSession(req);
    requireCsrf(req, session);
    const body = parse(ChangePasswordRequestSchema, req.body);
    if (!(await verifyPassword(body.currentPassword, user.passwordHash))) {
      throw new AppError(403, 'invalid_credentials', 'The current password is not correct', [
        { path: 'currentPassword', message: 'Not correct' },
      ]);
    }
    if (body.currentPassword === body.newPassword) {
      throw new AppError(
        400,
        'validation_error',
        'Choose a password different from the current one',
        [{ path: 'newPassword', message: 'Same as the current password' }],
      );
    }
    s.users.updatePassword(user.id, await hashPassword(body.newPassword));
    for (const hash of s.sessions.deleteForUser(user.id, session.idHash)) {
      s.broadcaster.closeSession(hash);
    }
    req.log.info({ username: user.username }, 'password changed; other sessions ended');
    return noContent(res);
  });

  app.post('/api/v1/session/logout', async (req, res) => {
    const { session } = requireSession(req);
    requireCsrf(req, session);
    s.sessions.deleteByHash(session.idHash);
    s.broadcaster.closeSession(session.idHash);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return noContent(res);
  });
}
