import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  PasskeyListResponseSchema,
  PasskeySchema,
  RegisterPasskeyRequestSchema,
} from '@nsc/contracts';
import { AppError } from '../errors.ts';
import { noContent, parse, reply, requireCsrf, requireSession } from '../http-helpers.ts';
import type { Services } from '../services.ts';

export const RP_NAME = 'Nightscout Companion';

/**
 * The relying party: the address the browser shows. NSC_PUBLIC_URL sets it explicitly; that is
 * needed when a proxy doesn't pass on the external port or protocol (e.g. https on :6443).
 * Otherwise it is the request's host and protocol (with NSC_TRUST_PROXY: X-Forwarded-*). A
 * forged Host can't help an attacker: the authenticator signs the real origin and only uses
 * credentials for the real host.
 */
export const relyingParty = (req: FastifyRequest, publicOrigin: string | undefined) => {
  if (publicOrigin) return { rpID: new URL(publicOrigin).hostname, origin: publicOrigin };
  return { rpID: req.hostname, origin: `${req.protocol}://${req.host}` };
};

/** Register and manage the own passkeys. Signing in with one is in session.ts. */
export async function passkeyRoutes(app: FastifyInstance, { s }: { s: Services }) {
  app.get('/api/v1/passkeys', async (req) => {
    const { user } = requireSession(req);
    return reply(PasskeyListResponseSchema, { passkeys: s.passkeys.list(user.id) });
  });

  app.post('/api/v1/passkeys/options', async (req) => {
    const { session, user } = requireSession(req);
    requireCsrf(req, session);
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: relyingParty(req, s.config.publicOrigin).rpID,
      userName: user.username,
      userID: new TextEncoder().encode(user.id),
      excludeCredentials: s.passkeys.credentials(user.id),
      // A passkey replaces the password, so it must identify the user itself (PIN, biometrics).
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    s.challenges.put(options.challenge, `register:${session.idHash}`);
    return options; // Built by the WebAuthn library.
  });

  app.post('/api/v1/passkeys', async (req) => {
    const { session, user } = requireSession(req);
    requireCsrf(req, session);
    const body = parse(RegisterPasskeyRequestSchema, req.body);
    const challenge = s.challenges.take(`register:${session.idHash}`);
    if (!challenge) {
      throw new AppError(400, 'challenge_expired', 'The passkey request expired. Try again.');
    }
    const { rpID, origin } = relyingParty(req, s.config.publicOrigin);
    let result;
    try {
      result = await verifyRegistrationResponse({
        response: body.response as unknown as RegistrationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch (err) {
      req.log.warn(
        { reason: (err as Error).message, expectedOrigin: origin },
        'passkey registration rejected',
      );
      throw new AppError(400, 'invalid_passkey', 'The passkey could not be verified');
    }
    if (!result.verified) {
      throw new AppError(400, 'invalid_passkey', 'The passkey could not be verified');
    }
    const info = result.registrationInfo;
    if (s.passkeys.find(info.credential.id)) {
      throw new AppError(409, 'passkey_exists', 'This passkey is already registered');
    }
    const passkey = s.passkeys.add(user.id, body.name, info.credential, info.credentialBackedUp);
    req.log.info({ username: user.username }, 'passkey added');
    return reply(PasskeySchema, passkey);
  });

  app.delete('/api/v1/passkeys/:id', async (req, res) => {
    const { session, user } = requireSession(req);
    requireCsrf(req, session);
    const { id } = req.params as { id: string };
    if (!s.passkeys.delete(user.id, id)) {
      throw new AppError(404, 'not_found', 'Passkey not found');
    }
    req.log.info({ username: user.username }, 'passkey removed');
    return noContent(res);
  });
}
