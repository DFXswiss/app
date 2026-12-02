import { expect, test, type Page } from '@playwright/test';

type Scenario = 'filled' | 'empty' | 'suppressed' | 'error';
type Currency = 'CHF' | 'EUR' | 'USD';
type Language = 'de' | 'en' | 'fr' | 'it';
type Metric = 'volume' | 'transactions';
type Period = 30 | 90 | 365;
type Granularity = 'day' | 'week' | 'month';

interface HandbookCase {
  name: string;
  scenario?: Scenario;
  language?: Language;
  theme?: 'light' | 'dark';
  currency?: Currency;
  period?: Period;
  granularity?: Granularity;
  metric?: Metric;
  table?: boolean;
  presentation?: 'loading' | 'no-data' | 'rate-pending' | 'rate-error';
}

interface ViewportCase {
  label: 'desktop' | 'mobile';
  width: 1440 | 390;
  height: 1000 | 844;
}

const VIEWPORTS: ViewportCase[] = [
  { label: 'desktop', width: 1440, height: 1000 },
  { label: 'mobile', width: 390, height: 844 },
];

const PERIOD_CASES: Array<Pick<HandbookCase, 'name' | 'period' | 'granularity'>> = [
  { name: 'period-30-week', period: 30, granularity: 'week' },
  { name: 'period-30-month', period: 30, granularity: 'month' },
  { name: 'period-90-day', period: 90, granularity: 'day' },
  { name: 'period-90-week', period: 90, granularity: 'week' },
  { name: 'period-90-month', period: 90, granularity: 'month' },
  { name: 'period-365-day', period: 365, granularity: 'day' },
  { name: 'period-365-week', period: 365, granularity: 'week' },
  { name: 'period-365-month', period: 365, granularity: 'month' },
];

const PERIOD_START_LABELS: Record<Period, string> = {
  30: '03. Nov. 2026',
  90: '04. Sept. 2026',
  365: '03. Dez. 2025',
};

const INDEPENDENT_CASES: HandbookCase[] = [
  { name: 'default-filled-volume' },
  { name: 'theme-dark', theme: 'dark' },
  { name: 'language-en', language: 'en' },
  { name: 'language-fr', language: 'fr' },
  { name: 'language-it', language: 'it' },
  { name: 'currency-eur', currency: 'EUR' },
  { name: 'currency-usd', currency: 'USD' },
  ...PERIOD_CASES,
  { name: 'metric-transactions', metric: 'transactions' },
  { name: 'table-volume', table: true },
  { name: 'table-transactions', metric: 'transactions', table: true },
];
const STATE_CASES: HandbookCase[] = [
  { name: 'state-empty-chart', scenario: 'empty' },
  { name: 'state-empty-dashboard', scenario: 'empty', presentation: 'no-data' },
  { name: 'state-suppressed', scenario: 'suppressed' },
  { name: 'state-error-with-retry', scenario: 'error' },
  { name: 'state-loading', presentation: 'loading' },
  { name: 'rate-pending', presentation: 'rate-pending' },
  { name: 'rate-error-with-retry', presentation: 'rate-error' },
];
const CASES = [
  ...INDEPENDENT_CASES,
  ...STATE_CASES.flatMap((state) => [
    state,
    { ...state, name: `${state.name}-dark`, theme: 'dark' as const },
  ]),
];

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

async function waitForFilledDashboard(page: Page): Promise<void> {
  await page.getByTestId('referral-block').waitFor({ state: 'visible' });
  await page.getByTestId('partner-metric-chart').locator('.apexcharts-svg').waitFor({ state: 'visible' });
}

async function waitForScenario(page: Page, visualCase: HandbookCase): Promise<void> {
  if (visualCase.scenario === 'error') {
    await expect(page.getByTestId('dashboard-error').getByRole('button')).toBeVisible();
    return;
  }
  if (visualCase.presentation === 'loading') {
    await expect(page.getByTestId('dashboard-loading')).toBeVisible();
  } else if (visualCase.presentation === 'no-data') {
    await expect(page.getByTestId('dashboard-empty')).toBeVisible();
  } else if (visualCase.scenario === 'empty') {
    await expect(page.locator('.partner-chart__empty')).toBeVisible();
  } else {
    await waitForFilledDashboard(page);
  }

  const rate = page.getByTestId('currency-status');
  if (visualCase.presentation === 'rate-error') {
    await expect(rate).toHaveAttribute('data-state', 'error');
    await expect(rate.getByRole('button')).toBeVisible();
  } else {
    await expect(rate).toHaveAttribute('data-state', visualCase.presentation === 'rate-pending' ? 'pending' : 'ready');
  }
}

async function choosePeriodAndGranularity(page: Page, visualCase: HandbookCase): Promise<void> {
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
  if (granularity !== 'day') {
    await page.waitForFunction((selectedGranularity) => {
      const labels = [...document.querySelectorAll<SVGTextElement>('.apexcharts-xaxis-texts-g text')].map(
        (label) => label.textContent ?? '',
      );
      return selectedGranularity === 'week'
        ? labels.some((label) => label.includes('–'))
        : labels.some((label) => /\b20\d{2}\b/.test(label));
    }, granularity);
  }
}

async function expectReadableAxisLabels(page: Page): Promise<void> {
  const svg = page.getByTestId('partner-metric-chart').locator('.apexcharts-svg');
  const labels = svg.locator('.apexcharts-xaxis-texts-g > text').filter({ hasText: /\S/u });
  await expect(labels.first()).toBeVisible();
  await expect(labels.last()).toBeVisible();

  const svgBox = await svg.boundingBox();
  if (!svgBox) throw new Error('Unable to measure the chart SVG');
  let right = svgBox.x;

  for (const label of await labels.all()) {
    const bounds = await label.boundingBox();
    if (!bounds) continue;
    expect(bounds.x, (await label.textContent()) ?? undefined).toBeGreaterThanOrEqual(right);
    right = bounds.x + bounds.width;
  }
  expect(right).toBeLessThanOrEqual(svgBox.x + svgBox.width);
}

async function expectExactWeeklyDates(page: Page): Promise<void> {
  const chart = page.getByTestId('partner-metric-chart');
  const toggle = chart.getByRole('button', { expanded: false });
  await toggle.click();
  const rows = chart.getByRole('table').getByRole('row');
  await expect(rows.nth(1).getByRole('rowheader')).toHaveText('03. Nov. 2026 – 08. Nov. 2026');
  await expect(rows.nth(3).getByRole('rowheader')).toHaveText('16. Nov. 2026 – 22. Nov. 2026');
  await expect(rows.nth(5).getByRole('rowheader')).toHaveText('30. Nov. 2026 – 02. Dez. 2026');
  await chart.getByRole('button', { expanded: true }).click();
  await expect(chart.getByRole('table')).toHaveCount(0);
}

async function exposeWholeDocument(page: Page): Promise<void> {
  await page.addStyleTag({
    content: `
      html, body {
        height: auto !important;
        min-height: 100% !important;
        overflow: visible !important;
      }
      #partner-dashboard-preview {
        height: auto !important;
        min-height: 100vh !important;
        overflow: visible !important;
      }
      .partner-preview-scroll {
        flex: none !important;
        min-height: 0 !important;
        overflow: visible !important;
      }
    `,
  });
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>('[data-testid="partner-preview-scroll"]')?.scrollTo(0, 0);
  });
}

async function openHandbookCase(
  page: Page,
  viewport: ViewportCase,
  visualCase: HandbookCase,
): Promise<void> {
  await isolateLocalPreview(page);
  // ApexCharts measures its labels on first render. Load fonts before releasing the fixture.
  await page.route(
    (url) => url.hostname === '127.0.0.1' && url.pathname === '/fixture-responses.json',
    async (route) => {
      await loadFonts(page);
      await route.continue();
    },
  );

  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.clock.setFixedTime(new Date('2026-12-02T11:00:00.000Z'));
  const params = new URLSearchParams({
    scenario: visualCase.scenario ?? 'filled',
    language: visualCase.language ?? 'de',
    ...(visualCase.presentation && { presentation: visualCase.presentation }),
  });
  await page.goto(`/?${params}`);

  const dashboard = page.getByTestId('partner-dashboard-root');
  await dashboard.waitFor({ state: 'visible' });
  await expect(page.locator('html')).toHaveAttribute('lang', visualCase.language ?? 'de');
  await expect(dashboard.getByText('Lokale Demo', { exact: true })).toHaveCount(0);
  await waitForScenario(page, visualCase);

  if (visualCase.theme === 'dark') {
    await page.getByTestId('theme-dark').click();
    await expect(dashboard).toHaveAttribute('data-theme', 'dark');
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

  await loadFonts(page);
  if (await chart.locator('.apexcharts-svg').isVisible()) await expectReadableAxisLabels(page);
  if (visualCase.name === 'period-30-week') await expectExactWeeklyDates(page);

  await page.mouse.move(0, 0);
}

async function verifyFullPage(page: Page, visualCase: HandbookCase): Promise<void> {
  await exposeWholeDocument(page);

  if (visualCase.scenario !== 'error' && visualCase.presentation !== 'loading' && visualCase.presentation !== 'no-data') {
    await expect(page.getByTestId('referral-block')).toBeVisible();
    await expect(page.locator('.partner-breakdown-grid')).toBeVisible();
  }
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
}

for (const viewport of VIEWPORTS) {
  test(`${viewport.label}-comparison-frontend`, async ({ page }) => {
    const caseName = `${viewport.label}-comparison-frontend`;
    await openHandbookCase(page, viewport, { name: caseName });
    await expect(page).toHaveScreenshot(`${caseName}.png`, {
      animations: 'disabled',
      caret: 'hide',
      maxDiffPixels: 0,
      threshold: 0,
    });
  });

  for (const visualCase of CASES) {
    const caseName = `${viewport.label}-${visualCase.name}`;
    test(caseName, async ({ page }) => {
      await openHandbookCase(page, viewport, visualCase);
      await verifyFullPage(page, visualCase);
      await expect(page).toHaveScreenshot(`${caseName}.png`, {
        animations: 'disabled',
        caret: 'hide',
        fullPage: true,
        maxDiffPixels: 0,
        threshold: 0,
      });
    });
  }
}
