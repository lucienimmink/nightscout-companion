import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { tempDataDir, testConfig } from './helpers.ts';

let app: FastifyInstance;

beforeAll(async () => {
  const root = tempDataDir();
  writeFileSync(path.join(root, 'outside.txt'), 'outside the web root');
  const web = path.join(root, 'web');
  mkdirSync(web);
  writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>t</title>');
  writeFileSync(path.join(web, 'robots.txt'), 'User-agent: *\nAllow: /\n');
  mkdirSync(path.join(web, 'assets'));
  writeFileSync(path.join(web, 'assets', 'app-abc.js'), 'export {};');
  ({ app } = await buildApp(testConfig({ NSC_WEB_DIR: web }), { logger: false }));
});
afterAll(async () => {
  await app.close();
});

describe('web app serving', () => {
  it.each(['/', '/history', '/settings', '/settings/'])('serves %s as an app page', async (url) => {
    const res = await app.inject(url);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
  });

  it('answers unknown pages with 404 (and the app, which shows "not found")', async () => {
    const res = await app.inject('/no-such-page');
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('<!doctype html>');
  });

  it('serves real files, with long caching for hashed assets', async () => {
    expect((await app.inject('/robots.txt')).statusCode).toBe(200);
    const asset = await app.inject('/assets/app-abc.js');
    expect(asset.headers['cache-control']).toContain('immutable');
  });

  it('does not reveal which files exist outside the web root', async () => {
    const existing = await app.inject('/..%2foutside.txt');
    const missing = await app.inject('/..%2fmissing.txt');
    expect(existing.statusCode).toBe(404);
    expect(existing.statusCode).toBe(missing.statusCode);
    expect(existing.body).toBe(missing.body);
  });

  it('handles long runs of slashes in linear time', async () => {
    // Far longer than Node's header limit allows, so a quadratic scan takes many seconds.
    const start = performance.now();
    const res = await app.inject(`/a${'/'.repeat(200_000)}x`);
    expect(res.statusCode).toBe(404);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('does not count static files towards the rate limit, only the API', async () => {
    for (let i = 0; i < 650; i++) {
      const res = await app.inject(i % 2 ? '/assets/app-abc.js' : '/history');
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-ratelimit-remaining']).toBeUndefined();
    }
    const api = await app.inject('/api/v1/session');
    expect(api.statusCode).not.toBe(429);
    expect(Number(api.headers['x-ratelimit-remaining'])).toBeGreaterThan(590);
  });

  it('keeps every response out of search engines', async () => {
    for (const url of ['/', '/no-such-page', '/robots.txt', '/api/v1/health', '/api/v1/nope']) {
      expect((await app.inject(url)).headers['x-robots-tag']).toBe('noindex, nofollow');
    }
  });
});
