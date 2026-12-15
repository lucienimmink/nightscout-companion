import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

/**
 * Regenerates the README screenshots in docs/screenshots from synthetic demo data:
 * `pnpm screenshots` in the repository root (builds first).
 */
export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: ['screenshots.spec.ts'],
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).map((server, i) =>
    i === 0 ? { ...server, env: { MOCK_SCENARIO: 'demo' } } : server,
  ),
});
