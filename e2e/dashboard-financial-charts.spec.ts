import { expect, Page, Route, test } from './visual/fixtures';
import { withStaffCapabilities } from './helpers/staff-capabilities';

/**
 * Handbook baselines of the chart screens of the financial dashboard (/dashboard/financial/history, /overview and
 * /history/expenses), whose charts are drawn when they come near the visible area (LazyChart).
 *
 * Auth is a synthetic Admin JWT and every read is answered with synthetic figures, the same way as the Log Validity
 * spec. The history page is photographed twice: as it opens, with the charts below the visible area still holding
 * their place, and after scrolling to its end, with every chart drawn. A green run proves only that these screens
 * render in these states; the real test of the history page is in e2e-stack/specs/dashboard-financial.spec.ts.
 *
 * The overview shows how long ago its figures were taken ("460h 28m ago"), so the page's clock is fixed at NOW.
 */

// The time of the page: 460 hours and 28 minutes after the last of DAYS, the age the overview's baseline shows.
const NOW = new Date('2026-12-27T04:28:00.000Z');

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    role: 'Admin',
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(NOW.getTime() / 1000) + 3600,
  })}.synthetic`;
}

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

const DAYS = Array.from({ length: 8 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`);

const logEntries = DAYS.map((timestamp, i) => ({
  timestamp,
  totalBalanceChf: 1_200_000 + i * 15_000,
  btcPriceChf: 80_000 + i * 900,
  plusBalanceChf: 1_500_000 + i * 12_000,
  minusBalanceChf: 300_000 - i * 3_000,
  balancesByType: {
    BTC: { plusBalanceChf: 600_000 + i * 8_000, minusBalanceChf: 100_000 },
    CHF: { plusBalanceChf: 500_000 + i * 2_000, minusBalanceChf: 120_000 - i * 3_000 },
    EUR: { plusBalanceChf: 400_000 + i * 2_000, minusBalanceChf: 80_000 },
  },
}));

const changesEntries = DAYS.map((timestamp, i) => ({
  timestamp,
  total: 20_000 + i * 2_500,
  plus: { total: 30_000 + i * 3_000, buyCrypto: 12_000 + i * 1_200, buyFiat: 9_000 + i * 900, paymentLink: 4_000 + i * 400, trading: 5_000 + i * 500 },
  minus: {
    total: 10_000 + i * 500,
    bank: 500 + i * 20,
    kraken: { total: 800 + i * 40, withdraw: 300 + i * 10, trading: 500 + i * 30 },
    ref: { total: 3_000 + i * 150, amount: 2_500 + i * 120, fee: 500 + i * 30 },
    binance: { total: 2_000 + i * 100, withdraw: 800 + i * 40, trading: 1_200 + i * 60 },
    blockchain: { total: 4_000 + i * 200, txOut: 2_000 + i * 100, txIn: 1_000 + i * 50, trading: 1_000 + i * 50 },
  },
}));

const balanceGroups = [
  { name: 'Bitcoin', plusBalanceChf: 600_000, minusBalanceChf: 100_000, netBalanceChf: 500_000 },
  { name: 'Ethereum', plusBalanceChf: 400_000, minusBalanceChf: 80_000, netBalanceChf: 320_000 },
];

async function installRoutes(page: Page): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') return route.continue();
    if (['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)) return json(route, []);
    if (path === '/v1/setting/infoBanner') return json(route, null);
    if (path === '/v1/dashboard/financial/log') return json(route, { entries: logEntries });
    if (path === '/v1/dashboard/financial/changes') return json(route, { entries: changesEntries });
    if (path === '/v1/dashboard/financial/latest')
      return json(route, { timestamp: DAYS[DAYS.length - 1], byType: balanceGroups, byBlockchain: balanceGroups });
    if (path === '/v1/dashboard/financial/ref-recipients')
      return json(route, [{ userDataId: 1001, count: 12, totalChf: 2_400 }]);
    await route.continue();
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v2/user') {
      return json(
        route,
        withStaffCapabilities(
          {
            id: 1,
            accountId: 1, // the account of the JWT: the app drops a user answer of any other account
            activeAddress: { address: '0x0000000000000000000000000000000000000001', wallet: 'DFX' },
            addresses: [],
            kyc: { level: 50, status: 'Completed' },
            language: { id: 1, name: 'English', symbol: 'EN' },
          },
          'Admin',
        ),
      );
    }
    await route.continue();
  });
}

async function open(page: Page, path: string, heading: string): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await installRoutes(page);
  await page.goto(`${path}?session=${encodeURIComponent(jwt())}&lang=en`);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: heading })).toBeVisible();
}

const shot = { fullPage: true, animations: 'disabled' as const };

test.describe('Financial dashboard charts - Visual Regression Tests', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'en-US' });

  test('history: charts drawn as they come into view', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, '/dashboard/financial/history', 'Income / Plus (cumulative)');
    const placeholders = page.getByTestId('lazy-chart-placeholder');
    await expect(placeholders.first()).toBeAttached();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('dashboard-financial-charts-01-history-open.png', shot);

    const last = page.getByRole('heading', { name: 'Net Balance by Type' });
    for (let i = 0; i < 10 && (await placeholders.count()) > 0; i++) {
      await placeholders.first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);
    }
    await last.scrollIntoViewIfNeeded();
    await expect(placeholders).toHaveCount(0);
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('dashboard-financial-charts-02-history-drawn.png', shot);
  });

  test('overview and expenses', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1400 });
    await open(page, '/dashboard/financial/overview', 'Total Balance vs BTC Price');
    await expect(page.getByText('460h 28m ago', { exact: true })).toBeVisible();
    await expect(page.getByTestId('lazy-chart-placeholder')).toHaveCount(0);
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('dashboard-financial-charts-03-overview.png', shot);

    await open(page, '/dashboard/financial/history/expenses', 'Referral Expenses (cumulative)');
    await expect(page.getByTestId('lazy-chart-placeholder')).toHaveCount(0);
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('dashboard-financial-charts-04-expenses.png', shot);
  });
});
