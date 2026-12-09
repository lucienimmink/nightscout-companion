import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { AppConfig } from '../src/config.ts';
import type { Services } from '../src/services.ts';
import {
  sha1,
  startMockNightscout,
  syntheticEntries,
  testConfig,
  type MockNightscout,
} from './helpers.ts';

const PASSWORD = 'a-long-test-password';
let mock: MockNightscout;
let config: AppConfig;
let app: FastifyInstance;
let services: Services;

async function start(cfg = config) {
  ({ app, services } = await buildApp(cfg, { logger: false }));
  services.start();
  await app.ready();
}

async function setupAdmin() {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/session/setup',
    payload: { setupToken: 'test-setup-token', username: 'admin', password: PASSWORD },
  });
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies.find((c) => c.name === 'nsc_session')!;
  return { cookie: `nsc_session=${cookie.value}`, csrf: res.json().csrfToken as string };
}

type Auth = { cookie: string; csrf: string };
const as = (auth: Auth) => ({ cookie: auth.cookie, 'x-csrf-token': auth.csrf });

beforeEach(async () => {
  mock = await startMockNightscout();
  mock.entries = syntheticEntries(50, Date.now() - 60_000);
  config = testConfig();
  await start();
});
afterEach(async () => {
  await app.close();
  await mock.close();
});

describe('bootstrap and sessions', () => {
  it('reports that setup is required and refuses a wrong setup token', async () => {
    expect((await app.inject('/api/v1/session')).json()).toMatchObject({
      setupRequired: true,
      authenticated: false,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/session/setup',
      payload: { setupToken: 'wrong', username: 'admin', password: PASSWORD },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('invalid_setup_token');
  });

  it('allows setup exactly once', async () => {
    await setupAdmin();
    const again = await app.inject({
      method: 'POST',
      url: '/api/v1/session/setup',
      payload: { setupToken: 'test-setup-token', username: 'other', password: PASSWORD },
    });
    expect(again.statusCode).toBe(409);
  });

  it('sets a hardened session cookie', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/session/setup',
      payload: { setupToken: 'test-setup-token', username: 'admin', password: PASSWORD },
    });
    const c = res.cookies[0]!;
    expect(c).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
    expect(c.secure).toBeFalsy(); // plain http in tests; 'auto' turns it on behind https
  });

  it('logs in and out, and rejects bad passwords', async () => {
    await setupAdmin();
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/session/login',
      payload: { username: 'admin', password: 'nope' },
    });
    expect(bad.statusCode).toBe(401);
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/session/login',
      payload: { username: 'ADMIN', password: PASSWORD },
    });
    expect(ok.statusCode).toBe(200);
    const auth = { cookie: `nsc_session=${ok.cookies[0]!.value}`, csrf: ok.json().csrfToken };
    const out = await app.inject({
      method: 'POST',
      url: '/api/v1/session/logout',
      headers: as(auth),
    });
    expect(out.statusCode).toBe(204);
    expect(
      (await app.inject({ url: '/api/v1/dashboard', headers: { cookie: auth.cookie } })).statusCode,
    ).toBe(401);
  });

  it('rate limits login attempts (default 10 per minute)', async () => {
    await setupAdmin();
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/session/login',
        payload: { username: 'admin', password: 'wrong-password' },
      });
      codes.push(res.statusCode);
    }
    expect(codes.slice(0, 9).every((c) => c === 401)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });

  it.each([
    '/api/v1/dashboard',
    '/api/v1/glucose/current',
    '/api/v1/glucose/history?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z',
    '/api/v1/connections',
    '/api/v1/events',
    '/api/v1/openapi.json',
  ])('requires a session for %s', async (url) => {
    const res = await app.inject(url);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ code: 'unauthorized', message: 'Authentication required' });
  });

  it('serves health without session and without data', async () => {
    const res = await app.inject('/api/v1/health');
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(['status', 'version']);
  });

  it('sets security headers and no-store on API responses', async () => {
    const res = await app.inject('/api/v1/health');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('CSRF and origin protection', () => {
  it('rejects mutations without the CSRF token', async () => {
    const auth = await setupAdmin();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: { cookie: auth.cookie },
      payload: { name: 'x', baseUrl: mock.url, authType: 'none' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('csrf_failed');
  });

  it('rejects cross-origin mutations even with a valid token', async () => {
    const auth = await setupAdmin();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: { ...as(auth), origin: 'https://evil.example' },
      payload: { name: 'x', baseUrl: mock.url, authType: 'none' },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('connections', () => {
  it('stores secrets encrypted and never returns them', async () => {
    const auth = await setupAdmin();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: as(auth),
      payload: {
        name: 'Home',
        baseUrl: mock.url,
        authType: 'access-token',
        secret: 'readable-supersecret1234',
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.body).not.toContain('supersecret');
    expect(created.json()).toMatchObject({
      hasSecret: true,
      active: true,
      authType: 'access-token',
    });

    const list = await app.inject({ url: '/api/v1/connections', headers: { cookie: auth.cookie } });
    expect(list.body).not.toContain('supersecret');

    const rows = services.db.prepare('SELECT * FROM secrets').all();
    expect(JSON.stringify(rows)).not.toContain('supersecret');
  });

  it('rejects URLs that violate the upstream policy', async () => {
    const auth = await setupAdmin();
    for (const baseUrl of [
      'https://169.254.169.254/',
      'http://example.com',
      'https://10.0.0.1',
      'file:///etc/passwd',
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/connections',
        headers: as(auth),
        payload: { name: 'x', baseUrl, authType: 'none' },
      });
      expect(res.statusCode, baseUrl).toBe(400);
    }
  });

  it('requires a secret for authenticated types', async () => {
    const auth = await setupAdmin();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: as(auth),
      payload: { name: 'x', baseUrl: mock.url, authType: 'api-secret' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().details[0].path).toBe('secret');
  });

  it('updates, keeps the secret when omitted, and deletes', async () => {
    const auth = await setupAdmin();
    const { id } = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/connections',
        headers: as(auth),
        payload: {
          name: 'A',
          baseUrl: mock.url,
          authType: 'api-secret',
          secret: 'my-api-secret-value',
        },
      })
    ).json();
    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/v1/connections/${id}`,
      headers: as(auth),
      payload: { name: 'Renamed' },
    });
    expect(patched.json()).toMatchObject({ name: 'Renamed', hasSecret: true });
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/connections/${id}`,
      headers: as(auth),
    });
    expect(del.statusCode).toBe(204);
    expect(services.db.prepare('SELECT COUNT(*) AS n FROM secrets').get()).toEqual({ n: 0 });
  });

  describe('test endpoint', () => {
    const cases: [string, Partial<MockNightscout>, string][] = [
      ['ok', {}, 'ok'],
      ['unauthorized', { mode: '401' }, 'unauthorized'],
      ['server error', { mode: '500' }, 'upstream_error'],
      ['timeout', { mode: 'slow' }, 'timeout'],
      ['invalid json', { mode: 'invalid-json' }, 'invalid_response'],
      ['unexpected shape', { mode: 'not-array' }, 'invalid_response'],
      ['redirect (not followed)', { mode: 'redirect' }, 'invalid_response'],
    ];
    it.each(cases)('%s', async (_n, patch, status) => {
      const auth = await setupAdmin();
      Object.assign(mock, patch);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/connections/test',
        headers: as(auth),
        payload: { baseUrl: mock.url, authType: 'none' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().status).toBe(status);
    });

    it('detects wrong credentials via verifyauth, sending them only in a header', async () => {
      const auth = await setupAdmin();
      mock.requiredApiSecretHeader = sha1('right-secret-value');
      const wrong = await app.inject({
        method: 'POST',
        url: '/api/v1/connections/test',
        headers: as(auth),
        payload: { baseUrl: mock.url, authType: 'api-secret', secret: 'wrong-secret-value' },
      });
      expect(wrong.json()).toMatchObject({
        status: 'unauthorized',
        authorized: false,
        reachable: true,
      });
      expect(wrong.body).not.toContain('wrong-secret-value');

      const right = await app.inject({
        method: 'POST',
        url: '/api/v1/connections/test',
        headers: as(auth),
        payload: { baseUrl: mock.url, authType: 'api-secret', secret: 'right-secret-value' },
      });
      expect(right.json()).toMatchObject({ status: 'ok', authorized: true });
      for (const r of mock.requests) {
        expect(r.query.toString()).not.toMatch(/secret|token/);
      }
    });

    it('blocks private targets that are not allowlisted', async () => {
      const auth = await setupAdmin();
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/connections/test',
        headers: as(auth),
        payload: { baseUrl: 'https://192.168.0.1', authType: 'none' },
      });
      expect(res.json().status).toBe('blocked');
    });
  });
});

describe('glucose data', () => {
  async function withActiveConnection() {
    const auth = await setupAdmin();
    await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: as(auth),
      payload: { name: 'Mock', baseUrl: mock.url, authType: 'none' },
    });
    await services.sync.pollNow();
    return auth;
  }

  it('serves a validated dashboard snapshot', async () => {
    const auth = await withActiveConnection();
    const res = await app.inject({ url: '/api/v1/dashboard', headers: { cookie: auth.cookie } });
    const body = res.json();
    expect(body.connection.name).toBe('Mock');
    expect(body.snapshot.history).toHaveLength(50);
    expect(body.snapshot.current.valueMgDl).toBeGreaterThan(0);
    expect(body.snapshot.stale).toBe(false);
    expect(body.sync.state).toBe('connected');
  });

  it('serves history from cache and from upstream for older ranges', async () => {
    const auth = await withActiveConnection();
    const now = Date.now();
    const recent = await app.inject({
      url: `/api/v1/glucose/history?from=${new Date(now - 3600_000).toISOString()}&to=${new Date(now).toISOString()}`,
      headers: { cookie: auth.cookie },
    });
    expect(recent.json().readings.length).toBeGreaterThan(10);
    const before = mock.requests.length;
    const old = await app.inject({
      url: `/api/v1/glucose/history?from=${new Date(now - 5 * 86400_000).toISOString()}&to=${new Date(now - 4 * 86400_000).toISOString()}`,
      headers: { cookie: auth.cookie },
    });
    expect(old.statusCode).toBe(200);
    expect(old.json().readings).toEqual([]);
    const sgvRequests = mock.requests.slice(before).filter((r) => r.path.endsWith('sgv.json'));
    expect(sgvRequests).toHaveLength(1);
  });

  it('validates history ranges', async () => {
    const auth = await withActiveConnection();
    for (const q of [
      'from=x&to=y',
      'from=2026-01-02T00:00:00Z&to=2026-01-01T00:00:00Z',
      'from=2026-01-01T00:00:00Z&to=2026-03-01T00:00:00Z',
    ]) {
      const res = await app.inject({
        url: `/api/v1/glucose/history?${q}`,
        headers: { cookie: auth.cookie },
      });
      expect(res.statusCode, q).toBe(400);
    }
  });
});

describe('password change', () => {
  it('requires the current password, ends other sessions and keeps this one', async () => {
    const first = await setupAdmin();
    const otherLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/session/login',
      payload: { username: 'admin', password: PASSWORD },
    });
    const other = `nsc_session=${otherLogin.cookies[0]!.value}`;

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/session/password',
      headers: as(first),
      payload: { currentPassword: 'not-it', newPassword: 'another-long-password' },
    });
    expect(wrong.statusCode).toBe(403);

    const short = await app.inject({
      method: 'POST',
      url: '/api/v1/session/password',
      headers: as(first),
      payload: { currentPassword: PASSWORD, newPassword: 'short' },
    });
    expect(short.statusCode).toBe(400);

    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/session/password',
      headers: { cookie: first.cookie },
      payload: { currentPassword: PASSWORD, newPassword: 'another-long-password' },
    });
    expect(noCsrf.statusCode).toBe(403);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/session/password',
      headers: as(first),
      payload: { currentPassword: PASSWORD, newPassword: 'another-long-password' },
    });
    expect(ok.statusCode).toBe(204);
    expect(
      (await app.inject({ url: '/api/v1/connections', headers: { cookie: first.cookie } }))
        .statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ url: '/api/v1/connections', headers: { cookie: other } })).statusCode,
    ).toBe(401);

    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/session/login',
      payload: { username: 'admin', password: PASSWORD },
    });
    expect(oldLogin.statusCode).toBe(401);
    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/session/login',
      payload: { username: 'admin', password: 'another-long-password' },
    });
    expect(newLogin.statusCode).toBe(200);
  });
});

describe('treatments', () => {
  it('are part of the dashboard and of history', async () => {
    const auth = await setupAdmin();
    const now = Date.now();
    mock.treatments = [
      {
        _id: 'meal1',
        created_at: new Date(now - 2 * 3600_000).toISOString(),
        eventType: 'Meal Bolus',
        carbs: 40,
        insulin: 4,
      },
      {
        _id: 'old1',
        created_at: new Date(now - 3 * 86400_000).toISOString(),
        eventType: 'Carb Correction',
        carbs: 15,
      },
      {
        _id: 'basal1',
        created_at: new Date(now - 2 * 86400_000).toISOString(),
        eventType: 'Temp Basal',
        duration: 30,
        absolute: 0.5,
      },
    ];
    await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: as(auth),
      payload: { name: 'Mock', baseUrl: mock.url, authType: 'none' },
    });
    await services.sync.pollNow();
    const dash = (
      await app.inject({ url: '/api/v1/dashboard', headers: { cookie: auth.cookie } })
    ).json();
    expect(dash.snapshot.treatments).toMatchObject([
      { id: 'meal1', carbsGrams: 40, insulinUnits: 4 },
    ]);
    expect(dash.sync.treatmentsError).toBeNull();

    const hist = await app.inject({
      url: `/api/v1/glucose/history?from=${new Date(now - 4 * 86400_000).toISOString()}&to=${new Date(now).toISOString()}`,
      headers: { cookie: auth.cookie },
    });
    expect(hist.json().treatments.map((t: { id: string }) => t.id)).toEqual(['old1', 'meal1']);
    expect(hist.json().treatmentsError).toBeNull();
  });
});

describe('persistence', () => {
  it('keeps users and connections across a restart', async () => {
    const auth = await setupAdmin();
    await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: as(auth),
      payload: {
        name: 'Persisted',
        baseUrl: mock.url,
        authType: 'access-token',
        secret: 'readable-abcdef',
      },
    });
    await app.close();
    await start(config);
    const list = await app.inject({ url: '/api/v1/connections', headers: { cookie: auth.cookie } });
    expect(list.json().connections[0]).toMatchObject({
      name: 'Persisted',
      active: true,
      hasSecret: true,
    });
    const active = services.connections.getActive()!;
    expect(services.connections.readSecret(active)).toBe('readable-abcdef');
  });
});

describe('logging', () => {
  it('never logs secrets, cookies or glucose payloads', async () => {
    await app.close();
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    ({ app, services } = await buildApp({ ...config, logLevel: 'trace' }, { logStream: stream }));
    services.start();
    const auth = await setupAdmin();
    await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: as(auth),
      payload: {
        name: 'L',
        baseUrl: mock.url,
        authType: 'api-secret',
        secret: 'log-me-not-secret',
      },
    });
    mock.mode = '401';
    await services.sync.pollNow();
    await app.inject({ url: '/api/v1/dashboard', headers: { cookie: auth.cookie } });
    const all = lines.join('\n');
    expect(all.length).toBeGreaterThan(0);
    expect(all).not.toContain('log-me-not-secret');
    expect(all).not.toContain(sha1('log-me-not-secret'));
    expect(all).not.toContain(auth.cookie.split('=')[1]!);
    expect(all).not.toContain(auth.csrf);
    expect(all).not.toContain(PASSWORD);
    expect(all).not.toMatch(/"sgv"|valueMgDl/);
  });
});

describe('server-sent events', () => {
  function openStream(port: number, cookie: string) {
    const events: { event: string; data: unknown }[] = [];
    let buffer = '';
    const req = http.get(
      { host: '127.0.0.1', port, path: '/api/v1/events', headers: { cookie } },
      (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          buffer += chunk;
          let idx;
          while ((idx = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            const event = /^event: (.*)$/m.exec(block)?.[1];
            const data = /^data: (.*)$/m.exec(block)?.[1];
            if (event && data) events.push({ event, data: JSON.parse(data) });
          }
        });
      },
    );
    req.on('error', () => undefined);
    return { events, close: () => req.destroy(), headers: () => req };
  }

  const waitFor = async (fn: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!fn()) {
      if (Date.now() > end) throw new Error('timeout');
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  it('sends a snapshot on connect and fans out updates from one upstream poll', async () => {
    const auth = await setupAdmin();
    await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: as(auth),
      payload: { name: 'Mock', baseUrl: mock.url, authType: 'none' },
    });
    await services.sync.pollNow();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as AddressInfo).port;

    const a = openStream(port, auth.cookie);
    const b = openStream(port, auth.cookie);
    await waitFor(() => a.events.length > 0 && b.events.length > 0);
    expect(a.events[0]!.event).toBe('snapshot');
    expect(services.broadcaster.size).toBe(2);

    const pollsBefore = mock.requests.filter((r) => r.path.endsWith('sgv.json')).length;
    mock.entries.unshift(...syntheticEntries(1, Date.now(), 1, 177));
    await services.sync.pollNow();
    await waitFor(() => [a, b].every((s) => s.events.some((e) => e.event === 'glucose.updated')));
    const pollsAfter = mock.requests.filter((r) => r.path.endsWith('sgv.json')).length;
    expect(pollsAfter - pollsBefore).toBe(1);
    const update = a.events.find((e) => e.event === 'glucose.updated')!.data as {
      added: { valueMgDl: number }[];
      dashboard: { snapshot: { current: { valueMgDl: number } } };
    };
    expect(update.added.map((r) => r.valueMgDl)).toEqual([177]);
    expect(update.dashboard.snapshot.current.valueMgDl).toBe(177);

    a.close();
    await waitFor(() => services.broadcaster.size === 1);

    // Logging out ends that session's stream.
    await app.inject({ method: 'POST', url: '/api/v1/session/logout', headers: as(auth) });
    await waitFor(() => services.broadcaster.size === 0);
    b.close();
  });

  it('tells clients to resync when the active connection changes', async () => {
    const auth = await setupAdmin();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as AddressInfo).port;
    const s = openStream(port, auth.cookie);
    await waitFor(() => s.events.length > 0);
    await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: as(auth),
      payload: { name: 'New', baseUrl: mock.url, authType: 'none' },
    });
    await waitFor(() => s.events.some((e) => e.event === 'resync.required'));
    s.close();
  });
});

describe('device tokens and the widget endpoint', () => {
  async function withData() {
    const auth = await setupAdmin();
    await app.inject({
      method: 'POST',
      url: '/api/v1/connections',
      headers: as(auth),
      payload: { name: 'Mock', baseUrl: mock.url, authType: 'none' },
    });
    await services.sync.pollNow();
    return auth;
  }
  async function createToken(auth: Auth, name = 'Desklet') {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/device-tokens',
      headers: as(auth),
      payload: { name },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as { id: string; token: string; name: string };
  }

  it('creates a token shown once, lists it without the secret, and stores only a hash', async () => {
    const auth = await withData();
    const created = await createToken(auth);
    expect(created.token).toMatch(/^nscd_[A-Za-z0-9_-]{40,}$/);
    const list = await app.inject({
      url: '/api/v1/device-tokens',
      headers: { cookie: auth.cookie },
    });
    expect(list.json().tokens).toEqual([
      expect.objectContaining({ id: created.id, name: 'Desklet', lastUsedAt: null }),
    ]);
    expect(list.body).not.toContain(created.token);
    const rows = services.db.prepare('SELECT * FROM device_tokens').all();
    expect(JSON.stringify(rows)).not.toContain(created.token);
  });

  it('requires a session and CSRF to manage tokens', async () => {
    const auth = await withData();
    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/device-tokens',
      headers: { cookie: auth.cookie },
      payload: { name: 'x' },
    });
    expect(noCsrf.statusCode).toBe(403);
    const anon = await app.inject({ url: '/api/v1/device-tokens' });
    expect(anon.statusCode).toBe(401);
  });

  it('serves the current value with a bearer token or ?token=, in the requested unit', async () => {
    const auth = await withData();
    const { token } = await createToken(auth);
    const res = await app.inject({
      url: '/api/v1/widget',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ status: 'ok', unit: 'mmol/L', direction: 'Flat', arrow: '→' });
    expect(body.text).toBe(`${body.value} →`);
    expect(body.value).toMatch(/^\d+\.\d$/);

    const mg = await app.inject({ url: `/api/v1/widget?unit=mg/dL&token=${token}` });
    expect(mg.statusCode).toBe(200);
    expect(mg.json().value).toBe(String(mg.json().valueMgDl));

    const list = await app.inject({
      url: '/api/v1/device-tokens',
      headers: { cookie: auth.cookie },
    });
    expect(list.json().tokens[0].lastUsedAt).not.toBeNull();
  });

  it('marks stale data and drops the trend', async () => {
    mock.entries = syntheticEntries(10, Date.now() - 60 * 60_000);
    const auth = await withData();
    const { token } = await createToken(auth);
    const body = (
      await app.inject({ url: '/api/v1/widget', headers: { authorization: `Bearer ${token}` } })
    ).json();
    expect(body.status).toBe('stale');
    expect(body.arrow).toBeNull();
    expect(body.delta).toBeNull();
    expect(body.text).toBe(`⚠ ${body.value}`);
    expect(body.ageMinutes).toBeGreaterThanOrEqual(60);
  });

  it('refuses sessions, unknown and revoked tokens', async () => {
    const auth = await withData();
    const { id, token } = await createToken(auth);
    expect(
      (await app.inject({ url: '/api/v1/widget', headers: { cookie: auth.cookie } })).statusCode,
    ).toBe(401);
    expect(
      (await app.inject({ url: '/api/v1/widget', headers: { authorization: 'Bearer nscd_nope' } }))
        .statusCode,
    ).toBe(401);
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/device-tokens/${id}`,
      headers: as(auth),
    });
    expect(del.statusCode).toBe(204);
    expect(
      (await app.inject({ url: '/api/v1/widget', headers: { authorization: `Bearer ${token}` } }))
        .statusCode,
    ).toBe(401);
  });

  it('does not open the rest of the API to a device token', async () => {
    const auth = await withData();
    const { token } = await createToken(auth);
    for (const url of ['/api/v1/dashboard', '/api/v1/device-tokens', '/api/v1/connections']) {
      const res = await app.inject({ url, headers: { authorization: `Bearer ${token}` } });
      expect(res.statusCode).toBe(401);
    }
  });

  it('never logs the token, also not from ?token=', async () => {
    await app.close();
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    ({ app, services } = await buildApp({ ...config, logLevel: 'trace' }, { logStream: stream }));
    services.start();
    const auth = await withData();
    const { token } = await createToken(auth);
    await app.inject({ url: `/api/v1/widget?unit=mg/dL&token=${token}` });
    await app.inject({ url: '/api/v1/widget', headers: { authorization: `Bearer ${token}` } });
    const all = lines.join('\n');
    expect(all).toContain('token=[redacted]');
    expect(all).not.toContain(token);
  });
});

describe('passkeys', () => {
  it('gives sign-in options with a one-time challenge cookie for this host', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/session/passkey/options' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ rpId: 'localhost', userVerification: 'required' });
    const cookie = res.cookies.find((c) => c.name === 'nsc_webauthn')!;
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'Strict',
      path: '/api/v1/session/passkey',
    });
  });

  it('refuses a sign-in without a challenge, with an unknown passkey, and reuse of a challenge', async () => {
    const response = { id: 'unknown-credential', type: 'public-key', rawId: 'x', response: {} };
    const noChallenge = await app.inject({
      method: 'POST',
      url: '/api/v1/session/passkey',
      payload: { response },
    });
    expect(noChallenge.statusCode).toBe(400);
    expect(noChallenge.json().code).toBe('challenge_expired');

    const opts = await app.inject({ method: 'POST', url: '/api/v1/session/passkey/options' });
    const cookie = `nsc_webauthn=${opts.cookies.find((c) => c.name === 'nsc_webauthn')!.value}`;
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/v1/session/passkey',
      headers: { cookie },
      payload: { response },
    });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json().code).toBe('invalid_passkey');
    expect(unknown.cookies.some((c) => c.name === 'nsc_session')).toBe(false);

    const again = await app.inject({
      method: 'POST',
      url: '/api/v1/session/passkey',
      headers: { cookie },
      payload: { response },
    });
    expect(again.json().code).toBe('challenge_expired');
  });

  it('uses NSC_PUBLIC_URL as relying party when a proxy hides the external port', async () => {
    await app.close();
    await start({ ...config, publicOrigin: 'https://companion.example.org:6443' });
    const res = await app.inject({ method: 'POST', url: '/api/v1/session/passkey/options' });
    expect(res.json().rpId).toBe('companion.example.org');
  });

  it('requires a session and CSRF to register, and a valid response', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/passkeys/options' })).statusCode).toBe(
      401,
    );
    const auth = await setupAdmin();
    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/passkeys/options',
      headers: { cookie: auth.cookie },
    });
    expect(noCsrf.statusCode).toBe(403);

    const opts = await app.inject({
      method: 'POST',
      url: '/api/v1/passkeys/options',
      headers: as(auth),
    });
    expect(opts.statusCode).toBe(200);
    expect(opts.json()).toMatchObject({
      rp: { id: 'localhost', name: 'Nightscout Companion' },
      user: { name: 'admin' },
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });

    const bogus = await app.inject({
      method: 'POST',
      url: '/api/v1/passkeys',
      headers: as(auth),
      payload: {
        name: 'Fake',
        response: { id: 'abc', type: 'public-key', rawId: 'abc', response: {} },
      },
    });
    expect(bogus.statusCode).toBe(400);
    expect(bogus.json().code).toBe('invalid_passkey');
    const list = await app.inject({ url: '/api/v1/passkeys', headers: { cookie: auth.cookie } });
    expect(list.json().passkeys).toEqual([]);
  });
});
