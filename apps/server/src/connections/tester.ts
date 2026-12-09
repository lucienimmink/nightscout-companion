import type { ConnectionTestResult } from '@nsc/contracts';
import {
  NightscoutClient,
  type ClientOptions,
  type NightscoutTarget,
} from '../nightscout/client.ts';
import { UpstreamError } from '../nightscout/http.ts';
import { UrlPolicyError } from '../nightscout/ssrf.ts';

/**
 * Tests a Nightscout configuration: reachability, authorisation and whether entries can be
 * read. Messages are safe to show to the user: they never contain the secret.
 */
export async function testConnection(
  target: NightscoutTarget,
  options: ClientOptions,
): Promise<ConnectionTestResult> {
  const started = Date.now();
  const result = (r: Omit<ConnectionTestResult, 'durationMs'>): ConnectionTestResult => ({
    ...r,
    durationMs: Date.now() - started,
  });

  let client: NightscoutClient;
  try {
    client = new NightscoutClient(target, options);
  } catch (err) {
    const message = err instanceof UrlPolicyError ? err.message : 'Invalid URL';
    return result({
      status: 'blocked',
      reachable: false,
      authorized: false,
      message,
      latestReadingAt: null,
    });
  }

  try {
    const auth = await client.verifyAuth();
    if (auth.supported && !auth.canRead) {
      return result({
        status: 'unauthorized',
        reachable: true,
        authorized: false,
        message:
          target.authType === 'none'
            ? 'Nightscout requires authentication for reading. Configure an access token.'
            : 'Nightscout rejected the credentials (no read permission).',
        latestReadingAt: null,
      });
    }
    const { readings } = await client.fetchEntries({ count: 1 });
    const latest = readings.at(-1);
    return result({
      status: 'ok',
      reachable: true,
      authorized: true,
      message: latest
        ? 'Connection works.'
        : 'Connection works, but Nightscout returned no glucose readings.',
      latestReadingAt: latest?.timestamp ?? null,
    });
  } catch (err) {
    return result(describeFailure(err));
  }
}

export function describeFailure(err: unknown): Omit<ConnectionTestResult, 'durationMs'> {
  const base = { latestReadingAt: null };
  if (!(err instanceof UpstreamError)) {
    return {
      ...base,
      status: 'upstream_error',
      reachable: false,
      authorized: false,
      message: 'Unexpected error',
    };
  }
  switch (err.kind) {
    case 'blocked':
      return {
        ...base,
        status: 'blocked',
        reachable: false,
        authorized: false,
        message: err.message,
      };
    case 'timeout':
      return {
        ...base,
        status: 'timeout',
        reachable: false,
        authorized: false,
        message: err.message,
      };
    case 'unreachable':
    case 'aborted':
      return {
        ...base,
        status: 'unreachable',
        reachable: false,
        authorized: false,
        message: err.message,
      };
    case 'http_status':
      if (err.status === 401 || err.status === 403) {
        return {
          ...base,
          status: 'unauthorized',
          reachable: true,
          authorized: false,
          message: `Nightscout refused access (HTTP ${err.status}). Check the authentication settings.`,
        };
      }
      if (err.status === 404) {
        return {
          ...base,
          status: 'invalid_response',
          reachable: true,
          authorized: false,
          message:
            'Nightscout API not found (HTTP 404). Is this the base URL of a Nightscout site?',
        };
      }
      return {
        ...base,
        status: 'upstream_error',
        reachable: true,
        authorized: false,
        message: err.message,
      };
    default:
      return {
        ...base,
        status: 'invalid_response',
        reachable: true,
        authorized: false,
        message: err.message,
      };
  }
}
