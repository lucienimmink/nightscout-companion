/**
 * README screenshots from synthetic demo data (MOCK_SCENARIO=demo). Not part of the test
 * suite; run `pnpm screenshots` in the repository root (builds first).
 */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const OUT = path.resolve('../../docs/screenshots');
const USER = 'demo';
const PASSWORD = 'demo-password-long-enough';

test.use({ reducedMotion: 'reduce' });

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('Username').fill(USER);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('img', { name: /readings from/ })).toBeVisible();
}

test.describe.serial('screenshots', () => {
  test('set up', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Setup token').fill('e2e-setup-token');
    await page.getByLabel('Username').fill(USER);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Repeat password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByLabel('Name').fill('My Nightscout');
    await page.getByLabel('Nightscout URL').fill('http://127.0.0.1:18337');
    await page.getByLabel('No authentication').check();
    await page.getByRole('button', { name: 'Save and connect' }).click();
    await expect(page.getByTestId('sync-status')).toContainText('Live');
  });

  test('dashboard, light and dark', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await signIn(page);
    await page.getByRole('button', { name: '24h' }).click();
    await expect(page.getByRole('img', { name: /treatments recorded/ })).toBeVisible();
    await page.screenshot({ path: `${OUT}/dashboard-light.png` });
    await page.emulateMedia({ colorScheme: 'dark' });
    // The colors fade to the dark style: wait until that is done.
    await page.waitForFunction(() =>
      document.getAnimations().every((a) => a.playState !== 'running'),
    );
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}/dashboard-dark.png` });
  });

  test('history with statistics', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1250 });
    await signIn(page);
    await page.getByRole('link', { name: 'History' }).first().click();
    await page.getByRole('button', { name: 'Earlier' }).click();
    await expect(page.getByRole('list', { name: 'Time in range' })).toBeVisible();
    await page.screenshot({ path: `${OUT}/history.png`, fullPage: true });
  });

  test('insights over 30 days', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1280, height: 1400 });
    await signIn(page);
    await page.getByRole('link', { name: 'History' }).first().click();
    await page.getByRole('button', { name: '30 days' }).click();
    await expect(page.getByRole('img', { name: /Daily pattern over 3\d days/ })).toBeVisible({
      timeout: 60_000,
    });
    // The page reloads itself until the background import has stored the whole period.
    await expect(page.getByText(/Readings are stored from/)).toHaveCount(0, { timeout: 110_000 });
    await page.screenshot({ path: `${OUT}/insights.png` });
  });

  test('history on a phone: one chart at a time', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await page.getByRole('link', { name: 'History' }).first().click();
    await page.getByRole('combobox', { name: 'Period' }).selectOption({ label: '30 days' });
    // Long periods have no tab for the chart of every reading: wait until it has gone.
    await expect(page.getByRole('tab')).toHaveCount(4, { timeout: 60_000 });
    await page.getByRole('tab', { name: 'Average' }).click();
    await expect(page.getByRole('heading', { name: /^Average by time of day · / })).toBeVisible({
      timeout: 60_000,
    });
    await page.screenshot({ path: `${OUT}/mobile-history.png` });
  });

  test('mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await page.getByRole('button', { name: '6h' }).click();
    await page.screenshot({ path: `${OUT}/mobile.png` });
  });
});
