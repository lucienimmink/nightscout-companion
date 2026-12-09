import os from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const PORT = 18090;
const dataDir = path.join(os.tmpdir(), `nsc-e2e-${Date.now()}`);

/** Runs against the production build: `pnpm build` first. */
export default defineConfig({
  testDir: './e2e',
  // README screenshots have their own config: pnpm screenshots
  testIgnore: ['screenshots.spec.ts'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node e2e/mock-nightscout.ts',
      url: 'http://127.0.0.1:18337/api/v1/verifyauth',
      reuseExistingServer: false,
    },
    {
      command: 'node ../server/dist/main.js',
      url: `http://localhost:${PORT}/api/v1/health`,
      reuseExistingServer: false,
      env: {
        NSC_PORT: String(PORT),
        NSC_HOST: '127.0.0.1',
        NSC_DATA_DIR: dataDir,
        NSC_WEB_DIR: path.resolve('dist'),
        NSC_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
        NSC_SETUP_TOKEN: 'e2e-setup-token',
        NSC_UPSTREAM_ALLOWLIST: '127.0.0.1',
        NSC_POLL_INTERVAL_SECONDS: '10',
        NSC_LOG_LEVEL: 'warn',
        // The suite logs in many times from one IP; production keeps the default of 10/min.
        NSC_LOGIN_RATE_LIMIT: '200',
      },
    },
  ],
});
