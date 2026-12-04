import { expect, test, type Page } from '@playwright/test';

type Scenario = 'filled' | 'empty' | 'empty-chart' | 'error';
type Currency = 'CHF' | 'EUR' | 'USD';
type Language = 'de' | 'en' | 'fr' | 'it';
type Metric = 'volume' | 'transactions';
type Period = 30 | 90 | 365;
type Granularity = 'day' | 'week' | 'month';
type SignInState =
  | 'signed-out'
  | 'signing-in'
  | 'no-wallet'
  | 'not-registered'
  | 'signature-rejected'
  | 'sign-in-failed'
  | 'session-expired';

interface DashboardCase {
  name: string;
  scenario?: Scenario;
  language?: Language;
  currency?: Currency;
  period?: Period;
  granularity?: Granularity;
  metric?: Metric;
  table?: boolean;
  presentation?: 'loading' | 'no-data';
}

interface ViewportCase {
  label: 'desktop' | 'mobile';
  width: 1440 | 390;
  height: 1000 | 844;
}

interface PreviewViewport {
  width: number;
  height: number;
}

const VIEWPORTS: ViewportCase[] = [
  { label: 'desktop', width: 1440, height: 1000 },
  { label: 'mobile', width: 390, height: 844 },
];

const MINIMUM_WIDTH_VIEWPORT = { width: 320, height: 640 } as const;

// The default is the ninth period/granularity combination: 30 days grouped by day.
const DASHBOARD_CASES: DashboardCase[] = [
  { name: 'default-filled-volume' },
  { name: 'language-en', language: 'en' },
  { name: 'language-fr', language: 'fr' },
  { name: 'language-it', language: 'it' },
  { name: 'currency-eur', currency: 'EUR' },
  { name: 'currency-usd', currency: 'USD' },
  { name: 'period-30-week', period: 30, granularity: 'week' },
  { name: 'period-30-month', period: 30, granularity: 'month' },
  { name: 'period-90-day', period: 90, granularity: 'day' },
  { name: 'period-90-week', period: 90, granularity: 'week' },
  { name: 'period-90-month', period: 90, granularity: 'month' },
  { name: 'period-365-day', period: 365, granularity: 'day' },
  { name: 'period-365-week', period: 365, granularity: 'week' },
  { name: 'period-365-month', period: 365, granularity: 'month' },
  { name: 'metric-transactions', metric: 'transactions' },
  { name: 'table-volume', table: true },
  { name: 'table-transactions', metric: 'transactions', table: true },
  { name: 'state-loading', presentation: 'loading' },
  { name: 'state-empty-dashboard', scenario: 'empty', presentation: 'no-data' },
  { name: 'state-empty-chart', scenario: 'empty-chart' },
  { name: 'state-error-with-retry', scenario: 'error' },
];

const SIGN_IN_CASES: Array<{ name: string; state: SignInState }> = [
  { name: 'sign-in-signed-out', state: 'signed-out' },
  { name: 'sign-in-signing-in', state: 'signing-in' },
  { name: 'sign-in-no-wallet', state: 'no-wallet' },
  { name: 'sign-in-not-registered', state: 'not-registered' },
  { name: 'sign-in-signature-rejected', state: 'signature-rejected' },
  { name: 'sign-in-failed', state: 'sign-in-failed' },
  { name: 'sign-in-session-expired', state: 'session-expired' },
];

const PERIOD_START_LABELS: Record<Period, string> = {
  30: '03. Nov. 2026',
  90: '04. Sept. 2026',
  365: '03. Dez. 2025',
};

async function isolateLocalPreview(page: Page): Promise<void> {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]') {
      await route.continue();
    } else {
      await route.abort('blockedbyclient');
    }
  });
}

async function loadFonts(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.fonts].map((face) => face.load()));
    await document.fonts.ready;
  });
}

async function waitForVisualAssets(page: Page): Promise<void> {
  await loadFonts(page);
  await page.evaluate(async () => {
    await Promise.all(
      [...document.images].map(
        (image) =>
          new Promise<void>((resolve) => {
            if (image.complete) resolve();
            else {
              image.addEventListener('load', () => resolve(), { once: true });
              image.addEventListener('error', () => resolve(), { once: true });
            }
          }),
      ),
    );
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });

  const chart = page.locator('.apexcharts-svg');
  if ((await chart.count()) === 0) return;
  await chart.locator('.apexcharts-series').first().waitFor({ state: 'attached' });
  await page.evaluate(async () => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    let previousLayout = '';
    let stableFrames = 0;

    for (let index = 0; index < 120; index += 1) {
      await frame();
      const currentChart = document.querySelector<SVGElement>('.apexcharts-svg');
      const chartContainer = document.querySelector<HTMLElement>('[data-testid="partner-metric-chart"]');
      if (!currentChart || !chartContainer) {
        previousLayout = '';
        stableFrames = 0;
        continue;
      }

      const chartRect = currentChart.getBoundingClientRect();
      const containerRect = chartContainer.getBoundingClientRect();
      const currentLayout = [
        chartRect.x,
        chartRect.y,
        chartRect.width,
        chartRect.height,
        containerRect.x,
        containerRect.y,
        containerRect.width,
        containerRect.height,
        currentChart.outerHTML,
      ].join('|');
      stableFrames = currentLayout === previousLayout ? stableFrames + 1 : 0;
      previousLayout = currentLayout;
      // ApexCharts observes its container asynchronously; 15 unchanged frames cover its delayed resize after a
      // language, metric, period, granularity or full-page-layout change instead of accepting an early quiet frame.
      if (stableFrames >= 15) return;
    }

    throw new Error('Partner chart layout did not remain stable across animation frames');
  });
}

async function waitForFilledDashboard(page: Page): Promise<void> {
  await page.getByTestId('kpi-grid').waitFor({ state: 'visible' });
  await page.getByTestId('partner-metric-chart').locator('.apexcharts-svg').waitFor({ state: 'visible' });
  await page.locator('.partner-breakdown-grid').waitFor({ state: 'visible' });
}

async function choosePeriodAndGranularity(page: Page, visualCase: DashboardCase): Promise<void> {
  const period = visualCase.period ?? 30;
  const granularity = visualCase.granularity ?? 'day';

  if (period !== 30) {
    await page.getByTestId(`period-${period}`).click();
    await waitForFilledDashboard(page);
  }
  if (granularity !== 'day') {
    await page.getByTestId(`granularity-${granularity}`).click();
    await waitForFilledDashboard(page);
  }

  await expect(page.getByTestId(`period-${period}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId(`granularity-${granularity}`)).toHaveAttribute('aria-pressed', 'true');
  if (visualCase.period !== undefined) {
    await expect(page.locator('.partner-chart__heading p')).toContainText(PERIOD_START_LABELS[period]);
  }
}

async function openDashboardCase(page: Page, viewport: PreviewViewport, visualCase: DashboardCase): Promise<void> {
  await isolateLocalPreview(page);
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.clock.setFixedTime(new Date('2026-12-02T11:00:00.000Z'));
  const params = new URLSearchParams({
    view: 'dashboard',
    scenario: visualCase.scenario ?? 'filled',
    language: visualCase.language ?? 'de',
    ...(visualCase.presentation && { presentation: visualCase.presentation }),
  });
  await page.goto(`/?${params}`);

  const dashboard = page.getByTestId('partner-dashboard-root');
  await dashboard.waitFor({ state: 'visible' });
  await expect(page.locator('html')).toHaveAttribute('lang', visualCase.language ?? 'de');

  if (visualCase.scenario === 'error') {
    await expect(page.getByTestId('dashboard-error').getByRole('button')).toBeVisible();
  } else if (visualCase.presentation === 'loading') {
    await expect(page.getByTestId('dashboard-loading')).toBeVisible();
  } else if (visualCase.presentation === 'no-data') {
    await expect(page.getByTestId('dashboard-empty')).toBeVisible();
  } else if (visualCase.scenario === 'empty-chart') {
    await page.getByTestId('kpi-grid').waitFor({ state: 'visible' });
    await expect(page.locator('.partner-chart__empty')).toBeVisible();
    await page.locator('.partner-breakdown-grid').waitFor({ state: 'visible' });
  } else {
    await waitForFilledDashboard(page);
  }

  if (visualCase.currency && visualCase.currency !== 'CHF') {
    const option = page.getByTestId(`currency-${visualCase.currency.toLowerCase()}`);
    await option.click();
    await expect(option).toHaveAttribute('aria-pressed', 'true');
  }
  if (visualCase.period || visualCase.granularity) await choosePeriodAndGranularity(page, visualCase);

  const chart = page.getByTestId('partner-metric-chart');
  if (visualCase.metric === 'transactions') {
    const transactions = chart.getByRole('tab').nth(1);
    await transactions.click();
    await expect(transactions).toHaveAttribute('aria-selected', 'true');
  }
  if (visualCase.table) {
    await chart.getByRole('button', { expanded: false }).click();
    await expect(chart.getByRole('table')).toBeVisible();
  }

  await page.mouse.move(0, 0);
  await waitForVisualAssets(page);
}

async function openSignInCase(page: Page, viewport: PreviewViewport, state: SignInState): Promise<void> {
  await isolateLocalPreview(page);
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto(`/?view=sign-in&state=${state}&language=de`);

  const button = page.getByRole('button', { name: 'Mit Wallet anmelden' });
  await expect(button).toBeEnabled();
  if (state !== 'signed-out') await button.click();

  if (state === 'signing-in') {
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('aria-busy', 'true');
  } else if (state === 'signed-out') {
    await expect(page.getByRole('alert')).toHaveCount(0);
  } else {
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(button).toBeEnabled();
  }
  await waitForVisualAssets(page);
}

async function exposeWholeDocument(page: Page): Promise<void> {
  await page.addStyleTag({
    content: `
      html, body, #partner-dashboard-preview, #app-root {
        height: auto !important;
        min-height: 100% !important;
        overflow: visible !important;
      }
      #app-root > .overflow-auto {
        flex: none !important;
        min-height: 0 !important;
        overflow: visible !important;
      }
    `,
  });
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>('#app-root > .overflow-auto')?.scrollTo(0, 0);
  });
}

async function prepareScreenshot(page: Page): Promise<void> {
  await exposeWholeDocument(page);
  await waitForVisualAssets(page);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function captureFullPage(page: Page, name: string): Promise<void> {
  await prepareScreenshot(page);
  await expect(page).toHaveScreenshot(`${name}.png`, {
    animations: 'disabled',
    caret: 'hide',
    fullPage: true,
    maxDiffPixels: 0,
    threshold: 0,
  });
}

async function captureViewport(page: Page, name: string): Promise<void> {
  await prepareScreenshot(page);
  await expect(page).toHaveScreenshot(`${name}.png`, {
    animations: 'disabled',
    caret: 'hide',
    maxDiffPixels: 0,
    threshold: 0,
  });
}

async function expectNoDocumentOverflow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

for (const viewport of VIEWPORTS) {
  test(`${viewport.label}-comparison-frontend`, async ({ page }) => {
    const name = `${viewport.label}-comparison-frontend`;
    await openDashboardCase(page, viewport, { name });
    await captureViewport(page, name);
  });

  for (const visualCase of DASHBOARD_CASES) {
    test(`${viewport.label}-${visualCase.name}`, async ({ page }) => {
      await openDashboardCase(page, viewport, visualCase);
      await captureFullPage(page, `${viewport.label}-${visualCase.name}`);
    });
  }

  for (const signInCase of SIGN_IN_CASES) {
    test(`${viewport.label}-${signInCase.name}`, async ({ page }) => {
      await openSignInCase(page, viewport, signInCase.state);
      await captureFullPage(page, `${viewport.label}-${signInCase.name}`);
    });
  }
}

for (const signInCase of SIGN_IN_CASES) {
  test(`minimum-width-${signInCase.name}-does-not-overflow`, async ({ page }) => {
    await openSignInCase(page, MINIMUM_WIDTH_VIEWPORT, signInCase.state);
    await expectNoDocumentOverflow(page);
  });
}

for (const dashboardCase of [
  { name: 'default-filled-volume' },
  { name: 'table-transactions', metric: 'transactions', table: true },
] satisfies DashboardCase[]) {
  test(`minimum-width-${dashboardCase.name}-does-not-overflow`, async ({ page }) => {
    await openDashboardCase(page, MINIMUM_WIDTH_VIEWPORT, dashboardCase);
    await expectNoDocumentOverflow(page);
  });
}
