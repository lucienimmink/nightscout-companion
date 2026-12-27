import { createHash } from 'node:crypto';
import type { AuthType, GlucoseReading, Treatment } from '@nsc/contracts';
import { getJson, UpstreamError } from './http.ts';
import { normalizeEntries, normalizeTreatments } from './normalize.ts';
import type { UpstreamPolicy } from './ssrf.ts';

export interface NightscoutTarget {
  baseUrl: string;
  authType: AuthType;
  secret?: string | undefined;
}

export interface ClientOptions {
  policy: UpstreamPolicy;
  timeoutMs: number;
  maxBytes: number;
}

export interface VerifyAuthResult {
  supported: boolean;
  canRead: boolean;
}

/**
 * Read-only client for the Nightscout REST API v1 (verified against cgm-remote-monitor
 * 15.0.x, see docs/nightscout-api.md).
 *
 * Credentials are sent in the `api-secret` header only, never in the URL:
 * - api-secret:   SHA-1 hex digest of API_SECRET (what Nightscout compares against).
 * - access-token: the raw subject token; Nightscout accepts access tokens in this header
 *                 (lib/authorization: doesAccessTokenExist(api_secret)).
 * A raw access token is NOT accepted as `Authorization: Bearer` (that must be a JWT).
 */
export class NightscoutClient {
  private readonly base: URL;

  private readonly target: NightscoutTarget;
  private readonly options: ClientOptions;

  constructor(target: NightscoutTarget, options: ClientOptions) {
    this.target = target;
    this.options = options;
    this.base = options.policy.validateUrl(target.baseUrl);
    if (!this.base.pathname.endsWith('/')) this.base.pathname += '/';
  }

  private headers(): Record<string, string> {
    const { authType, secret } = this.target;
    if (authType === 'none' || !secret) return {};
    if (authType === 'api-secret') {
      return { 'api-secret': createHash('sha1').update(secret).digest('hex') };
    }
    return { 'api-secret': secret };
  }

  private async get(
    path: string,
    params: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const url = new URL(path, this.base);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await getJson(this.options.policy, {
      url,
      headers: this.headers(),
      timeoutMs: this.options.timeoutMs,
      maxBytes: this.options.maxBytes,
      signal,
    });
    return res.body;
  }

  /** GET /api/v1/verifyauth. Always 200 on Nightscout ≥ 14; 404 on older versions. */
  async verifyAuth(signal?: AbortSignal): Promise<VerifyAuthResult> {
    try {
      const body = (await this.get('api/v1/verifyauth', {}, signal)) as Record<
        string,
        unknown
      > | null;
      // Nightscout wraps it: { status: 200, message: { canRead, canWrite, isAdmin, message, ... } }
      const inner = body?.message;
      const msg = (inner && typeof inner === 'object' ? inner : body) as Record<
        string,
        unknown
      > | null;
      return { supported: true, canRead: msg?.canRead === true };
    } catch (err) {
      if (err instanceof UpstreamError && err.status === 404)
        return { supported: false, canRead: false };
      throw err;
    }
  }

  /**
   * GET /api/v1/entries/sgv.json. Returns normalised, sorted, de-duplicated readings.
   * `truncated` is true when the server returned exactly `count` raw entries.
   */
  async fetchEntries(
    query: { count: number; fromMs?: number; toMs?: number },
    signal?: AbortSignal,
  ): Promise<{ readings: GlucoseReading[]; truncated: boolean }> {
    const params: Record<string, string> = { count: String(query.count) };
    if (query.fromMs !== undefined) params['find[date][$gte]'] = String(Math.floor(query.fromMs));
    if (query.toMs !== undefined) params['find[date][$lte]'] = String(Math.ceil(query.toMs));
    const body = await this.get('api/v1/entries/sgv.json', params, signal);
    let result;
    try {
      result = normalizeEntries(body);
    } catch {
      throw new UpstreamError(
        'invalid_response',
        'Nightscout returned an unexpected entries format',
      );
    }
    return { readings: result.readings, truncated: result.rawCount >= query.count };
  }

  /**
   * GET /api/v1/treatments.json (needs api:treatments:read, part of the "readable" role).
   * created_at is stored as a UTC ISO string, so ISO bounds select the range.
   */
  async fetchTreatments(
    query: { count: number; fromMs: number; toMs?: number },
    signal?: AbortSignal,
  ): Promise<{ treatments: Treatment[]; truncated: boolean }> {
    const params: Record<string, string> = {
      count: String(query.count),
      'find[created_at][$gte]': new Date(query.fromMs).toISOString(),
    };
    if (query.toMs !== undefined)
      params['find[created_at][$lte]'] = new Date(query.toMs).toISOString();
    const body = await this.get('api/v1/treatments.json', params, signal);
    if (!Array.isArray(body)) {
      throw new UpstreamError(
        'invalid_response',
        'Nightscout returned an unexpected treatments format',
      );
    }
    return { treatments: normalizeTreatments(body), truncated: body.length >= query.count };
  }

  /**
   * GET /api/v1/profile.json: the profile documents (basal schedules), raw; parsed by
   * history/basal.ts. Same permission as treatments ("readable" role).
   */
  async fetchProfiles(signal?: AbortSignal): Promise<unknown[]> {
    const body = await this.get('api/v1/profile.json', {}, signal);
    if (!Array.isArray(body)) {
      throw new UpstreamError(
        'invalid_response',
        'Nightscout returned an unexpected profile format',
      );
    }
    return body;
  }

  /**
   * GET /api/v1/devicestatus.json (needs api:devicestatus:read, part of the "readable" role):
   * what pumps and loop apps report, raw, newest first; parsed by nightscout/pump.ts.
   */
  async fetchDeviceStatus(
    query: { count: number; fromMs: number; toMs?: number; device?: string },
    signal?: AbortSignal,
  ): Promise<unknown[]> {
    const body = await this.get(
      'api/v1/devicestatus.json',
      {
        count: String(query.count),
        'find[created_at][$gte]': new Date(query.fromMs).toISOString(),
        ...(query.toMs !== undefined
          ? { 'find[created_at][$lte]': new Date(query.toMs).toISOString() }
          : {}),
        ...(query.device ? { 'find[device]': query.device } : {}),
      },
      signal,
    );
    if (!Array.isArray(body)) {
      throw new UpstreamError(
        'invalid_response',
        'Nightscout returned an unexpected device status format',
      );
    }
    return body;
  }

  /**
   * Treatments of one event type (temp basals, profile switches) or uploader, raw, newest first (the
   * Nightscout default order). `beforeMs` asks for the ones before a time instead of a range.
   */
  async fetchTreatmentsOfType(
    query: {
      eventType?: string;
      enteredBy?: string;
      count: number;
      fromMs?: number;
      toMs?: number;
      beforeMs?: number;
    },
    signal?: AbortSignal,
  ): Promise<{ items: unknown[]; truncated: boolean }> {
    const params: Record<string, string> = {
      count: String(query.count),
    };
    if (query.eventType !== undefined) params['find[eventType]'] = query.eventType;
    if (query.enteredBy !== undefined) params['find[enteredBy]'] = query.enteredBy;
    if (query.fromMs !== undefined)
      params['find[created_at][$gte]'] = new Date(query.fromMs).toISOString();
    if (query.toMs !== undefined)
      params['find[created_at][$lte]'] = new Date(query.toMs).toISOString();
    if (query.beforeMs !== undefined)
      params['find[created_at][$lt]'] = new Date(query.beforeMs).toISOString();
    const body = await this.get('api/v1/treatments.json', params, signal);
    if (!Array.isArray(body)) {
      throw new UpstreamError(
        'invalid_response',
        'Nightscout returned an unexpected treatments format',
      );
    }
    return { items: body, truncated: body.length >= query.count };
  }
}
