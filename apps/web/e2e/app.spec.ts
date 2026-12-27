import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const MOCK = 'http://127.0.0.1:18337';
const USER = 'admin';
const PASSWORD = 'e2e-password-long-enough';

async function control(path: string) {
  const res = await fetch(`${MOCK}/__control/${path}`, { method: 'POST' });
  expect(res.ok).toBe(true);
}

/** Collects CSP violations and console errors, which must stay empty. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('Username').fill(USER);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Current glucose' })).toBeVisible();
}

/** Opens Settings, then one of its categories (sidebar on desktop). */
async function openSettings(page: Page, category?: string) {
  await page.getByRole('link', { name: 'Settings' }).first().click();
  if (category) {
    await page
      .getByRole('navigation', { name: 'Settings categories' })
      .getByRole('link', { name: category })
      .click();
  }
}

test.describe.serial('Nightscout Companion', () => {
  test('first-run setup is protected by the setup token, then connects to Nightscout', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();

    await page.getByLabel('Setup token').fill('wrong-token');
    await page.getByLabel('Username').fill(USER);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Repeat password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('alert')).toContainText('setup token is not valid');

    await page.getByLabel('Setup token').fill('e2e-setup-token');
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page.getByRole('heading', { name: 'Connect to Nightscout' })).toBeVisible();
    await page.getByLabel('Nightscout URL').fill(MOCK);
    await page.getByLabel('No authentication').check();
    await page.getByRole('button', { name: 'Test connection' }).click();
    await expect(page.getByTestId('test-result')).toContainText('Connection works');

    await page.getByRole('button', { name: 'Save and connect' }).click();
    await expect(page.getByTestId('current-value')).toBeVisible();
    await expect(page.getByTestId('status-badge')).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('Live');
    await expect(page.getByRole('img', { name: /readings from/ })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('blocked URLs give a clear error and nothing is saved', async ({ page }) => {
    await login(page);
    await openSettings(page, 'Connection');
    await page.getByRole('button', { name: 'Add connection…' }).click();
    await page.getByLabel('Nightscout URL').fill('https://169.254.169.254');
    await page.getByLabel('No authentication').check();
    await page.getByRole('button', { name: 'Test connection' }).click();
    await expect(page.getByTestId('test-result')).toContainText('allowlist');
  });

  test('new readings reach two browsers via SSE', async ({ browser }) => {
    const a = await browser.newPage();
    const b = await browser.newPage();
    await login(a);
    await login(b);
    await control('reading?sgv=200');
    // Poll interval is 10 s in the test stack.
    for (const p of [a, b]) {
      await expect(p.getByTestId('current-value')).toHaveText('11.1', { timeout: 25_000 });
      await expect(p.getByTestId('status-badge')).toContainText('High');
      await expect(p).toHaveTitle('11.1 ↑ · Nightscout Companion');
      await expect(p.locator('meta[name="application-title"]')).toHaveAttribute(
        'content',
        '11.1 ↑',
      );
    }
    await a.close();
    await b.close();
  });

  test('preferences: unit, theme and period', async ({ page }) => {
    await login(page);
    await page.getByRole('link', { name: 'Settings' }).first().click();
    await page.getByRole('button', { name: 'mg/dL' }).click();
    await openSettings(page, 'Appearance');
    await expect(page).toHaveURL(/\/settings#appearance$/);
    await page.getByRole('button', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('link', { name: 'Dashboard' }).first().click();
    await expect(page.getByTestId('current-value')).toHaveText(/^\d{2,3}$/);
    await page.getByRole('button', { name: '24h' }).click();
    await expect(page.getByRole('heading', { name: 'Last 24 hours' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Last 24 hours' })).toBeVisible();
  });

  test('preferences are saved to the account and follow to other browsers, live', async ({
    browser,
  }) => {
    // A fresh browser (no local storage) gets the choices of the previous test from the account.
    const a = await browser.newPage();
    const errors = watchErrors(a);
    await login(a);
    await expect(a.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(a.getByRole('heading', { name: 'Last 24 hours' })).toBeVisible();
    await expect(a.getByTestId('current-value')).toHaveText(/^\d{2,3}$/);

    const b = await browser.newPage();
    await login(b);
    await expect(b.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(b.getByRole('heading', { name: 'Last 24 hours' })).toBeVisible();

    // Changes in one browser reach the other without a reload (and reset the defaults).
    await openSettings(a, 'Appearance');
    await expect(a.getByText('Saved to your account')).toBeVisible();
    await a.getByRole('button', { name: 'Follow system' }).click();
    await openSettings(a, 'Glucose & data');
    await a.getByRole('button', { name: 'mmol/L' }).click();
    await a.getByRole('link', { name: 'Dashboard' }).first().click();
    await a.getByRole('button', { name: '6h' }).click();

    await expect(b.locator('html')).not.toHaveAttribute('data-theme', /.*/);
    await expect(b.getByTestId('current-value')).toHaveText(/^\d{1,2}\.\d$/);
    await expect(b.getByRole('heading', { name: 'Last 6 hours' })).toBeVisible();
    expect(errors).toEqual([]);
    await a.close();
    await b.close();
  });

  test('the language follows the browser and can be chosen in settings', async ({ browser }) => {
    const ctx = await browser.newContext({ locale: 'nl-NL' });
    const page = await ctx.newPage();
    const errors = watchErrors(page);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'nl');
    await page.getByLabel('Gebruikersnaam').fill(USER);
    await page.getByLabel('Wachtwoord', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Huidige glucose' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Laatste 6 uur' })).toBeVisible();

    // A chosen language applies at once, including the writing direction.
    await page.getByRole('link', { name: 'Instellingen' }).first().click();
    await page
      .getByRole('navigation', { name: 'Categorieën instellingen' })
      .getByRole('link', { name: 'Weergave' })
      .click();
    await page.locator('select#language').selectOption('ar');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { name: 'المظهر' }).first()).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    // Back to following the browser; wait until that is saved, as later tests expect English.
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/preferences') && r.request().method() === 'PUT',
    );
    await page.locator('select#language').selectOption('auto');
    await saved;
    await expect(page.locator('html')).toHaveAttribute('lang', 'nl');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('heading', { name: 'Weergave' }).first()).toBeVisible();
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('dashboard shows time in range for the selected period', async ({ page }) => {
    await login(page);
    await expect(
      page.getByRole('img', { name: /Time in range, last [0-9]+ hours: .*In range [0-9]+%/ }),
    ).toBeVisible();
    await page.getByRole('button', { name: '3h' }).click();
    await expect(page.getByRole('img', { name: /Time in range, last 3 hours/ })).toBeVisible();
  });

  test('a new dashboard period cross-fades the chart instead of moving every dot', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await login(page);
    await expect(page.getByRole('img', { name: /readings from/ })).toBeVisible();
    const animated = await page.evaluate(async () => {
      const dash = document
        .querySelector('app-shell')!
        .shadowRoot!.querySelector('glucose-dashboard')!;
      const buttons = [...dash.shadowRoot!.querySelectorAll('button')];
      const current = buttons.find((b) => b.getAttribute('aria-pressed') === 'true')!;
      buttons.find((b) => b !== current && /^\d+h$/.test(b.textContent!.trim()))!.click();
      const pseudo = new Set<string>();
      let elements = 0;
      for (let i = 0; i < 150; i++) {
        for (const a of document.getAnimations()) {
          const p = (a.effect as KeyframeEffect | null)?.pseudoElement;
          if (p) pseudo.add(p);
        }
        // Animations of the chart's own elements live in its shadow root.
        const chart = dash.shadowRoot!.querySelector('glucose-chart')!;
        elements += chart.shadowRoot!.getAnimations().length;
        if (pseudo.size > 0 && document.documentElement.dataset.navDirection === undefined) break;
        await new Promise((r) => requestAnimationFrame(r));
      }
      return { pseudo: [...pseudo], elements };
    });
    expect(animated.pseudo).toContain('::view-transition-old(dashboard-chart)');
    expect(animated.pseudo).toContain('::view-transition-new(dashboard-chart)');
    expect(animated.elements).toBe(0);
    expect(errors).toEqual([]);
  });

  test('the chart tooltip stays inside a narrow window and adds no scrollbar', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await login(page);
    const chart = page.getByRole('img', { name: /readings from/ });
    await chart.scrollIntoViewIfNeeded();
    const size = () =>
      page.evaluate(() => ({
        w: document.documentElement.scrollWidth,
        h: document.documentElement.scrollHeight,
      }));
    const before = await size();
    const tooltip = page.locator('glucose-chart .chart-tooltip');
    for (const key of ['End', 'Home']) {
      await chart.focus();
      await page.keyboard.press(key);
      await expect(tooltip).toBeVisible();
      const box = (await tooltip.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
      expect(box.y + box.height).toBeLessThanOrEqual(740);
      // Anchored to the selected point: right above or below it, not at a fixed place.
      const point = await page
        .locator('glucose-chart .chart-anchor')
        .evaluate((el) => el.getBoundingClientRect().y);
      const gap = Math.min(Math.abs(point - (box.y + box.height)), Math.abs(box.y - point));
      expect(gap).toBeLessThanOrEqual(16);
      expect(await size()).toEqual(before);
    }
  });

  test('chart is keyboard accessible and has a table alternative', async ({ page }) => {
    await login(page);
    const chart = page.getByRole('img', { name: /readings from/ });
    await chart.focus();
    await page.keyboard.press('End');
    await expect(page.locator('glucose-chart').getByRole('status')).toBeVisible();
    await page.getByRole('button', { name: 'Show as table' }).click();
    await expect(
      page
        .getByRole('region', { name: /as table/ })
        .getByRole('row')
        .nth(1),
    ).toBeVisible();
  });

  test('treatments are shown read-only in the chart', async ({ page }) => {
    await login(page);
    await expect(page.getByRole('img', { name: /2 treatments recorded/ })).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Show as table' }).click();
    await expect(page.getByRole('table', { name: 'Treatments' })).toContainText(
      'Meal Bolus: 30 g carbs, 3 U insulin (synthetic)',
    );
    // The preference hides them again.
    await page.getByRole('link', { name: 'Settings' }).first().click();
    await page.getByRole('switch', { name: 'Show treatments' }).click();
    await page.getByRole('link', { name: 'Dashboard' }).first().click();
    await expect(page.getByRole('img', { name: /readings from/ })).not.toHaveAccessibleName(
      /treatment/,
    );
    await page.getByRole('link', { name: 'Settings' }).first().click();
    // Wait until the account has it again: later tests rely on treatments being shown.
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/preferences') && r.request().method() === 'PUT' && r.ok(),
    );
    await page.getByRole('switch', { name: 'Show treatments' }).click();
    await saved;
  });

  test('the pump card shows what the loop app reported', async ({ page }) => {
    await login(page);
    const card = page.getByRole('region', { name: 'Pump and sensor' });
    await expect(card).toBeVisible();
    for (const [label, value] of [
      ['Insulin on board', '1.85 U'],
      ['Carbs on board', '24 g'],
      ['Reservoir', '143 U'],
      ['Reservoir changed', '1 d 6 h'],
      ['Pump battery', '76%'],
      ['Battery left (estimate)', '≈ 3 d '],
      ['Infusion set', '1 d 6 h'],
      ['Sensor', '4 d 4 h'],
    ] as const) {
      await expect(
        card.getByTestId('pump-item').filter({ has: page.getByText(label, { exact: true }) }),
      ).toContainText(value);
    }
    await expect(
      card.getByTestId('pump-item').filter({ hasText: 'Latest pump data' }),
    ).toContainText('min ago');
  });

  test('history page loads a chosen period', async ({ page }) => {
    await login(page);
    await page.getByRole('link', { name: 'History' }).first().click();
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Time in range', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Statistics' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Time in range' })).toContainText('In range');
    // The mock has a meal bolus (30 g, 3 U) and a correction (1.5 U) today, a pump profile and
    // temp basals: insulin is split into bolus, basal and their total.
    const metrics = page.getByRole('list', { name: 'Statistics' });
    await expect(metrics).toContainText(/Carbs per day\s*\d+ g/);
    await expect(metrics).toContainText(/Total insulin per day\s*\d+[.,]\d U/);
    const perDay = async (label: string) => {
      // The row whose title is the label, not the explanation that also names it.
      const row = metrics
        .locator(':scope > li')
        .filter({ hasText: new RegExp(`^\\s*${label}\\s`) });
      const text = await row.innerText();
      return Number(/([\d.,]+) U/.exec(text)![1]!.replace(',', '.'));
    };
    const bolus = await perDay('Bolus per day');
    const basal = await perDay('Basal per day');
    expect(basal).toBeGreaterThan(0);
    expect(Math.abs((await perDay('Total insulin per day')) - (bolus + basal))).toBeLessThan(0.15);
    await page.getByText('How is this calculated?').click();
    await expect(page.getByText(/Standard deviation.*square root/)).toBeVisible();
    const explained = page.locator('glucose-stats details li');
    await expect(explained.filter({ hasText: 'length of the period' })).toContainText(
      'Carbs and bolus per day',
    );
    await expect(explained.filter({ hasText: 'temp basals' })).toContainText('Basal per day');
    // Every period has the daily pattern and the charts per 3 hours of the day.
    await expect(page.getByRole('img', { name: /^Daily pattern over 1 day \(/ })).toBeVisible();
    // The mock never goes below 85 mg/dL: no low events, said in words as well.
    await expect(
      page.getByRole('img', { name: 'Low events by time of day: none over 1 day.' }),
    ).toBeVisible();
    const average = page.getByRole('img', { name: /^Average glucose by time of day over 1 day/ });
    await expect(average).toBeVisible();
    await average.focus();
    await page.keyboard.press('Home');
    await expect(page.getByRole('status').filter({ hasText: /Average \d/ })).toContainText(
      /readings?/,
    );
    await page
      .locator('glucose-slot-average')
      .getByRole('button', { name: 'Show as table' })
      .click();
    await expect(
      page.getByRole('region', { name: 'Average by time of day as table' }).getByRole('row'),
    ).toHaveCount(9);
    await page.getByRole('button', { name: '3 days' }).click();
    await expect(page.getByRole('img', { name: /Glucose history/ })).toBeVisible();
    await page.getByRole('button', { name: 'Earlier' }).click();
    await expect(page.getByRole('img', { name: /Glucose history/ })).toBeVisible();
  });

  test('long periods show the daily pattern and GMI from the stored history', async ({ page }) => {
    await login(page);
    await page.getByRole('link', { name: 'History' }).first().click();
    await page.getByRole('button', { name: '30 days' }).click();
    // The mock has 20 days: the period starts before the stored history.
    await expect(page.getByText(/Readings are stored from/)).toBeVisible();
    // The import runs in the background and the page reloads itself every 3 s, without a
    // button, until the import is done.
    await expect(page.getByText(/updates by itself/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
    const reload = () => page.waitForRequest(/\/api\/v1\/glucose\/series/, { timeout: 5000 });
    await reload();
    await reload();
    const pattern = page.getByRole('img', { name: /Daily pattern over \d+ days/ });
    await expect(pattern).toBeVisible({ timeout: 45_000 });
    // Long periods are not charted reading by reading.
    await expect(page.getByRole('img', { name: /Glucose history/ })).toHaveCount(0);
    // 20 of 30 days have data: below 70 % coverage, so no GMI value.
    await expect(page.getByText('GMI (estimated HbA1c)')).toBeVisible();
    await expect(page.getByText('Not enough data')).toBeVisible();
    // Treatments for long periods come along with the stored values.
    await expect(page.getByRole('list', { name: 'Statistics' })).toContainText(
      /Carbs per day\s*\d+ g/,
    );
    await expect(page.getByRole('list', { name: 'Statistics' })).toContainText(
      /Basal per day\s*\d+[.,]\d U/,
    );

    await pattern.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('status').filter({ hasText: 'Median' })).toContainText(
      'Middle 50%',
    );
    await page.locator('glucose-pattern').getByRole('button', { name: 'Show as table' }).click();
    await expect(page.getByRole('region', { name: 'Daily pattern as table' })).toBeVisible();

    // 14 days: the pattern and a GMI value, no chart of every reading.
    await page.getByRole('button', { name: '14 days' }).click();
    await expect(page.getByRole('heading', { name: 'Daily pattern' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Glucose history/ })).toHaveCount(0);
    await expect(page.getByText(/\d[.,]\d% · \d+\s+mmol\/mol/)).toBeVisible();

    // One week: the pattern and statistics, no GMI and no chart of every reading.
    await page.getByRole('button', { name: '7 days' }).click();
    await expect(page.getByRole('heading', { name: 'Daily pattern' })).toBeVisible();
    await expect(page.getByText('GMI (estimated HbA1c)')).toHaveCount(0);
    await expect(page.getByRole('img', { name: /Glucose history/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Time in range', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Statistics' })).toBeVisible();
    // Three days: every reading is charted again.
    await page.getByRole('button', { name: '3 days' }).click();
    await expect(page.getByRole('img', { name: /Glucose history/ })).toBeVisible();
  });

  test('a new history period morphs the cards in a view transition', async ({ page }) => {
    const errors = watchErrors(page);
    await login(page);
    await page.getByRole('link', { name: 'History' }).first().click();
    await expect(page.getByRole('img', { name: /Glucose history/ })).toBeVisible();
    /** Clicks a period and returns the pseudo-elements that animate once its data is shown. */
    const animatedOnPeriod = (label: string) =>
      page.evaluate(async (label) => {
        const view = document
          .querySelector('app-shell')!
          .shadowRoot!.querySelector('history-view')!;
        [...view.shadowRoot!.querySelectorAll('button')]
          .find((b) => b.textContent?.trim() === label)!
          .click();
        // The transition starts when the period's data has arrived; collect what animates.
        const seen = new Set<string>();
        for (let i = 0; i < 150; i++) {
          for (const a of document.getAnimations()) {
            const p = (a.effect as KeyframeEffect | null)?.pseudoElement;
            if (p) seen.add(p);
          }
          if (seen.size > 0 && document.documentElement.dataset.navDirection === undefined) break;
          await new Promise((r) => requestAnimationFrame(r));
        }
        return [...seen];
      }, label);

    // 1 → 3 days, while the page transition to History may still run: the same cards move
    // and resize.
    const same = await animatedOnPeriod('3 days');
    expect(same).toContain('::view-transition-group(history-readings)');
    expect(same).toContain('::view-transition-group(history-pattern)');
    expect(same).toContain('::view-transition-group(history-lows)');
    expect(same).toContain('::view-transition-group(history-average)');
    expect(same).toContain('::view-transition-group(history-stats)');
    await expect(page.locator('html')).not.toHaveAttribute('data-nav-direction', /.*/);
    // 3 → 7 days: the chart of every reading leaves, the other cards move up.
    const swap = await animatedOnPeriod('7 days');
    expect(swap).toContain('::view-transition-old(history-readings)');
    expect(swap).not.toContain('::view-transition-new(history-readings)');
    expect(swap).toContain('::view-transition-group(history-pattern)');
    await expect(page.getByRole('heading', { name: 'Daily pattern' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('stored data shows counts and sizes of the stored readings', async ({ page }) => {
    const errors = watchErrors(page);
    await login(page);
    await openSettings(page, 'Stored data');
    const readings = page.getByRole('list', { name: 'Stored readings' });
    await expect(readings).toContainText(/Readings\s*[\d,.\s]+/);
    await expect(readings).toContainText(/Typical interval\s*5 min/);
    await expect(readings).toContainText(/smaller after compression/);
    // Kept for two years by default.
    await expect(readings).toContainText(/Kept for\s*730 days/);
    expect(errors).toEqual([]);
  });

  test('prediction can be switched on, up to two hours, with a disclaimer', async ({ page }) => {
    // Fresh readings every 5 minutes, so there is a basis for a prediction.
    await control('reset');
    await login(page);
    await expect(page.getByTestId('prediction-note')).toHaveCount(0);
    await openSettings(page, 'Glucose & data');
    const sw = page.getByRole('switch', { name: 'Show prediction' });
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText(/estimate .* Do not use it for treatment decisions/)).toBeVisible();
    await sw.click();
    const windows = page.getByRole('group', { name: /Prediction window/ });
    await expect(windows.getByRole('button')).toHaveText(['30 min', '1 h', '1.5 h', '2 h']);
    await windows.getByRole('button', { name: '2 h' }).click();

    await page.getByRole('link', { name: 'Dashboard' }).first().click();
    const note = page.getByTestId('prediction-note');
    await expect(note).toContainText('Prediction for the next 2 hours', { timeout: 15_000 });
    await expect(note).toContainText('Do not use it for treatment decisions');
    await expect(page.getByRole('img', { name: /readings from/ })).toHaveAccessibleName(
      /Prediction, an estimate that is not for treatment decisions: about [\d.,]+ mmol\/L/,
    );

    // Off again, and saved to the account before the next test.
    await openSettings(page, 'Glucose & data');
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/preferences') && r.request().method() === 'PUT' && r.ok(),
    );
    await page.getByRole('switch', { name: 'Show prediction' }).click();
    await saved;
    await page.getByRole('link', { name: 'Dashboard' }).first().click();
    await expect(page.getByRole('heading', { name: 'Current glucose' })).toBeVisible();
    await expect(page.getByTestId('prediction-note')).toHaveCount(0);
  });

  test('upstream failure is shown and recovery is automatic', async ({ page }) => {
    await login(page);
    await control('mode?m=500');
    await expect(page.getByText('Cannot get new data from Nightscout')).toBeVisible({
      timeout: 25_000,
    });
    await expect(page.getByTestId('current-value')).toBeVisible(); // last known value stays
    await control('mode?m=ok');
    await expect(page.getByText('Cannot get new data from Nightscout')).toBeHidden({
      timeout: 40_000,
    });
  });

  test('stale data is never shown as in range', async ({ page }) => {
    await login(page);
    await control('stale');
    // Another Nightscout URL drops the stored readings and loads from that site, whose latest
    // reading is 40 minutes old.
    const setUrl = async (url: string) => {
      await openSettings(page, 'Connection');
      await page.getByRole('button', { name: 'Edit' }).click();
      await page.getByLabel('Nightscout URL').fill(url);
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
    };
    await setUrl(`${MOCK}/other`);
    await page.getByRole('link', { name: 'Dashboard' }).first().click();
    await expect(page.getByTestId('status-badge')).toHaveText(/No recent data/, {
      timeout: 15_000,
    });
    await expect(page.getByText('may no longer be accurate')).toBeVisible();
    await control('reset');
    await setUrl(MOCK);
  });

  test('browser offline is shown and recovers', async ({ page, context }) => {
    await login(page);
    await context.setOffline(true);
    await expect(page.getByTestId('sync-status')).toContainText('This device is offline');
    await expect(page.getByTestId('current-value')).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByTestId('sync-status')).toContainText('Live', { timeout: 15_000 });
  });

  test('after a reload without a server, the saved copy is shown with its age', async ({
    page,
    context,
  }) => {
    await login(page);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await expect
      .poll(() => page.evaluate(() => !!localStorage.getItem('nsc.offline-copy.v1')))
      .toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('Showing data saved on this device')).toBeVisible();
    await expect(page.getByTestId('current-value')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    // Coming back online reconnects by itself.
    await context.setOffline(false);
    await expect(page.getByTestId('sync-status')).toContainText('Live', { timeout: 15_000 });
    await expect(page.getByText('Showing data saved on this device')).toBeHidden();
  });

  test('admins manage users: add, change role, reset password and delete; never themselves', async ({
    page,
    browser,
  }) => {
    const errors = watchErrors(page);
    await login(page);
    await openSettings(page, 'Users');
    const users = page.getByRole('list', { name: 'Users' });
    await expect(users).toContainText('admin (you)');
    // No way to delete yourself.
    await expect(page.getByRole('button', { name: 'Delete admin' })).toHaveCount(0);

    await page.getByLabel('Username').fill('family');
    await page.getByLabel('Password', { exact: true }).fill('family-password-1');
    await page.getByLabel('Repeat password').fill('family-password-1');
    await page.getByRole('button', { name: 'Add user' }).click();
    await expect(page.getByRole('status')).toContainText('family can now sign in as viewer');
    await expect(users).toContainText('Viewer');

    // The viewer sees data, but not the connection or user management.
    const other = await browser.newContext();
    const viewer = await other.newPage();
    await viewer.goto('/');
    await viewer.getByLabel('Username').fill('family');
    await viewer.getByLabel('Password', { exact: true }).fill('family-password-1');
    await viewer.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(viewer.getByTestId('current-value')).toBeVisible();
    await viewer.getByRole('link', { name: 'Settings' }).first().click();
    const categories = viewer.getByRole('navigation', { name: 'Settings categories' });
    await expect(categories.getByRole('link', { name: 'Security' })).toBeVisible();
    await expect(categories.getByRole('link', { name: 'Users' })).toHaveCount(0);
    // The connection can be tested, not changed.
    await categories.getByRole('link', { name: 'Connection' }).click();
    await viewer.getByRole('button', { name: 'Test' }).click();
    await expect(viewer.getByRole('status').filter({ hasText: '✓' })).toBeVisible();
    for (const name of ['Edit', 'Make active', 'Add connection…']) {
      await expect(viewer.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    await expect(viewer.getByRole('button', { name: /^Delete / })).toHaveCount(0);
    // Nor create device tokens.
    await categories.getByRole('link', { name: 'Connected apps' }).click();
    await expect(viewer.getByText('Only an administrator can create device tokens.')).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Create token' })).toHaveCount(0);

    // Making them an administrator applies to their open app right away.
    await page.getByRole('button', { name: 'Edit family' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit family' });
    await dialog.getByRole('button', { name: 'Administrator' }).click();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status')).toContainText('family saved');
    await expect(categories.getByRole('link', { name: 'Users' })).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Create token' })).toBeVisible();

    // Your own role cannot be changed.
    await page.getByRole('button', { name: 'Edit admin' }).click();
    const own = page.getByRole('dialog', { name: 'Edit admin' });
    await expect(own.getByRole('button', { name: 'Viewer' })).toBeDisabled();
    await own.getByRole('button', { name: 'Cancel' }).click();

    // A new password signs them out.
    await page.getByRole('button', { name: 'Edit family' }).click();
    await dialog.getByLabel('New password (optional)').fill('family-password-2');
    await dialog.getByLabel('Repeat password').fill('family-password-2');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status')).toContainText('signed out everywhere');
    expect((await viewer.request.get('/api/v1/dashboard')).status()).toBe(401);

    await page.getByRole('button', { name: 'Delete family' }).click();
    await page
      .getByRole('dialog', { name: 'Delete family?' })
      .getByRole('button', { name: 'Delete' })
      .click();
    await expect(page.getByRole('status')).toContainText('family was deleted');
    await expect(users).not.toContainText('family');
    await other.close();
    expect(errors).toEqual([]);
  });

  test('changing the password signs out other sessions', async ({ page, browser }) => {
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await login(otherPage);
    await login(page);
    await openSettings(page, 'Security');
    const change = async (from: string, to: string) => {
      await page.getByLabel('Current password').fill(from);
      await page.getByLabel('New password', { exact: true }).fill(to);
      await page.getByLabel('Repeat new password').fill(to);
      await page.getByRole('button', { name: 'Change password' }).click();
      await expect(
        page.getByText('Password changed. Other sessions were signed out.'),
      ).toBeVisible();
    };
    await page.getByLabel('Current password').fill('wrong-password-123');
    await page.getByLabel('New password', { exact: true }).fill('another-long-password');
    await page.getByLabel('Repeat new password').fill('another-long-password');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText('The current password is not correct.')).toBeVisible();

    await change(PASSWORD, 'another-long-password');
    expect((await otherPage.request.get('/api/v1/dashboard')).status()).toBe(401);
    // This session stays valid; restore the password for the remaining tests.
    await change('another-long-password', PASSWORD);
    await other.close();
  });

  test('a device token reads the widget value until it is revoked', async ({ page }) => {
    const errors = watchErrors(page);
    await login(page);
    await openSettings(page, 'Connected apps');
    await page.getByLabel('Device name').fill('E2E desklet');
    await page.getByRole('button', { name: 'Create token' }).click();
    const token = (await page.getByTestId('token-value').textContent())!.trim();
    expect(token).toMatch(/^nscd_/);
    await expect(page.getByTestId('url-token-value')).toContainText(`?token=${token}`);

    const widget = new URL('/api/v1/widget', page.url()).href;
    const read = () => fetch(widget, { headers: { authorization: `Bearer ${token}` } });
    const res = await read();
    expect(res.status).toBe(200);
    // Earlier tests may have left stale data behind; either way a value is served.
    expect((await res.json()).valueMgDl).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('token-value')).toHaveCount(0);
    await page.getByRole('button', { name: 'Revoke E2E desklet' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
    await expect(page.getByText('No device tokens yet.')).toBeVisible();
    expect((await read()).status).toBe(401);
    expect(errors).toEqual([]);
  });

  test('unknown pages are a real 404, titles name the page, nothing is indexed', async ({
    page,
  }) => {
    await login(page);
    const res = await page.request.get('/no-such-page');
    expect(res.status()).toBe(404);
    expect(res.headers()['x-robots-tag']).toBe('noindex, nofollow');
    await page.goto('/no-such-page');
    await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible();
    await expect(page).toHaveTitle(/Page not found · Nightscout Companion$/);
    await page.getByRole('link', { name: 'History' }).first().click();
    await expect(page).toHaveTitle(/ · History · Nightscout Companion$/);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow',
    );
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Nightscout/);
  });

  test('settings: categories in a sidebar, a list with a back button on phones', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await login(page);
    await page.getByRole('link', { name: 'Settings' }).first().click();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Show treatments' })).toBeHidden();
    await page.getByRole('link', { name: /^Security/ }).click();
    await expect(page.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
    await expect(page.getByLabel('Current password')).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('link', { name: /^Glucose & data/ })).toBeVisible();
    // A category can be opened directly.
    await page.goto('/settings#apps');
    await expect(page.getByRole('heading', { name: 'Connected apps', level: 1 })).toBeVisible();
    await ctx.close();
  });

  test('the app updates and restarts from settings, in every open window', async ({
    page,
    context,
  }) => {
    await login(page);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.goto('/settings#about');
    const button = page.getByRole('button', { name: 'Update and restart' });
    await button.click();
    await expect(page.getByText('You already have the newest version.')).toBeVisible();

    const other = await context.newPage();
    await other.goto('/');
    await expect(other.getByTestId('current-value')).toBeVisible();
    // A changed service worker is what a new version looks like to the browser.
    const file = 'dist/sw.js';
    const original = readFileSync(file, 'utf8');
    try {
      writeFileSync(file, `${original}\n// new version`);
      const restarted = [page, other].map((p) => p.waitForEvent('load'));
      await button.click();
      await Promise.all(restarted);
      await expect(button).toBeVisible();
      await expect(other.getByTestId('current-value')).toBeVisible();
      expect(
        await page.evaluate(async () => (await navigator.serviceWorker.ready).waiting),
      ).toBeNull();
    } finally {
      writeFileSync(file, original);
    }
  });

  test('history on a phone shows one chart at a time, chosen with a view switcher', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const errors = watchErrors(page);
    await login(page);
    await page.getByRole('link', { name: 'History' }).first().click();
    const tabs = page.getByRole('tablist', { name: 'Charts' });
    await expect(tabs.getByRole('tab')).toHaveText([
      'Readings',
      'Pattern',
      'Lows',
      'Average',
      'Statistics',
    ]);
    // The first view: the chart of every reading, and nothing else.
    await expect(page.getByRole('tab', { name: 'Readings' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('img', { name: /Glucose history/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Daily pattern' })).toHaveCount(0);
    // Arrow keys move along the tabs.
    await page.getByRole('tab', { name: 'Readings' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Pattern' })).toBeFocused();
    await expect(page.getByRole('tabpanel')).toContainText('Daily pattern');
    await expect(page.getByRole('img', { name: /Glucose history/ })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Average' }).click();
    await expect(
      page.getByRole('heading', { name: /^Average by time of day · [\d.,]+ mmol\/L$/ }),
    ).toBeVisible();
    await page.getByRole('tab', { name: 'Statistics' }).click();
    await expect(page.getByRole('heading', { name: 'Time in range', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Statistics' })).toBeVisible();
    // On a phone the day and the period share one toolbar: the period is a drop-down next to
    // the date, and the dates it covers are a caption below.
    const period = page.getByRole('combobox', { name: 'Period' });
    await expect(period).toHaveValue('1');
    const select = (await period.boundingBox())!;
    const date = (await page.getByRole('textbox', { name: 'Day' }).boundingBox())!;
    expect(Math.abs(select.y + select.height / 2 - (date.y + date.height / 2))).toBeLessThan(4);
    await expect(page.getByRole('group', { name: 'Period selection' })).toContainText(
      /\d{1,2}:\d{2}/,
    );
    // A long period has no chart of every reading, so no tab for it; the view stays.
    await period.selectOption({ label: '7 days' });
    await expect(tabs.getByRole('tab')).toHaveCount(4);
    await expect(page.getByRole('tab', { name: 'Statistics' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('mobile layout uses a bottom view switcher', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await login(page);
    await expect(page.getByRole('navigation', { name: 'Main (bottom)' })).toBeVisible();
    // During a page change the bar is its own layer above the sliding page, and not animated.
    const pseudo = await page.evaluate(async () => {
      document
        .querySelector('app-shell')!
        .shadowRoot!.querySelector<HTMLElement>('.bottom-bar a[href="/history"]')!
        .click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return document
        .getAnimations()
        .map((a) => (a.effect as KeyframeEffect | null)?.pseudoElement)
        .filter((p): p is string => !!p);
    });
    expect(pseudo).toContain('::view-transition-new(page)');
    expect(pseudo.filter((p) => p.includes('bottom-bar'))).toEqual([]);
    expect(
      await page.evaluate(
        () =>
          getComputedStyle(
            document.querySelector('app-shell')!.shadowRoot!.querySelector('.bottom-bar')!,
          ).viewTransitionName,
      ),
    ).toBe('bottom-bar');
    await expect(page.getByRole('heading', { name: 'History', level: 1 })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main', exact: true })).toBeHidden();

    // The header stays visible during the slide too, also when the page is scrolled so that its
    // content runs behind the header: the header looks the same halfway through the transition.
    // The statistics are the longest view of the history page.
    await page.getByRole('tab', { name: 'Statistics' }).click();
    await page.evaluate(() => window.scrollTo(0, 400));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    const box = (await page.locator('app-shell header').boundingBox())!;
    const clip = { x: 0, y: 0, width: box.width, height: box.height };
    const before = await page.screenshot({ clip, animations: 'allow' });
    await page.evaluate(async () => {
      document
        .querySelector('app-shell')!
        .shadowRoot!.querySelector<HTMLElement>('.bottom-bar a[href="/"]')!
        .click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (const a of document.getAnimations()) {
        a.pause();
        a.currentTime = 100;
      }
    });
    const during = await page.screenshot({ clip, animations: 'allow' });
    expect(during.equals(before)).toBe(true);
    await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
    await expect(page.getByRole('heading', { name: 'Current glucose' })).toBeVisible();
    await ctx.close();
  });

  test('switching pages runs a view transition of the page content only, unless motion is reduced', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await login(page);
    const animatedDuringNav = () =>
      page.evaluate(async () => {
        document
          .querySelector('app-shell')!
          .shadowRoot!.querySelector<HTMLElement>('nav a[href="/history"]')!
          .click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return document
          .getAnimations()
          .map((a) => (a.effect as KeyframeEffect | null)?.pseudoElement)
          .filter((p): p is string => !!p);
      });

    const pseudo = await animatedDuringNav();
    expect(pseudo).toContain('::view-transition-new(page)');
    expect(pseudo).toContain('::view-transition-old(page)');
    // On a page change the history cards move with the page, not on their own.
    expect(pseudo.filter((p) => p.includes('history-'))).toEqual([]);
    // The rest of the window is not cross-faded (the root group itself always exists).
    expect(pseudo).not.toContain('::view-transition-old(root)');
    expect(pseudo).not.toContain('::view-transition-new(root)');
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-nav-direction', /.*/);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Current glucose' })).toBeVisible();
    expect(await animatedDuringNav()).toEqual([]);
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a passkey can be added, used to sign in, and removed', async ({ page }) => {
    const errors = watchErrors(page);
    // Chromium's virtual authenticator: a platform authenticator that always verifies the user.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });

    await login(page);
    await openSettings(page, 'Security');
    await page.getByLabel('Passkey name').fill('E2E key');
    await page.getByRole('button', { name: 'Add passkey' }).click();
    await expect(page.getByText('Passkey “E2E key” added.')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Passkeys' })).toContainText('never used');

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    // Signed in again, on the page we were on.
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Passkeys' })).toContainText('last used');
    await page.getByRole('button', { name: 'Remove E2E key' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('No passkeys yet.')).toBeVisible();

    // The passkey is still on the authenticator, but the server no longer accepts it.
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await expect(page.getByRole('alert')).toContainText('not registered or could not be verified');
    expect(errors).toEqual([]);
  });

  test('signing out ends access', async ({ page }) => {
    await login(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    const res = await page.request.get('/api/v1/dashboard');
    expect(res.status()).toBe(401);
    // Nothing is left behind for offline viewing.
    expect(await page.evaluate(() => localStorage.getItem('nsc.offline-copy.v1'))).toBeNull();
  });
});
