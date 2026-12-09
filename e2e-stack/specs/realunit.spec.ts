/**
 * RealUnit area screens.
 *
 * Quotes screens use useRealunitQuotesGuard (Admin | Compliance | Support).
 * All other RealUnit routes use useRealunitGuard (Admin | Compliance only); the RealUnit role is sent away from both.
 *
 * The API runs with realUnit off and its RealUnit staff dashboard switch on: the staff reads answer DFX internal staff,
 * the RealUnit role gets 403, every staff change answers 403 REALUNIT_STAFF_READ_ONLY, and the public holders and
 * tokenInfo routes are not mounted (404).
 *
 * getAdminQuotes is a DB query against transaction_request (not the subgraph). A SQL-inserted
 * WaitingForPayment Buy row can exercise list/detail and the refused deactivation against the real API; that does
 * not prove a customer created the quote through /buy.
 *
 * Subgraph-backed surfaces (admin holders / holder stats / account history) remain unreachable here;
 * Aktionariat price is mocked. Admin transactions may be empty or error without a seed.
 */

import type { Locator, Page } from '@playwright/test';
import { apiGet, expect, gotoWithSession, loginAs, normPath, openScreen, queryOne, required, test } from './fixtures';
import { cleanupCreatedData, createSupportIssue, createUser, trackRow } from './fixtures/factories';

/** Routes owned by this lane's RealUnit half (17 paths). */
const REALUNIT_ROUTES = [
  '/realunit',
  '/realunit/treasury',
  '/realunit/insights',
  '/realunit/holders',
  '/realunit/quotes',
  '/realunit/quotes/:id',
  '/realunit/transactions',
  '/realunit/transactions/:id',
  '/realunit/user/:address',
  '/realunit/support',
  '/realunit/support/issue/:id',
  '/realunit/compliance',
  '/realunit/compliance/user/:id',
  '/realunit/promo',
  '/realunit/promo/:id',
  '/realunit/referral',
  '/realunit/referral/:id',
] as const;

const IMPLAUSIBLE_ID = '999999999';
const NEVER_HELD_ADDRESS = '0x0000000000000000000000000000000000000001';

function concretePath(route: string): string {
  return route.replace(':id', IMPLAUSIBLE_ID).replace(':address', NEVER_HELD_ADDRESS);
}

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

test.describe('RealUnit area', () => {
  test.beforeAll(async () => {
    const { wallet } = await loginAs('Compliance');
    const userRow = await queryOne<{ userDataId: number }>('SELECT "userDataId" FROM "user" WHERE address = $1', [
      wallet.address,
    ]);
    if (userRow?.userDataId == null) {
      throw new Error(`beforeAll: no userDataId for Compliance wallet ${wallet.address}`);
    }
    await ensureStaffKycClearance(userRow.userDataId, 'Compliance');
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('plain User role is denied all RealUnit routes', async ({ page }) => {
    const { jwt } = await loginAs('User');

    for (const route of REALUNIT_ROUTES) {
      const target = concretePath(route);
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

  // Redirect-only coverage (above) proves the FRONTEND guard (useRealunitGuard) reacts to the
  // role claim it decodes from the JWT itself; it says nothing about the server. This call
  // proves the server's own RoleGuard(RealUnit) also rejects a plain User for the same area,
  // independently of whatever the frontend does.
  test('plain User role is denied the underlying RealUnit API, not just the frontend route', async () => {
    const { jwt } = await loginAs('User');
    let status: number | undefined;
    await apiGet('realunit/compliance/customers', { jwt, expectOk: false, onStatus: (s) => (status = s) });
    expect(status, 'GET /v1/realunit/compliance/customers must reject a plain User role').toBe(403);
  });

  // The API serves the RealUnit staff routes to DFX internal staff only while its realUnit switch is off: the RealUnit
  // role gets 403 on every staff read, Compliance gets the data. The routes are the ones the dashboard screens call.
  const STAFF_READS = [
    'realunit/admin/quotes',
    'realunit/admin/transactions',
    'realunit/admin/buy-limit',
    'realunit/referral/admin/payouts',
    'realunit/referral/admin/relations',
    'realunit/referral/promo',
    'realunit/referral/admin/insiders',
    'realunit/referral/admin/prize-wallet/alerts',
    'realunit/support/counts',
    'realunit/compliance/customers',
  ];

  test('RealUnit role is denied the RealUnit staff API, Compliance reads it', async () => {
    const { jwt: realUnitJwt } = await loginAs('RealUnit');
    const { jwt: complianceJwt } = await loginAs('Compliance');

    for (const path of STAFF_READS) {
      let realUnitStatus: number | undefined;
      await apiGet(path, { jwt: realUnitJwt, expectOk: false, onStatus: (s) => (realUnitStatus = s) });
      expect(realUnitStatus, `GET /v1/${path} must reject the RealUnit role`).toBe(403);

      let complianceStatus: number | undefined;
      await apiGet(path, { jwt: complianceJwt, expectOk: false, onStatus: (s) => (complianceStatus = s) });
      expect(complianceStatus, `GET /v1/${path} must answer Compliance`).toBe(200);
    }
  });

  // RealUnit's own staff do not reach the dashboard yet (REALUNIT_DASHBOARD_ROLES): every route sends the role away,
  // and the menu has no RealUnit entry for it.
  test('RealUnit role is denied all RealUnit routes and sees no RealUnit menu entry', async ({ page }) => {
    const { jwt } = await loginAs('RealUnit');

    for (const route of REALUNIT_ROUTES) {
      const target = concretePath(route);
      await gotoWithSession(page, target, jwt);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `RealUnit must be redirected away from ${target}`,
          timeout: 15000,
        })
        .not.toBe(normPath(target));
    }

    await page.getByRole('button', { name: 'Open menu' }).click();
    const menu = page.locator('#dfx-navigation-menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByText('RealUnit', { exact: true })).toHaveCount(0);
  });

  // The public holder list and token info come from routes the API serves only with realUnit on. The E2E API runs
  // with realUnit off, so both answer 404 and the overview shows them as not available; the pending and received
  // transactions below still render.
  test('/realunit overview shows holders and token info as not available and the rest of the page', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let public404 = 0;
    page.on('response', (response) => {
      const url = response.url();
      if (response.status() === 404 && (url.includes('/v1/realunit/holders') || url.includes('/v1/realunit/tokenInfo')))
        public404 += 1;
    });

    await openScreen(page, '/realunit', jwt);

    await expect(page.getByRole('link', { name: 'RealUnit Support' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'RealUnit Compliance' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Promo codes' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Referrals' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Top Holders' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pending Transactions' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Received Transactions' })).toBeVisible();
    await expect(page.getByText('Not available')).toHaveCount(4);
    expect(public404, 'GET realunit/holders and realunit/tokenInfo answered 404').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The E2E API has no RealUnit graph URL, so GET /v1/realunit/admin/stats/holders returns 503
  // "RealUnit graph URL is not configured". The screen shows the hint. The browser line names
  // no URL, so only one such line is dropped per counted holder-stats 503. pageerror stays strict.
  test('Compliance opens treasury and insights from the section nav', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let holderStats503 = 0;
    page.on('response', (response) => {
      if (response.status() === 503 && response.url().includes('/v1/realunit/admin/stats/holders')) {
        holderStats503 += 1;
      }
    });

    await openScreen(page, '/realunit/treasury', jwt);
    await expect(page.getByRole('heading', { name: 'Max tokens per buy' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Prize payouts' })).toBeVisible();
    // admin/payouts is a staff read the API serves to Compliance, so the panel loads (see the case below).
    const payouts = page.getByTestId('payouts-panel');
    await expect(payouts.getByText('No prize payouts found').or(payouts.getByRole('table'))).toBeVisible();
    await expect(page.getByRole('link', { name: 'Treasury' })).toHaveAttribute('aria-current', 'page');

    await page.getByRole('link', { name: 'Promo codes' }).click();
    await expect(page.getByRole('heading', { name: 'Start promo code' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Redeemed promo codes' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Promo codes' })).toHaveAttribute('aria-current', 'page');
    // redemption table filters: credited-only starts off, a search without a match shows the empty hint
    await expect(page.getByRole('checkbox', { name: /Credited only/ })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Show incomplete/ })).not.toBeChecked();
    const promoSearch = page.getByPlaceholder('Search name, guest account or remittance info');
    await promoSearch.fill('no-such-redemption-e2e');
    await expect(page.getByText('No entries found')).toBeVisible();

    await page.getByRole('link', { name: 'Referrals' }).click();
    await expect(page.getByRole('checkbox', { name: /Held for review only/ })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Credited only/ })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Show incomplete/ })).not.toBeChecked();
    await expect(page.getByPlaceholder('Search name, guest account or remittance info')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Referrals' })).toHaveAttribute('aria-current', 'page');

    await page.getByRole('link', { name: 'Insights' }).click();
    await expect(page.getByRole('heading', { name: 'Price History' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Insights' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Failed to load holder count.')).toBeVisible();

    const holderStats503Line =
      'Failed to load resource: the server responded with a status of 503 (Service Unavailable)';
    let remainingHolderStats503 = holderStats503;
    assertNoErrors(
      pageErrors,
      consoleErrors.filter((msg) => {
        if (msg === holderStats503Line && remainingHolderStats503 > 0) {
          remainingHolderStats503 -= 1;
          return false;
        }
        return true;
      }),
    );
  });

  // The API serves GET /v1/realunit/referral/admin/payouts to Compliance while its realUnit switch is off (the staff
  // dashboard switch). The payouts panel loads the list from it; with no payout in the E2E database it shows the empty
  // hint and keeps its CSV export disabled. It does not prove the export itself.
  test('/realunit/treasury: payouts panel loads the payouts from admin/payouts', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let payouts200 = 0;
    page.on('response', (response) => {
      if (response.status() === 200 && response.url().includes('/v1/realunit/referral/admin/payouts')) {
        payouts200 += 1;
      }
    });

    await openScreen(page, '/realunit/treasury', jwt);
    const payouts = page.getByTestId('payouts-panel');
    await expect(payouts.getByRole('heading', { name: 'Prize payouts' })).toBeVisible();
    await expect(payouts.getByText('No prize payouts found').or(payouts.getByRole('table'))).toBeVisible();
    await expect(
      payouts.getByText(
        'Something went wrong. Please try again. If the issue persists please reach out to our support.',
      ),
    ).toHaveCount(0);
    expect(payouts200, 'GET admin/payouts answered 200').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // GET /v1/realunit/admin/holders returns 503 when the graph URL is not configured. The screen
  // shows the failure sentence. The browser line names no URL, so only one such line is dropped
  // per counted admin-holders 503. pageerror stays strict.
  test('/realunit/holders empty state — uncaught ApiException from fetchHolders() (no .catch; reading document)', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let adminHolders503 = 0;
    page.on('response', (response) => {
      if (response.status() === 503 && response.url().includes('/v1/realunit/admin/holders')) {
        adminHolders503 += 1;
      }
    });

    await openScreen(page, '/realunit/holders', jwt);

    await expect(page.getByRole('heading', { name: /All Holders/ })).toBeVisible();
    await expect(tableHeader(page, 'Address')).toBeVisible();
    await expect(tableHeader(page, 'Balance')).toBeVisible();
    await expect(tableHeader(page, 'Percentage')).toBeVisible();
    await expect(tableHeader(page, 'E-mail')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
    await expect(page.locator('tbody tr')).toHaveCount(0);
    await expect(page.getByText('Failed to load holders.')).toBeVisible();

    const adminHolders503Line =
      'Failed to load resource: the server responded with a status of 503 (Service Unavailable)';
    let remainingAdminHolders503 = adminHolders503;
    assertNoErrors(
      pageErrors,
      consoleErrors.filter((msg) => {
        if (msg === adminHolders503Line && remainingAdminHolders503 > 0) {
          remainingAdminHolders503 -= 1;
          return false;
        }
        return true;
      }),
    );
  });

  test('/realunit/quotes list renders empty or ErrorHint without crash', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/realunit/quotes', jwt);

    await expect(page.getByRole('heading', { name: 'Pending Transactions' })).toBeVisible();
    await expect(tableHeader(page, 'Type')).toBeVisible();
    await expect(tableHeader(page, 'Amount')).toBeVisible();
    await expect(tableHeader(page, 'Address')).toBeVisible();
    await expect(tableHeader(page, 'Name')).toBeVisible();
    await expect(tableHeader(page, 'Created')).toBeVisible();

    // Empty success → "No pending transactions found"; fetch failure → ErrorHint with quotesError copy.
    // A prior test may have left a seeded quote in the same worker DB — either outcome is fine.
    const settled = page
      .getByText('No pending transactions found')
      .or(page.getByText('Failed to load pending transactions.'))
      .or(page.locator('tbody tr').first());
    await expect(settled.first()).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/realunit/quotes/:id with implausible id shows not-found or ErrorHint', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const path = `/realunit/quotes/${IMPLAUSIBLE_ID}`;

    await openScreen(page, path, jwt);

    // Source branches (realunit-quote-detail.screen.tsx):
    // - quotesError && !quote → ErrorHint "Failed to load quote details."
    // - !quote after successful fetch → "Quote not found"
    const notFoundOrError = page.getByText('Quote not found').or(page.getByText('Failed to load quote details.'));
    await expect(notFoundOrError).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  /**
   * SQL seed of transaction_request: proves admin quotes list/detail/deactivate UI against the
   * real API. Not a customer-created quote through /buy (see e2e-stack/docs/test-data.md).
   */
  async function seedWaitingForPaymentBuyQuote(): Promise<number> {
    const customer = await createUser({ tag: 'ru-quote' });
    // Must match RealUnitService.getRealuAsset() in loc (Sepolia + Token), not an arbitrary REALU row.
    const realu = await queryOne<{ id: number }>(
      `SELECT id FROM asset WHERE name = 'REALU' AND blockchain = 'Sepolia' AND type = 'Token' ORDER BY id ASC LIMIT 1`,
    );
    if (realu?.id == null) {
      throw new Error('seedWaitingForPaymentBuyQuote: no loc REALU token on Sepolia in seed data');
    }

    const uid = `RQ${Date.now().toString(36)}${customer.userId}`.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20);
    const row = await queryOne<{ id: number }>(
      `INSERT INTO transaction_request
         (type, "isComplete", "targetId", status, amount, "estimatedAmount", uid, "userId",
          "routeId", "sourceId", "sourcePaymentMethod", "targetPaymentMethod", "exchangeRate", rate, "isValid")
       VALUES ('Buy', false, $1, 'WaitingForPayment', 100, 10, $2, $3,
               0, 0, 'Bank', 'Crypto', 1, 1, true)
       RETURNING id`,
      [realu.id, uid, customer.userId],
    );
    const id = required(row?.id, 'seeded transaction_request must return an id');
    trackRow('transaction_request', id);
    return id;
  }

  // The API refuses every RealUnit staff change while its realUnit switch is off (403 REALUNIT_STAFF_READ_ONLY). The
  // confirmation overlay shows the API's sentence, the quote stays on screen and the seeded row keeps no deactivation.
  async function expectDeactivationRefused(page: Page, quoteId: number): Promise<void> {
    let deactivate403 = 0;
    page.on('response', (response) => {
      if (response.status() === 403 && response.url().includes(`/v1/realunit/admin/quotes/${quoteId}/deactivate`)) {
        deactivate403 += 1;
      }
    });

    await page.getByRole('button', { name: 'Deactivate Quote' }).click();
    await expect(page.getByText('Are you sure you want to deactivate this quote?')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();

    await expect(page.getByText('RealUnit staff changes are switched off', { exact: false })).toBeVisible();
    expect(deactivate403, 'PUT admin/quotes/:id/deactivate answered 403').toBe(1);
    expect(normPath(new URL(page.url()).pathname)).toBe(`/realunit/quotes/${quoteId}`);

    const row = await queryOne<{ deactivatedAt: string | Date | null }>(
      `SELECT "deactivatedAt" FROM transaction_request WHERE id = $1`,
      [quoteId],
    );
    expect(row?.deactivatedAt ?? null, 'the refused deactivation changes nothing').toBeNull();
  }

  test('Compliance sees Deactivate on a seeded WaitingForPayment Buy quote and the API refuses it', async ({
    page,
  }) => {
    const quoteId = await seedWaitingForPaymentBuyQuote();
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, `/realunit/quotes/${quoteId}`, jwt);

    await expect(page.getByRole('button', { name: 'Deactivate Quote' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm Payment Received' })).toBeVisible();
    await expectDeactivationRefused(page, quoteId);

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('Support can open quotes detail, sees Deactivate (not Confirm Payment), and the API refuses it', async ({
    page,
  }) => {
    const quoteId = await seedWaitingForPaymentBuyQuote();
    const { jwt, wallet } = await loginAs('Support');
    const userRow = await queryOne<{ userDataId: number }>('SELECT "userDataId" FROM "user" WHERE address = $1', [
      wallet.address,
    ]);
    if (userRow?.userDataId == null) {
      throw new Error(`Support quotes: no userDataId for Support wallet ${wallet.address}`);
    }
    await ensureStaffKycClearance(userRow.userDataId, 'Support');

    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    await openScreen(page, `/realunit/quotes/${quoteId}`, jwt);

    await expect(page.getByRole('button', { name: 'Deactivate Quote' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm Payment Received' })).toHaveCount(0);
    await expectDeactivationRefused(page, quoteId);

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('Support is denied non-quotes RealUnit routes that use useRealunitGuard', async ({ page }) => {
    const { jwt, wallet } = await loginAs('Support');
    const userRow = await queryOne<{ userDataId: number }>('SELECT "userDataId" FROM "user" WHERE address = $1', [
      wallet.address,
    ]);
    if (userRow?.userDataId == null) {
      throw new Error(`Support deny: no userDataId for Support wallet ${wallet.address}`);
    }
    await ensureStaffKycClearance(userRow.userDataId, 'Support');

    for (const target of ['/realunit', '/realunit/holders']) {
      await gotoWithSession(page, target, jwt);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `Support must be redirected away from ${target}`,
          timeout: 15000,
        })
        .not.toBe(normPath(target));
    }
  });

  test('Marketing is denied quotes routes', async ({ page }) => {
    const { jwt } = await loginAs('Marketing');

    for (const target of ['/realunit/quotes', `/realunit/quotes/${IMPLAUSIBLE_ID}`]) {
      await gotoWithSession(page, target, jwt);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `Marketing must be redirected away from ${target}`,
          timeout: 15000,
        })
        .not.toBe(normPath(target));
    }
  });

  test('/realunit/transactions list renders empty or ErrorHint without crash', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/realunit/transactions', jwt);

    await expect(page.getByRole('heading', { name: 'Received Transactions' })).toBeVisible();
    await expect(tableHeader(page, 'Type')).toBeVisible();
    await expect(tableHeader(page, 'Amount CHF')).toBeVisible();
    await expect(tableHeader(page, 'Address')).toBeVisible();
    await expect(tableHeader(page, 'Date')).toBeVisible();

    const emptyOrError = page
      .getByText('No received transactions found')
      .or(page.getByText('Failed to load received transactions.'));
    await expect(emptyOrError).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/realunit/transactions/:id with implausible id shows not-found or ErrorHint', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const path = `/realunit/transactions/${IMPLAUSIBLE_ID}`;

    await openScreen(page, path, jwt);

    // Source branches (realunit-transaction-detail.screen.tsx):
    // - transactionsError && !transaction → ErrorHint "Failed to load transaction details."
    // - !transaction after successful fetch → "Transaction not found"
    const notFoundOrError = page
      .getByText('Transaction not found')
      .or(page.getByText('Failed to load transaction details.'));
    await expect(notFoundOrError).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  // fetchAccountSummary and fetchAccountHistory (realunit.context.tsx) both catch a failed request, so an
  // address that never held REALU shows the empty state instead of an uncaught ApiException. The E2E API
  // has no RealUnit graph URL, so GET /v1/realunit/account/:address and its /history answer 503. The
  // browser line names no URL, so only one such line is dropped per counted account 503. pageerror stays
  // strict: it is what the missing .catch() used to raise.
  test('/realunit/user/:address empty state for an address that never held REALU', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const path = `/realunit/user/${NEVER_HELD_ADDRESS}`;

    let account503 = 0;
    page.on('response', (response) => {
      if (response.status() === 503 && response.url().includes('/v1/realunit/account/')) {
        account503 += 1;
      }
    });

    await openScreen(page, path, jwt);

    await expect(page.getByText('No data available')).toBeVisible();

    const account503Line = 'Failed to load resource: the server responded with a status of 503 (Service Unavailable)';
    let remainingAccount503 = account503;
    assertNoErrors(
      pageErrors,
      consoleErrors.filter((msg) => {
        if (msg === account503Line && remainingAccount503 > 0) {
          remainingAccount503 -= 1;
          return false;
        }
        return true;
      }),
    );
  });

  test('/realunit/support list renders tabs, search, Open Issues (clean empty/scoped state)', async ({ page }) => {
    // Seed a normal DFX support issue so a known uid exists; do not assert it appears in the
    // RealUnit-scoped list (realunit/support/list scoping is not guaranteed for factory data).
    const customer = await createUser({ tag: 'ru-support' });
    await createSupportIssue(customer.jwt, { type: 'GenericIssue' });

    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/realunit/support', jwt);

    await expect(page.getByText('Open Issues')).toBeVisible();
    await expect(page.getByPlaceholder('Search by ID, UID, name, clerk, message...')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Open \(/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^OnHold \(/ })).toBeVisible();
    // Empty scoped list → "No issues found"; non-empty → issue table headers (Type column).
    await expect(page.getByText('No issues found').or(tableHeader(page, 'Type'))).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/realunit/support/issue/:id with implausible id shows clean ErrorHint', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const path = `/realunit/support/issue/${IMPLAUSIBLE_ID}`;

    await openScreen(page, path, jwt);

    // getIssueData fails → setLoadError → ErrorHint (error-hint.tsx fixed sentence + raw message).
    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.'),
    ).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/realunit/compliance list renders search UI and result count or empty copy', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/realunit/compliance', jwt);

    await expect(page.getByPlaceholder('Search by ID, email, phone or name...')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Search' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Load all customers' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Screen all' })).toBeVisible();
    await expect(page.getByText('No customers loaded. Search for a name or load all customers.')).toBeVisible();
    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.'),
    ).toHaveCount(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/realunit/compliance/user/:id with implausible id shows clean ErrorHint', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const path = `/realunit/compliance/user/${IMPLAUSIBLE_ID}`;

    await openScreen(page, path, jwt);

    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.'),
    ).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });
});
