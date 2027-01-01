/**
 * Financial dashboard screens (useAdminGuard: Admin only).
 *
 * Cron-fed financial_log data is empty because those processes are listed in DISABLED_PROCESSES — empty charts/summary
 * cards are the expected normal state, not a bug. history / history/expenses lack .catch on
 * Promise.all; overview / live / liquidity catch load errors and degrade cleanly.
 */

import type { Locator, Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  apiGet,
  expect,
  gotoWithSession,
  loginAs,
  normPath,
  openScreen,
  queryOne,
  queryRows,
  required,
  settleFinancialHubDestination,
  test,
  waitForFinancialDestinationRequests,
} from './fixtures';
import { testSwitch } from './fixtures/feature-switches';
import { followSwitch } from './fixtures/follow-switch';
import { expectStaffPagesClosed } from './fixtures/staff-pages';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Routes owned by this lane's dashboard half (10 paths). */
const DASHBOARD_ROUTES = [
  '/dashboard',
  '/dashboard/financial',
  '/dashboard/financial/overview',
  '/dashboard/financial/live',
  '/dashboard/financial/history',
  '/dashboard/financial/history/expenses',
  '/dashboard/financial/liquidity',
  '/dashboard/financial/log-validity',
  '/dashboard/financial/kundengelder',
  '/dashboard/financial/kundengelder/lines',
] as const;

const FINANCIAL_HUB_TILES: { title: string; path: string }[] = [
  { title: 'Overview', path: '/dashboard/financial/overview' },
  { title: 'Live', path: '/dashboard/financial/live' },
  { title: 'History', path: '/dashboard/financial/history' },
  { title: 'Liquidity', path: '/dashboard/financial/liquidity' },
  { title: 'Expenses', path: '/dashboard/financial/history/expenses' },
  { title: 'Log Validity', path: '/dashboard/financial/log-validity' },
  { title: 'Kundengelder', path: '/dashboard/financial/kundengelder' },
];

function attachErrorListeners(page: Page): { pageErrors: string[]; consoleErrors: string[] } {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  return { pageErrors, consoleErrors };
}

// Browser network-panel lines for deliberate 4xx lookups (implausible ids) are expected noise,
// not app bugs — the app catches them via .catch() → ErrorHint. pageerror stays strict.
function assertNoErrors(pageErrors: string[], consoleErrors: string[]): void {
  const unexpected = consoleErrors.filter(
    (msg) => !/^Failed to load resource: the server responded with a status of 4\d\d/.test(msg),
  );
  expect(pageErrors, `uncaught pageerror: ${pageErrors.join('; ')}`).toEqual([]);
  expect(unexpected, `unexpected console error: ${unexpected.join('; ')}`).toEqual([]);
}

/**
 * Staff roles (Admin, RealUnit, …) need KYC clearance before RoleGuard allows guarded APIs.
 * Sets verifiedName and waits until the background job syncs userDataId into staffKycClearance.
 */
async function ensureStaffKycClearance(userDataId: number, roleLabel: string): Promise<void> {
  await queryOne('UPDATE user_data SET "verifiedName" = $1 WHERE id = $2', [`E2E ${roleLabel} Clearance`, userDataId]);

  const timeoutMs = 75_000;
  const intervalMs = 3_000;
  const started = Date.now();

  while (Date.now() - started < timeoutMs) {
    const row = await queryOne<{ value: string | unknown }>('SELECT value FROM setting WHERE key = $1', [
      'staffKycClearance',
    ]);
    if (row?.value != null) {
      const raw = typeof row.value === 'string' ? row.value : JSON.stringify(row.value);
      let ids: unknown;
      try {
        ids = JSON.parse(raw);
      } catch {
        ids = row.value;
      }
      if (Array.isArray(ids) && ids.some((id) => Number(id) === userDataId)) {
        return;
      }
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(
    `ensureStaffKycClearance: userDataId ${userDataId} not in staffKycClearance setting within ${timeoutMs}ms`,
  );
}

// thead <th> cells map to ARIA role "cell" in this app, not "columnheader".
function tableHeader(page: Page, label: string): Locator {
  return page.locator('thead').getByText(label, { exact: true });
}

test.describe('Financial dashboard', () => {
  test.beforeAll(async () => {
    const { wallet } = await loginAs('Admin');
    const userRow = await queryOne<{ userDataId: number }>('SELECT "userDataId" FROM "user" WHERE address = $1', [
      wallet.address,
    ]);
    if (userRow?.userDataId == null) {
      throw new Error(`beforeAll: no userDataId for Admin wallet ${wallet.address}`);
    }
    await ensureStaffKycClearance(userRow.userDataId, 'Admin');
  });

  // Every page of this file is a staff page: each case is a function of the switch internalPages in the switch set of the
  // run, recorded on it. The API case holds in both positions.
  test.beforeEach(() => void followSwitch('internalPages'));

  // Redirect-only coverage (below) proves the FRONTEND guard (useAdminGuard) reacts to the role
  // claim it decodes from the JWT itself; it says nothing about the server. This call proves the
  // server's own RoleGuard(Admin) also rejects a plain User for the same area, independently of
  // whatever the frontend does.
  test('plain User role is denied the underlying financial dashboard API, not just the frontend route', async () => {
    const { jwt } = await loginAs('User');
    let status: number | undefined;
    await apiGet('dashboard/financial/latest', { jwt, expectOk: false, onStatus: (s) => (status = s) });
    expect(status, 'GET /v1/dashboard/financial/latest must reject a plain User role').toBe(403);
  });

  // While the switch is off, these cases prove the pages closed in place of the ones below, which are then not declared,
  // never skipped.
  if (!testSwitch('internalPages')) {
    for (const path of DASHBOARD_ROUTES) {
      test(`${path} is no page of the app while the switch internalPages is off`, async ({ page }) => {
        await expectStaffPagesClosed(page, 'Admin', [path]);
      });
    }
    return;
  }

  test('plain User role is denied all financial dashboard routes', async ({ page }) => {
    const { jwt } = await loginAs('User');

    for (const target of DASHBOARD_ROUTES) {
      await gotoWithSession(page, target, jwt);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `User must be redirected away from ${target}`,
          timeout: 15000,
        })
        .not.toBe(normPath(target));
    }
  });

  test('/dashboard renders Financial tile and navigates to /dashboard/financial', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard', jwt);

    await expect(page.getByText('Financial', { exact: true })).toBeVisible();
    await expect(page.getByText('Balance overview, history, liquidity & expenses')).toBeVisible();

    await page.getByText('Financial', { exact: true }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/dashboard/financial');

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/dashboard/financial hub tiles navigate to each claimed path', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard/financial', jwt);

    for (const tile of FINANCIAL_HUB_TILES) {
      await expect(page.getByText(tile.title, { exact: true })).toBeVisible();
    }

    // URL-only waits let the next openScreen abort in-flight destination GETs
    // (financial/latest|log|changes, plus shell language/user/asset/bankAccount) with
    // net::ERR_ABORTED and fail the strict console check. Settle each destination's real
    // requests + post-load UI before leaving it.
    for (const tile of FINANCIAL_HUB_TILES) {
      await openScreen(page, '/dashboard/financial', jwt);
      const destinationRequests = waitForFinancialDestinationRequests(page, tile.path);
      await page.getByText(tile.title, { exact: true }).click();
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `tile "${tile.title}" should navigate to ${tile.path}`,
          timeout: 15000,
        })
        .toBe(tile.path);
      await settleFinancialHubDestination(page, tile.path, destinationRequests);
    }

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/dashboard/financial/overview empty state: summary cards and charts, no crash', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard/financial/overview', jwt);

    await expect(page.getByText('Total Balance', { exact: true })).toBeVisible();
    await expect(page.getByText('Plus Balance', { exact: true })).toBeVisible();
    await expect(page.getByText('Minus Balance', { exact: true })).toBeVisible();
    await expect(page.getByText('Timestamp', { exact: true })).toBeVisible();
    // Empty log → chart shell still mounts with this heading.
    await expect(page.getByRole('heading', { name: 'Total Balance vs BTC Price' })).toBeVisible();
    // BalanceBarChart returns null when data is empty (byBlockchain empty in this stack), so its title is absent.

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/dashboard/financial/live empty state: summary cards and balance chart, no crash', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard/financial/live', jwt);

    await expect(page.getByText('Total Balance', { exact: true })).toBeVisible();
    await expect(page.getByText('Plus Balance', { exact: true })).toBeVisible();
    await expect(page.getByText('Minus Balance', { exact: true })).toBeVisible();
    await expect(page.getByText('Timestamp', { exact: true })).toBeVisible();
    // BalanceBarChart returns null when data is empty (byType empty in this stack), so its title is absent.

    assertNoErrors(pageErrors, consoleErrors);
  });

  // Promise.all([getFinancialLog, getFinancialChanges]).then(...).finally(...) has no .catch
  // (dashboard-financial-history.screen.tsx). Empty success responses are expected with crons
  // disabled; assert no console/page error if the API returns empty entries cleanly.
  test('/dashboard/financial/history empty state: timeframe + chart titles, no crash', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard/financial/history', jwt);

    // Timeframe enum values: DAY='24h', THREE_DAYS='3D', WEEK='1W', MONTH='1M'
    await expect(page.getByRole('button', { name: '24h', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '3D', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '1W', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '1M', exact: true })).toBeVisible();

    await expect(page.getByRole('heading', { name: 'Income / Plus (cumulative)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Expenses / Minus (cumulative)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Net Total (cumulative)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Total Balance vs BTC Price' })).toBeVisible();

    // A chart is drawn once it comes near the visible area: the last one holds its place until it is scrolled to.
    const lastChart = page.getByRole('heading', { name: 'Net Balance by Type' }).locator('xpath=..');
    await expect(lastChart.getByTestId('lazy-chart-placeholder')).toHaveCount(1);
    await lastChart.scrollIntoViewIfNeeded();
    await expect(lastChart.getByTestId('lazy-chart-placeholder')).toHaveCount(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The 200 px of LazyChart count from the layout's own scrolling element (src/components/layout.tsx), not from the
  // window: a chart further below stays a placeholder, one closer is drawn before it scrolls into view.
  test('/dashboard/financial/history draws a chart 200 px before it scrolls into the layout', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    await page.setViewportSize({ width: 1280, height: 600 });

    await openScreen(page, '/dashboard/financial/history', jwt);
    const lastChart = page.getByRole('heading', { name: 'Net Balance by Type' }).locator('xpath=..');
    const placeholder = lastChart.getByTestId('lazy-chart-placeholder');
    await expect(placeholder).toHaveCount(1);

    // How far the top of the chart's place is below the visible end of the scrolling element, in pixels.
    const scroller = page.locator('.dfx-wallet-scroll');
    const below = () =>
      lastChart.evaluate((heading) => {
        const box = heading.closest('.dfx-wallet-scroll')?.getBoundingClientRect();
        const place = heading.querySelector(
          '[data-testid="lazy-chart-placeholder"], [data-drawing], .apexcharts-canvas',
        );
        return (place?.getBoundingClientRect().top ?? 0) - (box?.bottom ?? 0);
      });
    const scrollBy = (pixels: number) => scroller.evaluate((element, by) => element.scrollBy(0, by), pixels);

    const start = await below();
    expect(start, 'the chart starts more than 300 px below the visible area').toBeGreaterThan(300);

    await scrollBy(start - 300);
    await page.waitForTimeout(300);
    await expect(placeholder, '300 px below: still a placeholder').toHaveCount(1);

    await scrollBy(200);
    await expect(placeholder, '100 px below: drawn before it scrolls in').toHaveCount(0);
    expect(await below(), 'still below the visible area').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/dashboard/financial/history?dark=1 shows the cards, the text and the charts dark', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard/financial/history?dark=1', jwt);

    const heading = page.getByRole('heading', { name: 'Income / Plus (cumulative)' });
    await expect(heading).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(heading.locator('xpath=../..')).toHaveCSS('background-color', 'rgb(8, 41, 72)');
    await expect(page.locator('.apexcharts-theme-dark').first()).toBeVisible();
    expect(new URL(page.url()).searchParams.has('dark')).toBe(false);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // Deepest nested route in the app. Promise.all without .catch in dashboard-financial-expenses.screen.tsx.
  test('/dashboard/financial/history/expenses empty state: expense charts and recipients table, no crash', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard/financial/history/expenses', jwt);

    await expect(page.getByRole('heading', { name: 'Referral Expenses (cumulative)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Referral Recipients' })).toBeVisible();
    await expect(tableHeader(page, 'UserData ID')).toBeVisible();
    await expect(tableHeader(page, 'Payouts')).toBeVisible();
    await expect(tableHeader(page, 'Total (CHF)')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Binance Expenses (cumulative)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Blockchain Expenses (cumulative)' })).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/dashboard/financial/liquidity empty state: total balance and liquidity chart, no crash', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard/financial/liquidity', jwt);

    await expect(page.getByText('Total Balance', { exact: true })).toBeVisible();
    // BalanceBarChart returns null when data is empty (byBlockchain empty in this stack), so its title is absent.

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/dashboard/financial/log-validity: ID error, empty range sweep and info point are handled', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard/financial/log-validity', jwt);

    await expect(page.getByRole('heading', { name: 'By log ID' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'By financial range / threshold' })).toBeVisible();
    await expect(page.getByPlaceholder('1234')).toBeVisible();

    // No financial_log rows in this stack — do not seed via SQL. A missing ID exercises the handled error path.
    await page.getByPlaceholder('1234').fill('999999999');
    await page.getByRole('button', { name: 'Set valid = true' }).first().click();
    await expect(page.getByText(/Set validity of log/)).toBeVisible();
    await page.getByRole('button', { name: 'Confirm' }).click();

    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.'),
    ).toBeVisible();

    // The empty dataset exercises the real range API and deterministically affects zero entries.
    const rangeSection = page.getByRole('heading', { name: 'By financial range / threshold' }).locator('..');
    await rangeSection.locator('input[type="datetime-local"]').first().fill('2026-01-01T00:00');
    await rangeSection.getByPlaceholder('Reason').fill('E2E empty range sweep');
    await rangeSection.getByRole('button', { name: 'Set valid = false' }).click();
    await page.getByRole('button', { name: 'Confirm' }).click();

    await expect(page.getByText('Updated 0 entries to valid = false.')).toBeVisible();

    await rangeSection.locator('input[type="datetime-local"]').first().fill('2026-01-01T00:00');
    await rangeSection.getByPlaceholder('Reason').fill('E2E empty info point');
    await rangeSection.getByRole('button', { name: 'Add info point (set valid)' }).click();
    await page.getByRole('button', { name: 'Confirm' }).click();

    await expect(page.getByText('No matching entries; no info point was recorded.')).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/dashboard/financial/kundengelder: heading, year select, extract GET ok', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    const extractRequests = waitForFinancialDestinationRequests(page, '/dashboard/financial/kundengelder');
    await openScreen(page, '/dashboard/financial/kundengelder', jwt);
    const responses = await extractRequests;
    expect(responses.every((r) => r.ok())).toBeTruthy();
    await expect(page.getByRole('heading', { name: 'Kundengelder' })).toBeVisible();
    await expect(page.getByLabel('Jahr')).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  // Every bank row with an IBAN and a currency becomes a sheet of the extract, titled with the bank's name.
  // The CSV export must write a formula-like title as text: a leading = becomes '=, embedded quotes are
  // doubled, and the amounts stay plain numbers.
  test('/dashboard/financial/kundengelder: CSV export writes a formula-like account name as text', async ({ page }) => {
    const { jwt } = await loginAs('Admin');

    const tag = randomUUID().slice(0, 8);
    const bankName = `=HYPERLINK("http://example.com","e2e-kg-${tag}")`;
    const iban = `CH00E2EKG${tag.toUpperCase()}`;
    // Inert: the bank neither receives nor sends, so no route or payout picks it.
    const [bank] = await queryRows<{ id: number }>(
      `INSERT INTO bank (name, iban, bic, currency, receive, send, "amlEnabled")
       VALUES ($1, $2, 'E2EKGXXX', 'CHF', false, false, false) RETURNING id`,
      [bankName, iban],
    );
    try {
      await openScreen(page, '/dashboard/financial/kundengelder', jwt);
      await expect(page.getByRole('heading', { name: 'Kundengelder' })).toBeVisible();
      const exportButton = page.getByRole('button', { name: 'Export CSV' });
      await expect(exportButton).toBeEnabled({ timeout: 20000 });

      const download = page.waitForEvent('download', { timeout: 30000 });
      await exportButton.click();
      const csv = readFileSync(required(await (await download).path(), 'CSV download must be saved'), 'utf8');

      const title = `${bankName} CHF`;
      const escaped = `"'${title.replace(/"/g, '""')}"`;
      const lines = csv.split('\n');
      const sheetRows = lines.filter((line) => line.includes(`e2e-kg-${tag}`));
      expect(sheetRows.length, 'the export lists the seeded sheet').toBeGreaterThan(0);
      for (const row of sheetRows) expect(row.startsWith(`${escaped};`), row).toBe(true);
      expect(lines, 'the sheet sum row keeps its amount numeric').toContainEqual(
        expect.stringMatching(new RegExp(`^${escapeRegExp(escaped)};;Soll;;Summe;-?\\d+\\.\\d{2};CHF;$`)),
      );
    } finally {
      await queryRows(`DELETE FROM bank WHERE id = $1`, [bank.id]);
    }
  });

  // The API names the account and position of every booked difference (DFXswiss/backend#7034); the screen shows the
  // names as they come. The booked side of 2024 is a constant of the API (BOOKED_KUNDENGELDER), so the difference
  // exists without a movement; the SQL starting state is the bank row of its IBAN, which gives the API a Kontenblatt
  // to name the difference after. Without that row, or with an API that does not name the differences, the row shows
  // the bare key instead.
  test('/dashboard/financial/kundengelder names a booked difference after its account and position', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    const iban = 'CH3408573177975200001'; // the Maerki Baumann CHF account of the API's 2024 booked figures
    const existing = await queryRows<{ id: number }>(`SELECT id FROM bank WHERE iban = $1 AND currency = 'CHF'`, [
      iban,
    ]);
    // Inert: the bank neither receives nor sends, so no route or payout picks it.
    const inserted =
      existing.length > 0
        ? []
        : await queryRows<{ id: number }>(
            `INSERT INTO bank (name, iban, bic, currency, receive, send, "amlEnabled")
             VALUES ($1, $2, 'E2EKGXXX', 'CHF', false, false, false) RETURNING id`,
            [`e2e-kg-diff-${randomUUID().slice(0, 8)}`, iban],
          );
    try {
      await openScreen(page, '/dashboard/financial/kundengelder?year=2024', jwt);
      await expect(page.getByRole('heading', { name: 'Abweichung zur Buchhaltung' })).toBeVisible({ timeout: 20000 });
      const comparison = page.locator('table', { has: page.locator('thead').getByText('Gebucht', { exact: true }) });

      const row = (account: string, position: string): Locator =>
        comparison
          .locator('tbody tr')
          .filter({ has: page.getByRole('cell', { name: account, exact: true }) })
          .filter({ has: page.getByRole('cell', { name: position, exact: true }) });

      // The account is the API's sheet title of the IBAN, the position the ledger line; the bare key is not shown.
      await expect(row('Maerki Baumann CHF', 'BuyCrypto after Fee')).toHaveCount(1);
      await expect(row('Maerki Baumann CHF', 'BuyCrypto Fee')).toHaveCount(1);
      await expect(comparison.getByRole('cell', { name: `${iban}|BuyCrypto after Fee` })).toHaveCount(0);
      // A difference without a sheet keeps its account key as the API names it; CryptoCrypto is no Konto option.
      await expect(row('CryptoCrypto', 'BuyCrypto after Fee')).toHaveCount(1);
      await expect(page.locator('#kundengelder-account option', { hasText: 'CryptoCrypto' })).toHaveCount(0);

      assertNoErrors(pageErrors, consoleErrors);
    } finally {
      for (const { id } of inserted) await queryRows(`DELETE FROM bank WHERE id = $1`, [id]);
    }
  });

  test('/dashboard/financial/kundengelder/lines opens the bookings page', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/dashboard/financial/kundengelder/lines', jwt);
    await expect(page.getByRole('heading', { name: 'Buchungen' })).toBeVisible();
    await expect(page.getByText('Die Buchung fehlt.')).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });
});
