/**
 * RealUnit area screens.
 *
 * Quotes screens use useRealunitQuotesGuard (Admin | RealUnit | Compliance | Support).
 * All other RealUnit routes use useRealunitGuard (Admin | RealUnit | Compliance only).
 *
 * The e2e API runs ENVIRONMENT=loc, where the product switch `realUnit` is off (as on dev, stg and
 * prd): DFXswiss/backend mounts only the RealUnit account view, bank buy (with legal and client
 * policy), receipt and customer referral controllers (`realUnitReferral` is on in loc since
 * DFXswiss/backend#6643; loc keeps `realUnitSell` off), so every RealUnit staff route (admin quotes,
 * stats, holders, compliance, support, and the staff referral controller RealUnitReferralAdminController)
 * answers 404. The
 * cases below assert what the screens show for that answer; see the RealUnit entries of
 * docs/test-architecture.md for what a green run does not prove.
 *
 * Subgraph-backed surfaces (holders / tokenInfo / account history) remain unreachable here;
 * Aktionariat price is mocked. Admin transactions answer 404 like every staff route (see above).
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
    const { wallet } = await loginAs('RealUnit');
    const userRow = await queryOne<{ userDataId: number }>('SELECT "userDataId" FROM "user" WHERE address = $1', [
      wallet.address,
    ]);
    if (userRow?.userDataId == null) {
      throw new Error(`beforeAll: no userDataId for RealUnit wallet ${wallet.address}`);
    }
    await ensureStaffKycClearance(userRow.userDataId, 'RealUnit');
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
  // role claim it decodes from the JWT itself; it says nothing about the server. This call proves
  // the server gives a plain User nothing of the same area, independently of whatever the frontend
  // does. The e2e API runs ENVIRONMENT=loc, where the product switch `realUnit` is off (as on dev,
  // stg and prd): RealUnitComplianceController is not mounted at all, so the API answers 404 before
  // any role check, for the RealUnit role as much as for a plain User. The second call shows that
  // it is the switch and not a role decision; RoleGuard(RealUnit) itself is not reachable here.
  test('plain User gets no RealUnit staff API: the route is not mounted while realUnit is off', async () => {
    const statusFor = async (role: 'User' | 'RealUnit'): Promise<number | undefined> => {
      const { jwt } = await loginAs(role);
      let status: number | undefined;
      await apiGet('realunit/compliance/customers', { jwt, expectOk: false, onStatus: (s) => (status = s) });
      return status;
    };
    expect(await statusFor('User'), 'GET /v1/realunit/compliance/customers as a plain User').toBe(404);
    expect(await statusFor('RealUnit'), 'GET /v1/realunit/compliance/customers as RealUnit').toBe(404);
  });

  // The section nav lives outside the overview body, so its links mount even while the body
  // is still a spinner. The body bug is unchanged: fetchHolders()/fetchTokenInfo() have no
  // .catch(), so a rejected subgraph request leaves holders empty and tokenInfo undefined and
  // the overview headings never replace the spinner.
  test.fail(
    '/realunit empty state — overview body stuck on spinner (fetchHolders/fetchTokenInfo no .catch)',
    async ({ page }) => {
      const { jwt } = await loginAs('RealUnit');
      const { pageErrors, consoleErrors } = attachErrorListeners(page);

      await openScreen(page, '/realunit', jwt);

      await expect(page.getByRole('link', { name: 'RealUnit Support' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'RealUnit Compliance' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Promo codes' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Referrals' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Top Holders' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Pending Transactions' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Received Transactions' })).toBeVisible();
      await expect(page.getByText('No pending transactions found')).toBeVisible();
      await expect(page.getByText('No received transactions found')).toBeVisible();

      assertNoErrors(pageErrors, consoleErrors);
    },
  );

  // With `realUnit` off the stats and staff referral controllers are not mounted, so
  // GET /v1/realunit/admin/stats/holders and the promo and redemption lists answer 404: Insights shows its
  // holder-count hint and Promo codes its error hints.
  // assertNoErrors already drops the browser's 4xx lines; pageerror stays strict.
  test('RealUnit opens treasury and insights from the section nav', async ({ page }) => {
    const { jwt } = await loginAs('RealUnit');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let holderStats404 = 0;
    const referral404: string[] = [];
    page.on('response', (response) => {
      const { pathname } = new URL(response.url());
      if (response.status() !== 404) return;
      if (pathname === '/v1/realunit/admin/stats/holders') holderStats404 += 1;
      if (pathname.startsWith('/v1/realunit/referral/')) referral404.push(pathname);
    });

    await openScreen(page, '/realunit/treasury', jwt);
    await expect(page.getByRole('heading', { name: 'Max tokens per buy' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Prize payouts' })).toBeVisible();
    // realUnit is off in the API, so admin/payouts answers 404 and the panel shows its error hint (see the case below).
    const payouts = page.getByTestId('payouts-panel');
    await expect(
      payouts.getByText(
        'Something went wrong. Please try again. If the issue persists please reach out to our support.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Treasury' })).toHaveAttribute('aria-current', 'page');

    await page.getByRole('link', { name: 'Promo codes' }).click();
    await expect(page.getByRole('heading', { name: 'Start promo code' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Redeemed promo codes' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Promo codes' })).toHaveAttribute('aria-current', 'page');
    // redemption table filters: credited-only starts off. The staff referral controller
    // (RealUnitReferralAdminController) is mounted only with realUnit on, so GET /v1/realunit/referral/promo and
    // GET /v1/realunit/referral/admin/relations answer 404 (the customer referral controller of realUnitReferral
    // serves neither route) and the promo list and the redemption table each show the error hint instead of rows or
    // the empty hint.
    await expect(page.getByRole('checkbox', { name: /Credited only/ })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Show incomplete/ })).not.toBeChecked();
    await expect(page.getByPlaceholder('Search name, guest account or remittance info')).toBeVisible();
    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.'),
    ).toHaveCount(2);
    await expect(page.getByText('No entries found')).toHaveCount(0);
    expect(referral404, 'GET referral/promo and referral/admin/relations answered 404').toEqual(
      expect.arrayContaining(['/v1/realunit/referral/promo', '/v1/realunit/referral/admin/relations']),
    );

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
    expect(holderStats404, 'GET admin/stats/holders answered 404').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The API runs with realUnit off, so GET /v1/realunit/referral/admin/payouts is not mounted and answers 404.
  // The payouts panel shows its error hint and keeps its CSV export disabled. This is the unavailable answer the
  // RealUnit payouts entry of docs/test-architecture.md declares; it does not prove the export itself.
  test('/realunit/treasury: payouts panel shows the error hint while admin/payouts is not mounted', async ({
    page,
  }) => {
    const { jwt } = await loginAs('RealUnit');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let payouts404 = 0;
    page.on('response', (response) => {
      if (response.status() === 404 && response.url().includes('/v1/realunit/referral/admin/payouts')) {
        payouts404 += 1;
      }
    });

    await openScreen(page, '/realunit/treasury', jwt);
    const payouts = page.getByTestId('payouts-panel');
    await expect(payouts.getByRole('heading', { name: 'Prize payouts' })).toBeVisible();
    await expect(
      payouts.getByText(
        'Something went wrong. Please try again. If the issue persists please reach out to our support.',
      ),
    ).toBeVisible();
    await expect(payouts.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
    await expect(payouts.getByRole('table')).toHaveCount(0);
    expect(payouts404, 'GET admin/payouts answered 404').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // With `realUnit` off RealUnitController is not mounted, so GET /v1/realunit/admin/holders answers 404 and the
  // screen shows the failure sentence. assertNoErrors already drops the browser's 4xx lines; pageerror stays strict.
  test('/realunit/holders shows the failure sentence while admin/holders is not mounted', async ({ page }) => {
    const { jwt } = await loginAs('RealUnit');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let adminHolders404 = 0;
    page.on('response', (response) => {
      if (response.status() === 404 && new URL(response.url()).pathname === '/v1/realunit/admin/holders') {
        adminHolders404 += 1;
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
    expect(adminHolders404, 'GET admin/holders answered 404').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // With `realUnit` off GET /v1/realunit/admin/quotes is not mounted and answers 404, so the list can only show its
  // load error: no row, also not of a quote another case seeded, and no empty copy.
  test('/realunit/quotes list shows the load error while admin/quotes is not mounted', async ({ page }) => {
    const { jwt } = await loginAs('RealUnit');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    let adminQuotes404 = 0;
    page.on('response', (response) => {
      if (response.status() === 404 && new URL(response.url()).pathname === '/v1/realunit/admin/quotes') {
        adminQuotes404 += 1;
      }
    });

    await openScreen(page, '/realunit/quotes', jwt);

    await expect(page.getByRole('heading', { name: 'Pending Transactions' })).toBeVisible();
    await expect(tableHeader(page, 'Type')).toBeVisible();
    await expect(tableHeader(page, 'Amount')).toBeVisible();
    await expect(tableHeader(page, 'Address')).toBeVisible();
    await expect(tableHeader(page, 'Name')).toBeVisible();
    await expect(tableHeader(page, 'Created')).toBeVisible();

    await expect(page.getByText('Failed to load pending transactions.')).toBeVisible();
    await expect(page.getByText('No pending transactions found')).toHaveCount(0);
    await expect(page.locator('tbody tr')).toHaveCount(0);
    expect(adminQuotes404, 'GET admin/quotes answered 404').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/realunit/quotes/:id with implausible id shows not-found or ErrorHint', async ({ page }) => {
    const { jwt } = await loginAs('RealUnit');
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
   * SQL seed of transaction_request: the starting state of the quote detail cases. With `realUnit` off they prove
   * only the unavailable answer (see expectQuoteDetailUnavailable), not list, detail or deactivate. Not a
   * customer-created quote through /buy (see e2e-stack/docs/test-data.md).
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

  /**
   * The e2e API runs with the product switch `realUnit` off (ENVIRONMENT=loc, like dev, stg and prd), so
   * RealUnitController and its GET /v1/realunit/admin/quotes are not mounted and answer 404. The detail screen of a
   * quote that exists in the database then shows its load error and offers no action, and the quote stays as it is.
   * This is the unavailable answer the RealUnit quotes entry of docs/test-architecture.md declares; it does not prove
   * that deactivating a quote works.
   */
  async function expectQuoteDetailUnavailable(page: Page, quoteId: number, jwt: string): Promise<void> {
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    let adminQuotes404 = 0;
    page.on('response', (response) => {
      if (response.status() === 404 && new URL(response.url()).pathname === '/v1/realunit/admin/quotes') {
        adminQuotes404 += 1;
      }
    });

    await openScreen(page, `/realunit/quotes/${quoteId}`, jwt);

    await expect(page.getByText('Failed to load quote details.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Deactivate Quote' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Confirm Payment Received' })).toHaveCount(0);
    expect(adminQuotes404, 'GET admin/quotes answered 404').toBeGreaterThan(0);

    const row = await queryOne<{ status: string; deactivatedAt: string | Date | null }>(
      `SELECT status, "deactivatedAt" FROM transaction_request WHERE id = $1`,
      [quoteId],
    );
    expect(row).toEqual({ status: 'WaitingForPayment', deactivatedAt: null });

    assertNoErrors(pageErrors, consoleErrors);
  }

  test('RealUnit sees the load error and no action for a seeded quote while admin/quotes is not mounted', async ({
    page,
  }) => {
    const quoteId = await seedWaitingForPaymentBuyQuote();
    const { jwt } = await loginAs('RealUnit');

    await expectQuoteDetailUnavailable(page, quoteId, jwt);
  });

  test('Support reaches the quote detail and sees the load error while admin/quotes is not mounted', async ({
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

    // useRealunitQuotesGuard lets Support in (unlike useRealunitGuard), so the screen stays on the quote's path.
    await expectQuoteDetailUnavailable(page, quoteId, jwt);
    expect(normPath(new URL(page.url()).pathname)).toBe(`/realunit/quotes/${quoteId}`);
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
    const { jwt } = await loginAs('RealUnit');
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
    const { jwt } = await loginAs('RealUnit');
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
    const { jwt } = await loginAs('RealUnit');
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

    const { jwt } = await loginAs('RealUnit');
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
    const { jwt } = await loginAs('RealUnit');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const path = `/realunit/support/issue/${IMPLAUSIBLE_ID}`;

    await openScreen(page, path, jwt);

    // getIssueData fails → setLoadError → ErrorHint (error-hint.tsx fixed sentence + raw message).
    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.'),
    ).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The screen reads the name-check batch on open (GET /v1/realunit/compliance/name-check). With `realUnit` off in the
  // e2e API that controller is not mounted, so the GET answers 404: the screen keeps its search UI and the empty copy,
  // shows the error hint and keeps "Screen all" disabled (no batch state). This is the unavailable answer the RealUnit
  // compliance entry of docs/test-architecture.md declares; it does not prove the search, the list or the screening.
  test('/realunit/compliance list keeps its search UI and shows the error hint while the API is not mounted', async ({
    page,
  }) => {
    const { jwt } = await loginAs('RealUnit');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    let nameCheck404 = 0;
    page.on('response', (response) => {
      if (response.status() === 404 && new URL(response.url()).pathname === '/v1/realunit/compliance/name-check') {
        nameCheck404 += 1;
      }
    });

    await openScreen(page, '/realunit/compliance', jwt);

    await expect(page.getByPlaceholder('Search by ID, email, phone or name...')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Search' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Load all customers' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Screen all' })).toBeDisabled();
    await expect(page.getByText('No customers loaded. Search for a name or load all customers.')).toBeVisible();
    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.'),
    ).toBeVisible();
    expect(nameCheck404, 'GET compliance/name-check answered 404').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('/realunit/compliance/user/:id with implausible id shows clean ErrorHint', async ({ page }) => {
    const { jwt } = await loginAs('RealUnit');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const path = `/realunit/compliance/user/${IMPLAUSIBLE_ID}`;

    await openScreen(page, path, jwt);

    await expect(
      page.getByText('Something went wrong. Please try again. If the issue persists please reach out to our support.'),
    ).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });
});
