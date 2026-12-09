import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { UpstreamPolicy, UrlPolicyError } from './ssrf.ts';

export type UpstreamErrorKind =
  | 'blocked'
  | 'timeout'
  | 'unreachable'
  | 'http_status'
  | 'redirect'
  | 'too_large'
  | 'invalid_response'
  | 'aborted';

export class UpstreamError extends Error {
  readonly kind: UpstreamErrorKind;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(kind: UpstreamErrorKind, message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface UpstreamRequest {
  url: URL;
  headers: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
  signal?: AbortSignal | undefined;
}

export interface UpstreamResponse {
  status: number;
  body: unknown;
}

/**
 * Minimal, hardened JSON GET client: SSRF-checked DNS, no redirects, total timeout,
 * response size cap. It never logs URLs with headers, and never logs bodies.
 */
export function getJson(policy: UpstreamPolicy, req: UpstreamRequest): Promise<UpstreamResponse> {
  return new Promise((resolve, reject) => {
    try {
      policy.validateUrl(req.url.href);
    } catch (err) {
      reject(new UpstreamError('blocked', (err as Error).message));
      return;
    }
    if (req.signal?.aborted) {
      reject(new UpstreamError('aborted', 'Request aborted'));
      return;
    }
    const isHttps = req.url.protocol === 'https:';
    const mod = isHttps ? https : http;
    const hostname = req.url.hostname.replace(/^\[|\]$/g, '');
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', onAbort);
      fn();
    };

    const request = mod.request(
      req.url,
      {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'user-agent': 'nightscout-companion',
          ...req.headers,
        },
        // IP literals were already checked by validateUrl; hostnames are checked at connect time.
        ...(isIP(hostname) ? {} : { lookup: policy.lookupFor(hostname) as never }),
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          finish(() =>
            reject(
              new UpstreamError(
                'redirect',
                `Upstream redirected (HTTP ${status}); redirects are not followed. Check the base URL.`,
                status,
              ),
            ),
          );
          return;
        }
        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > req.maxBytes) {
          res.destroy();
          finish(() => reject(new UpstreamError('too_large', 'Upstream response too large')));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > req.maxBytes) {
            res.destroy();
            finish(() => reject(new UpstreamError('too_large', 'Upstream response too large')));
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', (err) =>
          finish(() =>
            reject(new UpstreamError('unreachable', `Upstream connection error: ${err.message}`)),
          ),
        );
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (status < 200 || status >= 300) {
            const retryAfter = parseRetryAfter(res.headers['retry-after']);
            finish(() =>
              reject(
                new UpstreamError(
                  'http_status',
                  `Upstream returned HTTP ${status}`,
                  status,
                  retryAfter,
                ),
              ),
            );
            return;
          }
          let body: unknown;
          try {
            body = text.length ? JSON.parse(text) : null;
          } catch {
            finish(() =>
              reject(
                new UpstreamError('invalid_response', 'Upstream did not return valid JSON', status),
              ),
            );
            return;
          }
          finish(() => resolve({ status, body }));
        });
      },
    );

    const timer = setTimeout(() => {
      request.destroy();
      finish(() =>
        reject(new UpstreamError('timeout', `Upstream did not respond within ${req.timeoutMs} ms`)),
      );
    }, req.timeoutMs);
    const onAbort = () => {
      request.destroy();
      finish(() => reject(new UpstreamError('aborted', 'Request aborted')));
    };
    req.signal?.addEventListener('abort', onAbort, { once: true });

    request.on('error', (err: NodeJS.ErrnoException) => {
      if (err instanceof UrlPolicyError || err.code === 'EBLOCKED') {
        finish(() => reject(new UpstreamError('blocked', err.message)));
      } else {
        finish(() => reject(new UpstreamError('unreachable', describeNetworkError(err))));
      }
    });
    request.end();
  });
}

function parseRetryAfter(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

function describeNetworkError(err: NodeJS.ErrnoException): string {
  switch (err.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Host name could not be resolved';
    case 'ECONNREFUSED':
      return 'Connection refused';
    case 'ECONNRESET':
      return 'Connection reset by upstream';
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Host unreachable';
    case 'CERT_HAS_EXPIRED':
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return `TLS certificate problem (${err.code})`;
    default:
      return err.code ? `Network error (${err.code})` : 'Network error';
  }
}
