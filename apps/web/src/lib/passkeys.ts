import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { api, ApiError } from '../services/api.ts';
import type { Passkey, SessionResponse } from '@nsc/contracts/client';
import { t } from '../i18n/index.ts';

/** Passkeys need WebAuthn and a secure context (https or localhost). */
export const passkeysSupported = (): boolean => window.isSecureContext && browserSupportsWebAuthn();

/** A cancelled or timed-out prompt is not an error worth alarming the user about. */
export function passkeyErrorMessage(err: unknown, action: 'signIn' | 'add'): string | null {
  if (err instanceof ApiError) return err.message;
  const name = (err as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') return null;
  if (name === 'InvalidStateError') return t('errors.passkey_exists');
  return t(action === 'signIn' ? 'errors.passkeySignIn' : 'errors.passkeyAdd');
}

export async function signInWithPasskey(): Promise<SessionResponse> {
  const optionsJSON = (await api.passkeyLoginOptions()) as PublicKeyCredentialRequestOptionsJSON;
  const response = await startAuthentication({ optionsJSON });
  return api.passkeyLogin(response);
}

export async function registerPasskey(name: string): Promise<Passkey> {
  const optionsJSON = (await api.passkeyOptions()) as PublicKeyCredentialCreationOptionsJSON;
  const response = await startRegistration({ optionsJSON });
  return api.addPasskey(name, response);
}
