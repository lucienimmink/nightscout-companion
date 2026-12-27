import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, type AppConfig } from '../src/config.ts';

/** Synthetic data only: no real patient data in fixtures. */
export function syntheticEntries(count: number, endMs: number, stepMs = 5 * 60_000, start = 110) {
  return Array.from({ length: count }, (_, i) => {
    const date = endMs - i * stepMs;
    return {
      _id: `fixture${String(date)}`,
      type: 'sgv',
      sgv: start + Math.round(20 * Math.sin(i / 6)),
      date,
      dateString: new Date(date).toISOString(),
      direction: 'Flat',
      device: 'synthetic-fixture',
    };
  });
}

export type MockMode =
  'ok' | '401' | '500' | '429' | 'slow' | 'invalid-json' | 'redirect' | 'not-array';

export interface MockNightscout {
  url: string;
  entries: Record<string, unknown>[];
  treatments: Record<string, unknown>[];
  /** Documents served by /api/v1/profile.json (newest first, like Nightscout). */
  profiles: Record<string, unknown>[];
  /** Documents served by /api/v1/devicestatus.json. */
  deviceStatus: Record<string, unknown>[];
  deviceStatusMode: 'ok' | 'denied' | '500';
  /** 'denied' answers treatments with 403, like a token without api:treatments:read. */
  treatmentsMode: 'ok' | 'denied';
  mode: MockMode;
  /** When set, requests must send this value in the api-secret header. */
  requiredApiSecretHeader: string | undefined;
  requests: { path: string; query: URLSearchParams; headers: http.IncomingHttpHeaders }[];
  close(): Promise<void>;
}

/** A tiny stand-in for Nightscout's /api/v1 (shape per cgm-remote-monitor 15.x). */
export async function startMockNightscout(): Promise<MockNightscout> {
  const mock: MockNightscout = {
    url: '',
    entries: [],
    treatments: [],
    profiles: [],
    deviceStatus: [],
    deviceStatusMode: 'ok',
    treatmentsMode: 'ok',
    mode: 'ok',
    requiredApiSecretHeader: undefined,
    requests: [],
    close: async () => undefined,
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    mock.requests.push({ path: url.pathname, query: url.searchParams, headers: req.headers });
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    const authorized =
      !mock.requiredApiSecretHeader || req.headers['api-secret'] === mock.requiredApiSecretHeader;

    if (url.pathname === '/api/v1/verifyauth') {
      // Same envelope as Nightscout's res.sendJSONStatus(res, 200, response)
      return send(200, {
        status: 200,
        message: {
          canRead: authorized,
          canWrite: false,
          isAdmin: false,
          message: authorized ? 'OK' : 'UNAUTHORIZED',
          rolefound: authorized ? 'FOUND' : 'NOTFOUND',
          permissions: authorized ? 'ROLE' : 'DEFAULT',
        },
      });
    }
    if (url.pathname === '/api/v1/profile.json') {
      if (mock.treatmentsMode === 'denied') return send(403, { status: 403 });
      return send(200, mock.profiles);
    }
    if (url.pathname === '/api/v1/devicestatus.json') {
      if (mock.deviceStatusMode === 'denied') return send(403, { status: 403 });
      if (mock.deviceStatusMode === '500') return send(500, { status: 500 });
      const gte = url.searchParams.get('find[created_at][$gte]') ?? '';
      const lte = url.searchParams.get('find[created_at][$lte]') ?? '9999';
      const device = url.searchParams.get('find[device]');
      const count = Number(url.searchParams.get('count') ?? 10);
      const result = mock.deviceStatus
        .filter((d) => (d.created_at as string) >= gte && (d.created_at as string) <= lte)
        .filter((d) => (device === null ? true : d.device === device))
        .sort((a, b) => ((a.created_at as string) < (b.created_at as string) ? 1 : -1))
        .slice(0, count);
      return send(200, result);
    }
    if (url.pathname === '/api/v1/treatments.json') {
      if (mock.treatmentsMode === 'denied') return send(403, { status: 403 });
      // created_at is a UTC ISO string in Nightscout; bounds compare as strings.
      const gte = url.searchParams.get('find[created_at][$gte]') ?? '';
      const lte = url.searchParams.get('find[created_at][$lte]') ?? '9999';
      const lt = url.searchParams.get('find[created_at][$lt]') ?? '9999';
      const type = url.searchParams.get('find[eventType]');
      const by = url.searchParams.get('find[enteredBy]');
      const count = Number(url.searchParams.get('count') ?? 100);
      const result = mock.treatments
        .filter((t) => (t.created_at as string) >= gte && (t.created_at as string) <= lte)
        .filter((t) => (t.created_at as string) < lt && (type === null || t.eventType === type))
        .filter((t) => by === null || t.enteredBy === by)
        .sort((a, b) => ((a.created_at as string) < (b.created_at as string) ? 1 : -1))
        .slice(0, count);
      return send(200, result);
    }
    if (url.pathname !== '/api/v1/entries/sgv.json') return send(404, { status: 404 });
    switch (mock.mode) {
      case '401':
        return send(401, { status: 401, message: 'Unauthorized', description: 'Invalid/Missing' });
      case '500':
        return send(500, { status: 500 });
      case '429':
        return send(429, { status: 429 }, { 'retry-after': '1' });
      case 'slow':
        setTimeout(() => send(200, []), 5_000).unref();
        return;
      case 'invalid-json':
        return send(200, '{not json');
      case 'redirect':
        return send(302, '', { location: 'http://169.254.169.254/latest/meta-data' });
      case 'not-array':
        return send(200, { hello: 'world' });
    }
    if (!authorized) return send(401, { status: 401, message: 'Unauthorized' });
    const gte = Number(url.searchParams.get('find[date][$gte]') ?? -Infinity);
    const lte = Number(url.searchParams.get('find[date][$lte]') ?? Infinity);
    const count = Number(url.searchParams.get('count') ?? 10);
    const result = [...mock.entries]
      .filter((e) => (e.date as number) >= gte && (e.date as number) <= lte)
      .sort((a, b) => (b.date as number) - (a.date as number))
      .slice(0, count);
    return send(200, result);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  mock.close = () =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return mock;
}

export const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');

export function tempDataDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), 'nsc-test-'));
}

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NSC_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    NSC_DATA_DIR: tempDataDir(),
    NSC_SETUP_TOKEN: 'test-setup-token',
    NSC_UPSTREAM_ALLOWLIST: '127.0.0.1',
    NSC_UPSTREAM_TIMEOUT_MS: '1000',
    NSC_POLL_INTERVAL_SECONDS: '10',
    NSC_LOG_LEVEL: 'silent',
    ...overrides,
  });
}
