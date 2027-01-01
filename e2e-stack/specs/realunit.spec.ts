/**
 * RealUnit area screens.
 *
 * Every RealUnit route opens through RealunitAccessGate on the capabilities the API returns in GET /v2/user
 * (realUnitStaffDashboard, realUnitQuotes for the quotes screens); the payment confirmation of a quote, the manual
 * prize of a relation and the transfer cost limits of the treasury follow canConfirmRealUnitPayment,
 * canGrantRealUnitManualPrize and canManageRealUnitTransferCostLimits. The app holds no role list or switch for them.
 * Every case here runs against the real answers of the e2e API; its service switch realUnitStaffRoleAccess is a
 * deploy-time setting and stays on, so the RealUnit role with that switch off is covered by the API's own tests, and the
 * denial in this app by the plain User, Support and Marketing cases below.
 *
 * The e2e API runs ENVIRONMENT=loc, where the product switch `realUnit` is off and the service switches
 * `realUnitStaffDashboard` and `realUnitStaffRoleAccess` must be on (DFXswiss/backend#6979): DFXswiss/backend mounts
 * the RealUnit account view, bank buy (with legal and client policy), receipt and customer referral controllers and
 * the staff controllers of the dashboard (admin quotes, transactions and holders, stats, support, compliance, the staff
 * referral controller, insiders, prize-wallet alerts, buy limit), but not RealUnitController (transfer, swap, pay, the
 * public holders and tokenInfo) or RealUnitTransferCostLimitController (the transfer cost limits), which answer 404.
 * The staff routes, reads and changes, serve DFX internal staff and the RealUnit role; confirm-payment, manual-prize and
 * payout retry refuse the RealUnit role with 403, and every staff route refuses a plain User with 403. See the RealUnit
 * entries of docs/test-architecture.md for what a green run does not prove.
 *
 * Subgraph-backed surfaces (admin holders / holder count / account history) answer 503 here, because the e2e API has
 * no RealUnit graph URL; Aktionariat price is mocked.
 */

import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import {
  apiGet,
  apiPost,
  apiPut,
  decryptPii,
  expect,
  gotoWithSession,
  loginAs,
  normPath,
  openScreen,
  queryOne,
  queryRows,
  required,
  test,
  TRANSACTIONS_PAUSED,
  withDb,
} from './fixtures';
import { cleanupCreatedData, createSupportIssue, createUser, trackRow } from './fixtures/factories';
import { testSwitch } from './fixtures/feature-switches';
import { followSecurityIssue, followSwitch } from './fixtures/follow-switch';
import { expectStaffPagesClosed } from './fixtures/staff-pages';
import { recordRequests } from './fixtures/switch-off';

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

// Staff reads the dashboard screens call; while realUnit is off, each answers DFX internal staff and, while the API's
// service switch realUnitStaffRoleAccess is on, the RealUnit role; a plain User is refused.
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
  'realunit/compliance/customers/export?from=2000-01-01&to=2000-01-01',
];

const IMPLAUSIBLE_ID = '999999999';
const NEVER_HELD_ADDRESS = '0x0000000000000000000000000000000000000001';
const ERROR_HINT = 'Something went wrong. Please try again. If the issue persists please reach out to our support.';
const LINE_503 = 'Failed to load resource: the server responded with a status of 503 (Service Unavailable)';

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

// The browser line of a 503 names no URL, so only as many such lines are dropped as 503 answers were counted.
function withoutCounted503(consoleErrors: string[], count: number): string[] {
  let remaining = count;
  return consoleErrors.filter((msg) => {
    if (msg === LINE_503 && remaining > 0) {
      remaining -= 1;
      return false;
    }
    return true;
  });
}

/**
 * Staff roles (Admin, Compliance, …) need KYC clearance before RoleGuard allows guarded APIs.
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

/**
 * The JWT of the RealUnit role with its staff KYC clearance: the API gates the RealUnit role like the other staff roles
 * (KycGatedRoles of DFXswiss/backend), so its staff routes answer it only once the clearance is synced. The clerk name
 * of its staff actions is then 'E2E RealUnit Clearance'.
 */
async function clearedRealUnitJwt(): Promise<string> {
  const { jwt, wallet } = await loginAs('RealUnit');
  const userRow = await queryOne<{ userDataId: number }>('SELECT "userDataId" FROM "user" WHERE address = $1', [
    wallet.address,
  ]);
  if (userRow?.userDataId == null) throw new Error(`RealUnit: no userDataId for RealUnit wallet ${wallet.address}`);
  await ensureStaffKycClearance(userRow.userDataId, 'RealUnit');
  return jwt;
}

const TRANSFER_COST_LIMIT = 'realunit/admin/transfer-cost-limit';

/**
 * Whether the API offers the session the transfer cost limits: canManageRealUnitTransferCostLimits of GET /v2/user, true
 * only with its switch realUnit on; an API without the field offers none. Records the answer on the case.
 */
async function followTransferCostLimits(jwt: string): Promise<boolean> {
  const user = await apiGet<{ capabilities?: { canManageRealUnitTransferCostLimits?: boolean } }>('user', {
    jwt,
    version: 'v2',
  });
  const isOffered = user.capabilities?.canManageRealUnitTransferCostLimits === true;
  test.info().annotations.push({
    type: 'switch',
    description: `api:canManageRealUnitTransferCostLimits=${isOffered ? 'on' : 'off'}`,
  });
  return isOffered;
}

/** Opens the navigation menu of the current page and returns it once an entry shows. */
async function openNavigationMenu(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Open menu' }).click();
  // The nav element itself has no size (its content is positioned), so the menu is open once an entry shows.
  const menu = page.locator('#dfx-navigation-menu');
  await expect(menu.getByRole('button', { name: 'Logout' })).toBeVisible();
  return menu;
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

  // Every RealUnit page is a staff page: each case is a function of the switch internalPages in the switch set of the run,
  // recorded on it. The API cases and the menu of a plain User hold in both positions.
  test.beforeEach(() => void followSwitch('internalPages'));

  // Route coverage (below) proves the FRONTEND guards react to the role claim they decode from the JWT; it says
  // nothing about the server. These calls prove the server's own RoleGuard: the staff reads answer Compliance and the
  // RealUnit role (its service switch realUnitStaffRoleAccess is on in the e2e API) and refuse a plain User with 403,
  // independently of whatever the frontend does.
  test('the RealUnit staff API answers Compliance and the RealUnit role and refuses a plain User', async () => {
    const jwts = {
      User: (await loginAs('User')).jwt,
      RealUnit: await clearedRealUnitJwt(),
      Compliance: (await loginAs('Compliance')).jwt,
    };
    const expected = { User: 403, RealUnit: 200, Compliance: 200 };

    for (const path of STAFF_READS) {
      for (const role of ['User', 'RealUnit', 'Compliance'] as const) {
        let status: number | undefined;
        await apiGet(path, { jwt: jwts[role], expectOk: false, onStatus: (s) => (status = s) });
        expect(status, `GET /v1/${path} as ${role}`).toBe(expected[role]);
      }
    }
  });

  // Support, Compliance and the RealUnit role may deactivate (the cases below); Marketing and a plain User may not, and
  // their refused request leaves neither a change nor an audit row.
  test('the API refuses a quote deactivation by Marketing and a plain User', async () => {
    const quoteId = await seedWaitingForPaymentBuyQuote();

    for (const role of ['User', 'Marketing'] as const) {
      const { jwt } = await loginAs(role);
      let status: number | undefined;
      await apiPut(`realunit/admin/quotes/${quoteId}/deactivate`, undefined, {
        jwt,
        expectOk: false,
        onStatus: (s) => (status = s),
      });
      expect(status, `PUT admin/quotes/:id/deactivate as ${role}`).toBe(403);
    }

    const row = await queryOne<{ deactivatedAt: string | Date | null }>(
      `SELECT "deactivatedAt" FROM transaction_request WHERE id = $1`,
      [quoteId],
    );
    expect(required(row, 'the seeded quote must still exist').deactivatedAt).toBeNull();
    expect(await quoteAuditRows(quoteId), 'a refused deactivation writes no audit row').toEqual([]);
  });

  // The real GET /v2/user of a plain User grants no RealUnit area: the menu offers no RealUnit entry. The menu hides the
  // entry while that answer loads too, so the check waits for the answer of this session first.
  test('plain User sees no RealUnit menu entry', async ({ page }) => {
    const { jwt } = await loginAs('User');
    const userAnswer = page.waitForResponse(
      (response) => response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/v2/user'),
    );

    await gotoWithSession(page, '/', jwt);
    expect((await userAnswer).status(), 'GET /v2/user of the plain User answered').toBe(200);
    const menu = await openNavigationMenu(page);
    await expect(menu.getByText('RealUnit', { exact: true })).toHaveCount(0);
  });

  // While the switch is off, these cases prove the pages closed in place of the ones below, which are then not declared,
  // never skipped.
  if (!testSwitch('internalPages')) {
    for (const route of REALUNIT_ROUTES) {
      test(`${route} is no page of the app while the switch internalPages is off`, async ({ page }) => {
        await expectStaffPagesClosed(page, 'Compliance', [concretePath(route)]);
      });
    }
    return;
  }

  test('plain User role is denied all RealUnit routes', async ({ page }) => {
    const { jwt } = await loginAs('User');

    for (const route of REALUNIT_ROUTES) {
      const target = concretePath(route);
      await gotoWithSession(page, target, jwt);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `User must be sent through the root from ${target}`,
          timeout: 15000,
        })
        .toBe(followSwitch('rootLoginRedirect') ? '/account' : '/');
    }
  });

  // A Compliance account outside the seeded clearance list (createUser, as in kyc.spec.ts): the real API admits its role
  // on the dashboard but holds it back for the staff KYC clearance (missingPrerequisite StaffKyc). The menu keeps the
  // entry, and the dashboard leads to the identification instead of showing the screen.
  test('a staff account without the staff KYC clearance is led from /realunit to /staff-kyc-required', async ({
    page,
  }) => {
    // createUser with a role signs in again after the role update and proves the staff session (fixtures/factories.ts),
    // so its jwt carries Compliance.
    const { jwt } = await createUser({ tag: 'realunit-no-clearance', role: 'Compliance', kycLevel: 0, language: 'EN' });

    await gotoWithSession(page, '/', jwt);
    const menu = await openNavigationMenu(page);
    await expect(menu.getByText('RealUnit', { exact: true })).toHaveCount(1);

    await gotoWithSession(page, '/realunit', jwt);
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'the dashboard leads to the identification',
        timeout: 20000,
      })
      .toBe('/staff-kyc-required');
    await expect(page.getByText('Identification required', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Pending Transactions' })).toHaveCount(0);
  });

  // The e2e API grants the RealUnit role its staff areas (its service switch realUnitStaffRoleAccess is on): the role
  // stays on every route, the menu offers the dashboard and the section tabs show.
  test('RealUnit role reaches every RealUnit route and the menu entry when the API grants the capabilities', async ({
    page,
  }) => {
    const jwt = await clearedRealUnitJwt();

    for (const route of REALUNIT_ROUTES) {
      const target = concretePath(route);
      await gotoWithSession(page, target, jwt);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), {
          message: `RealUnit must be admitted to ${target}`,
          timeout: 15000,
        })
        .toBe(normPath(target));
    }

    await openScreen(page, '/realunit', jwt);
    await expect(page.getByRole('link', { name: 'Pending Transactions' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Referrals' })).toBeVisible();

    const menu = await openNavigationMenu(page);
    await expect(menu.getByText('RealUnit', { exact: true })).toHaveCount(1);
  });

  // The public holder list and token info come from routes of RealUnitController, which the API mounts only with
  // realUnit on, so both answer 404 and the overview shows them as not available; the pending and received
  // transactions below still render.
  test('/realunit overview shows holders and token info as not available and the rest of the page', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let public404 = 0;
    page.on('response', (response) => {
      const { pathname } = new URL(response.url());
      if (response.status() === 404 && ['/v1/realunit/holders', '/v1/realunit/tokenInfo'].includes(pathname))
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

  // The staff referral and stats controllers are mounted: the promo list and the redemption table load (empty, or with
  // the relation the detail case below seeds). GET /v1/realunit/admin/stats/holders needs the RealUnit graph,
  // which the e2e API has no URL for, so it answers 503 and Insights shows its holder-count hint.
  test('Compliance opens treasury, promo codes, referrals and insights from the section nav', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let holderStats503 = 0;
    const referral200: string[] = [];
    page.on('response', (response) => {
      const { pathname } = new URL(response.url());
      if (response.status() === 503 && pathname === '/v1/realunit/admin/stats/holders') holderStats503 += 1;
      if (response.status() === 200 && pathname.startsWith('/v1/realunit/referral/')) referral200.push(pathname);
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
    const promoSearch = page.getByPlaceholder('Search name or guest account');
    await promoSearch.fill('no-such-redemption-e2e');
    await expect(page.getByText('No entries found')).toBeVisible();
    await expect(page.getByText(ERROR_HINT)).toHaveCount(0);
    expect(referral200, 'GET referral/promo and referral/admin/relations answered 200').toEqual(
      expect.arrayContaining(['/v1/realunit/referral/promo', '/v1/realunit/referral/admin/relations']),
    );

    await page.getByRole('link', { name: 'Referrals' }).click();
    await expect(page.getByRole('checkbox', { name: /Held for review only/ })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Credited only/ })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Show incomplete/ })).not.toBeChecked();
    await expect(page.getByPlaceholder('Search name or guest account')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Referrals' })).toHaveAttribute('aria-current', 'page');

    await page.getByRole('link', { name: 'Insights' }).click();
    await expect(page.getByRole('heading', { name: 'Price History' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Insights' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Failed to load holder count.')).toBeVisible();
    expect(holderStats503, 'GET admin/stats/holders answered 503').toBeGreaterThan(0);

    assertNoErrors(pageErrors, withoutCounted503(consoleErrors, holderStats503));
  });

  /**
   * SQL seed of a credited promo redemption of a RealUnit customer, with the completed REALU buy whose Aktionariat
   * payment reference the relation detail shows: the starting state of the relation detail case. The tenant marker,
   * the promo code, the binding and the buy are written directly, not created through the RealUnit app and a
   * settlement run (see e2e-stack/docs/test-data.md).
   */
  async function seedCreditedPromoRelation(reference: string, guestName: string): Promise<number> {
    const guest = await createUser({ tag: 'ru-relation' });
    await queryOne(`UPDATE user_data SET "serviceProviders" = 'RealUnit', "verifiedName" = $1 WHERE id = $2`, [
      guestName,
      guest.userDataId,
    ]);
    // Must match RealUnitService.getRealuAsset() in loc (Sepolia + Token), the asset the qualifying buy targets.
    const realu = await queryOne<{ id: number }>(
      `SELECT id FROM asset WHERE name = 'REALU' AND blockchain = 'Sepolia' AND type = 'Token' ORDER BY id ASC LIMIT 1`,
    );
    const realuId = required(realu?.id, 'seedCreditedPromoRelation: no loc REALU token on Sepolia in seed data');

    const suffix = `${Date.now().toString(36)}${guest.userId}`.toUpperCase();
    const promo = await queryOne<{ id: number }>(
      `INSERT INTO real_unit_promo_code (code, "minBuyRealu", "redemptionCap", "redemptionCount", "validFrom", "validUntil")
       VALUES ($1, 1, 1, 1, now() - interval '1 day', now() + interval '1 day')
       RETURNING id`,
      [`E2E${suffix}`.slice(0, 40)],
    );
    const promoId = required(promo?.id, 'seeded real_unit_promo_code must return an id');
    trackRow('real_unit_promo_code', promoId);

    const binding = await queryOne<{ id: number }>(
      `INSERT INTO real_unit_code_binding ("userId", kind, "promoCodeId", "consumedAt", credited)
       VALUES ($1, 'Promo', $2, now(), true)
       RETURNING id`,
      [guest.userId, promoId],
    );
    const bindingId = required(binding?.id, 'seeded real_unit_code_binding must return an id');
    trackRow('real_unit_code_binding', bindingId);

    const buy = await queryOne<{ id: number }>(
      `INSERT INTO transaction_request
         (type, "isComplete", "targetId", status, amount, "estimatedAmount", uid, "userId",
          "routeId", "sourceId", "sourcePaymentMethod", "targetPaymentMethod", "exchangeRate", rate, "isValid",
          "aktionariatResponse")
       VALUES ('Buy', true, $1, 'Completed', 100, 10, $2, $3,
               0, 0, 'Bank', 'Crypto', 1, 1, true, $4)
       RETURNING id`,
      [realuId, `RR${suffix}`.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20), guest.userId, JSON.stringify({ reference })],
    );
    trackRow('transaction_request', required(buy?.id, 'seeded transaction_request must return an id'));

    return bindingId;
  }

  /**
   * SQL seed of an uncredited promo redemption in a manual review state: the starting state of the review and manual
   * prize cases. `Pending` offers Approve and Reject, `Approved` the manual prize (realunit-referral-detail.screen.tsx).
   */
  async function seedUncreditedPromoRelation(reviewStatus: 'Pending' | 'Approved'): Promise<number> {
    const guest = await createUser({ tag: 'ru-review' });
    await queryOne(`UPDATE user_data SET "serviceProviders" = 'RealUnit' WHERE id = $1`, [guest.userDataId]);

    const suffix = `${Date.now().toString(36)}${guest.userId}`.toUpperCase();
    const promo = await queryOne<{ id: number }>(
      `INSERT INTO real_unit_promo_code (code, "minBuyRealu", "redemptionCap", "redemptionCount", "validFrom", "validUntil")
       VALUES ($1, 1, 1, 1, now() - interval '1 day', now() + interval '1 day')
       RETURNING id`,
      [`E2R${suffix}`.slice(0, 40)],
    );
    const promoId = required(promo?.id, 'seeded real_unit_promo_code must return an id');
    trackRow('real_unit_promo_code', promoId);

    const binding = await queryOne<{ id: number }>(
      `INSERT INTO real_unit_code_binding ("userId", kind, "promoCodeId", "consumedAt", credited, "reviewStatus")
       VALUES ($1, 'Promo', $2, now(), false, $3)
       RETURNING id`,
      [guest.userId, promoId, reviewStatus],
    );
    const bindingId = required(binding?.id, 'seeded real_unit_code_binding must return an id');
    trackRow('real_unit_code_binding', bindingId);
    return bindingId;
  }

  // The manual prize stays with Admin and Compliance: the screen offers it to Compliance and not to the RealUnit role,
  // which still approves a pending relation through the screen; the API refuses the RealUnit role's manual prize and
  // payout retry with 403 and leaves the relation unchanged.
  test('the RealUnit role reviews a relation but gets no manual prize, which Compliance keeps', async ({ page }) => {
    const approvedId = await seedUncreditedPromoRelation('Approved');
    const compliance = (await loginAs('Compliance')).jwt;
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, `/realunit/promo/${approvedId}`, compliance);
    await expect(page.getByRole('button', { name: 'Award manual prize' })).toBeVisible();

    const realUnit = await clearedRealUnitJwt();
    for (const [method, path] of [
      ['POST', `realunit/referral/admin/relations/${approvedId}/manual-prize`],
      ['PUT', `realunit/referral/admin/payouts/${IMPLAUSIBLE_ID}/retry`],
    ] as const) {
      let status: number | undefined;
      const options = { jwt: realUnit, expectOk: false, onStatus: (s: number) => (status = s) };
      if (method === 'POST') await apiPost(path, { reason: 'e2e refused' }, options);
      else await apiPut(path, undefined, options);
      expect(status, `${method} /v1/${path} as RealUnit`).toBe(403);
    }
    const untouched = await queryOne<{ credited: boolean; manualRewardedAt: string | Date | null }>(
      `SELECT credited, "manualRewardedAt" FROM real_unit_code_binding WHERE id = $1`,
      [approvedId],
    );
    expect(required(untouched, 'the seeded relation must still exist')).toEqual({
      credited: false,
      manualRewardedAt: null,
    });

    // The RealUnit role, which the e2e API admits (its service switch realUnitStaffRoleAccess; the app has no switch of
    // its own here and renders the API's capabilities): it opens the relation without the manual prize and approves a
    // pending one through the screen.
    await openScreen(page, `/realunit/promo/${approvedId}`, realUnit);
    await expect(page.getByRole('row').filter({ hasText: 'Credited' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Award manual prize' })).toHaveCount(0);

    const pendingId = await seedUncreditedPromoRelation('Pending');
    await openScreen(page, `/realunit/promo/${pendingId}`, realUnit);
    await expect(page.getByRole('button', { name: 'Reject' })).toBeVisible();
    const approved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/realunit/referral/admin/relations/${pendingId}/approve`,
    );
    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByPlaceholder('Enter a reason').fill('e2e review by RealUnit staff');
    await page.getByRole('button', { name: 'Approve' }).last().click();
    expect((await approved).status(), 'PUT relations/:id/approve as RealUnit answered 200').toBe(200);

    // Approved and uncredited now: the RealUnit role still gets no manual prize.
    await expect(page.getByRole('button', { name: 'Reject' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Award manual prize' })).toHaveCount(0);
    const row = required(
      await queryOne<{ reviewStatus: string; reviewedAt: string | Date | null }>(
        `SELECT "reviewStatus", "reviewedAt" FROM real_unit_code_binding WHERE id = $1`,
        [pendingId],
      ),
      'the seeded relation must still exist',
    );
    expect(row.reviewStatus).toBe('Approved');
    expect(row.reviewedAt, 'the review is stored').not.toBeNull();

    assertNoErrors(pageErrors, consoleErrors);
  });

  // GET /v1/realunit/referral/admin/relations/:id answers Compliance and the RealUnit role with one relation and its
  // payment reference, and refuses a plain User. The redemption list does not carry the reference: opening the row shows
  // it on the detail, and searching the list for it finds nothing. An id that names no relation shows "Relation not
  // found". This proves the read and the screens against the real API; the relation itself is seeded (see above).
  test('Compliance opens a credited promo redemption from the list and sees its payment reference only on the detail', async ({
    page,
  }) => {
    const reference = `REALU-E2E-${Date.now().toString(36).toUpperCase()}`;
    const guestName = `E2E Relation Guest ${Date.now().toString(36)}`;
    const relationId = await seedCreditedPromoRelation(reference, guestName);

    const jwts = {
      User: (await loginAs('User')).jwt,
      RealUnit: await clearedRealUnitJwt(),
      Compliance: (await loginAs('Compliance')).jwt,
    };
    for (const [role, expected] of [
      ['User', 403],
      ['RealUnit', 200],
      ['Compliance', 200],
    ] as const) {
      let status: number | undefined;
      await apiGet(`realunit/referral/admin/relations/${relationId}`, {
        jwt: jwts[role],
        expectOk: false,
        onStatus: (s) => (status = s),
      });
      expect(status, `GET /v1/realunit/referral/admin/relations/:id as ${role}`).toBe(expected);
    }
    const detail = await apiGet<{ id: number; qualifyingBuyReference?: string }>(
      `realunit/referral/admin/relations/${relationId}`,
      { jwt: jwts.Compliance },
    );
    expect(detail).toMatchObject({ id: relationId, qualifyingBuyReference: reference });
    const list = await apiGet<{ id: number }[]>('realunit/referral/admin/relations', { jwt: jwts.Compliance });
    const listed = list.find((relation) => relation.id === relationId);
    expect(listed, 'the seeded relation is in the staff list').toBeDefined();
    expect(listed).not.toHaveProperty('qualifyingBuyReference');

    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const detailReads: string[] = [];
    page.on('response', (response) => {
      const { pathname } = new URL(response.url());
      if (pathname.startsWith('/v1/realunit/referral/admin/relations/')) detailReads.push(pathname);
    });

    await openScreen(page, '/realunit/promo', jwts.Compliance);
    await expect(tableHeader(page, 'Remittance info')).toHaveCount(0);
    const search = page.getByPlaceholder('Search name or guest account');
    await search.fill(reference);
    await expect(page.getByText('No entries found')).toBeVisible();
    await search.fill(guestName);
    await page.getByText(guestName, { exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`/realunit/promo/${relationId}(\\?|$)`));
    const remittanceRow = page.getByRole('row').filter({ hasText: 'Remittance info' });
    await expect(remittanceRow).toContainText(reference);
    // Only this relation is read; a repeated read of it (the SDK call may be renewed during navigation) is no leak.
    expect([...new Set(detailReads)]).toEqual([`/v1/realunit/referral/admin/relations/${relationId}`]);

    await openScreen(page, `/realunit/promo/${IMPLAUSIBLE_ID}`, jwts.Compliance);
    await expect(page.getByText('Relation not found')).toBeVisible();
    await expect(page.getByText(ERROR_HINT)).toHaveCount(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The API serves GET /v1/realunit/referral/admin/payouts to Compliance. The payouts panel loads the list from it;
  // with no payout in the e2e database it shows the empty hint and keeps its CSV export disabled. It does not prove
  // the export itself.
  test('/realunit/treasury: payouts panel loads the payouts from admin/payouts', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let payouts200 = 0;
    page.on('response', (response) => {
      if (response.status() === 200 && new URL(response.url()).pathname === '/v1/realunit/referral/admin/payouts') {
        payouts200 += 1;
      }
    });

    await openScreen(page, '/realunit/treasury', jwt);
    const payouts = page.getByTestId('payouts-panel');
    await expect(payouts.getByRole('heading', { name: 'Prize payouts' })).toBeVisible();
    await expect(payouts.getByText('No prize payouts found').or(payouts.getByRole('table'))).toBeVisible();
    await expect(payouts.getByText(ERROR_HINT)).toHaveCount(0);
    expect(payouts200, 'GET admin/payouts answered 200').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The transfer cost limits come from RealUnitTransferCostLimitController, which the API mounts only with realUnit on.
  // The panel follows what the real API offers in GET /v2/user: not offered, both limits are not available, without a
  // form and without a request for them; offered, the form shows with the limits the API answers. Neither shows an error
  // hint. It does not prove saving the limits (the next case).
  test('/realunit/treasury: the panel of the transfer cost limits follows whether the API offers them', async ({
    page,
  }) => {
    const { jwt } = await loginAs('Compliance');
    const isServed = await followTransferCostLimits(jwt);
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    // Requests as they go out, so one that is still pending or was aborted counts as well.
    const requests: string[] = [];
    const answers: number[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === `/v1/${TRANSFER_COST_LIMIT}`) requests.push(request.method());
    });
    page.on('response', (response) => {
      if (new URL(response.url()).pathname === `/v1/${TRANSFER_COST_LIMIT}`) answers.push(response.status());
    });

    await openScreen(page, '/realunit/treasury', jwt);

    const panel = page.getByTestId('transfer-cost-limit-panel');
    await expect(panel.getByRole('heading', { name: 'Max ETH per transfer' })).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Max CHF per customer per month' })).toBeVisible();
    await expect(panel.getByText('Not available')).toHaveCount(isServed ? 0 : 2);
    await expect(panel.getByRole('textbox')).toHaveCount(isServed ? 2 : 0);
    await expect(panel.getByRole('button', { name: 'Save' })).toHaveCount(isServed ? 1 : 0);
    // An offered form opens its fields once the limits are answered; the distinct values count, a read may repeat.
    if (isServed) await expect(panel.getByRole('textbox').first()).toBeEnabled();
    await expect(panel.getByText(ERROR_HINT)).toHaveCount(0);
    expect([...new Set(requests)], 'the page asks for the limits only when they are offered').toEqual(
      isServed ? ['GET'] : [],
    );
    expect([...new Set(answers)], 'every read of the offered limits answered 200').toEqual(isServed ? [200] : []);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // Staff save both limits, typed with thousands separators, and read them back after a reload; the API holds the same
  // values. While the API does not offer the limits, followTransferCostLimits records that on the case, which ends there
  // (the case above shows the panel without them). Every save adds a row and the newest one counts
  // (realunit-transfer-cost-limit.service.ts of DFXswiss/backend), so removing the new rows restores the limits.
  test('/realunit/treasury: saved transfer cost limits are still there after a reload', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    if (!(await followTransferCostLimits(jwt))) return;
    const newest = await queryOne<{ id: number }>('SELECT max(id) AS id FROM real_unit_transfer_cost_limit');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    try {
      await openScreen(page, '/realunit/treasury', jwt);
      const panel = page.getByTestId('transfer-cost-limit-panel');
      const eth = panel.getByRole('textbox', { name: 'Max ETH per transfer' });
      const chf = panel.getByRole('textbox', { name: 'Max CHF per customer per month' });
      await expect(eth).toBeEnabled();
      await eth.fill('0.0375');
      await chf.fill("1'234.50");
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PUT' && new URL(response.url()).pathname === `/v1/${TRANSFER_COST_LIMIT}`,
      );
      await panel.getByRole('button', { name: 'Save' }).click();
      expect((await saved).status(), 'PUT admin/transfer-cost-limit answered 200').toBe(200);

      await openScreen(page, '/realunit/treasury', jwt);
      await expect(eth).toHaveValue('0.0375');
      await expect(chf).toHaveValue('1234.50');
      expect(await apiGet(TRANSFER_COST_LIMIT, { jwt })).toMatchObject({
        maxEthPerTransfer: '0.037500000000000000',
        maxChfPerCustomerMonth: '1234.50',
      });
    } finally {
      await queryRows('DELETE FROM real_unit_transfer_cost_limit WHERE id > $1', [newest?.id ?? 0]);
    }

    assertNoErrors(pageErrors, consoleErrors);
  });

  // GET /v1/realunit/admin/holders is mounted (RealUnitAdminController) but needs the RealUnit graph, which the e2e
  // API has no URL for, so it answers 503 and the screen shows the failure sentence.
  test('/realunit/holders shows the failure sentence while the RealUnit graph is not configured', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    let adminHolders503 = 0;
    page.on('response', (response) => {
      if (response.status() === 503 && new URL(response.url()).pathname === '/v1/realunit/admin/holders') {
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
    expect(adminHolders503, 'GET admin/holders answered 503').toBeGreaterThan(0);

    assertNoErrors(pageErrors, withoutCounted503(consoleErrors, adminHolders503));
  });

  // GET /v1/realunit/admin/quotes is a database read the API serves to Compliance: the list loads, empty or with a
  // quote another case seeded.
  test('/realunit/quotes list loads from admin/quotes', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    let adminQuotes200 = 0;
    page.on('response', (response) => {
      if (response.status() === 200 && new URL(response.url()).pathname === '/v1/realunit/admin/quotes') {
        adminQuotes200 += 1;
      }
    });

    await openScreen(page, '/realunit/quotes', jwt);

    await expect(page.getByRole('heading', { name: 'Pending Transactions' })).toBeVisible();
    await expect(tableHeader(page, 'Type')).toBeVisible();
    await expect(tableHeader(page, 'Amount')).toBeVisible();
    await expect(tableHeader(page, 'Address')).toBeVisible();
    await expect(tableHeader(page, 'Name')).toBeVisible();
    await expect(tableHeader(page, 'Created')).toBeVisible();

    // A quote's row or the row "No pending transactions found".
    await expect(page.locator('tbody tr').first()).toBeVisible();
    await expect(page.getByText('Failed to load pending transactions.')).toHaveCount(0);
    expect(adminQuotes200, 'GET admin/quotes answered 200').toBeGreaterThan(0);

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
   * SQL seed of transaction_request: the starting state of the quote detail cases, which prove the detail and the
   * deactivation against the real API. Not a customer-created quote through /buy (see
   * e2e-stack/docs/test-data.md).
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

  // The support log rows the API writes for a staff action on the quote (RealUnitStaffAuditService of DFXswiss/backend):
  // one `requested` row before the action and one with its outcome, on the quote's customer, with the clerk's verified
  // name: 'E2E Test Staff' from loginAs, or 'E2E <role> Clearance' when ensureStaffKycClearance ran after it. The API
  // stores support_log.message encrypted, so the rows are filtered after decryptPii, not in SQL.
  async function quoteAuditRows(quoteId: number): Promise<Array<{ message: string | null; clerk: string | null }>> {
    const rows = await queryRows<{ message: string | null; clerk: string | null }>(
      `SELECT l.message, l.clerk
         FROM support_log l
         JOIN "user" u ON u."userDataId" = l."userDataId"
         JOIN transaction_request t ON t."userId" = u.id
        WHERE t.id = $1 AND l.type = 'SupportLog'
        ORDER BY l.id`,
      [quoteId],
    );
    return rows
      .map((row) => ({ message: decryptPii(row.message), clerk: row.clerk }))
      .filter((row) => row.message?.startsWith(`RealUnit quote ${quoteId} `));
  }

  // Deactivates the quote on its detail screen: the API answers 200, the app goes back to the quotes list, the seeded
  // row holds the time of the deactivation and the support log names the clerk who requested it.
  async function expectDeactivated(page: Page, quoteId: number, clerk: string): Promise<void> {
    const deactivated = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === `/v1/realunit/admin/quotes/${quoteId}/deactivate`,
    );

    await page.getByRole('button', { name: 'Deactivate Quote' }).click();
    await expect(page.getByText('Are you sure you want to deactivate this quote?')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();

    expect((await deactivated).status(), 'PUT admin/quotes/:id/deactivate answered 200').toBe(200);
    await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/realunit/quotes');

    const row = required(
      await queryOne<{ status: string; deactivatedAt: string | Date | null }>(
        `SELECT status, "deactivatedAt" FROM transaction_request WHERE id = $1`,
        [quoteId],
      ),
      'the seeded quote must still exist',
    );
    expect(row.status).toBe('WaitingForPayment');
    expect(row.deactivatedAt, 'the deactivation is stored').not.toBeNull();

    expect(await quoteAuditRows(quoteId), 'the support log names the clerk of the deactivation').toEqual([
      { message: `RealUnit quote ${quoteId} deactivate requested`, clerk },
      { message: `RealUnit quote ${quoteId} deactivate accepted`, clerk },
    ]);
  }

  test('Compliance sees Deactivate and Confirm Payment on a seeded quote and deactivates it', async ({ page }) => {
    const quoteId = await seedWaitingForPaymentBuyQuote();
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, `/realunit/quotes/${quoteId}`, jwt);

    await expect(page.getByRole('button', { name: 'Deactivate Quote' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm Payment Received' })).toBeVisible();
    await expectDeactivated(page, quoteId, 'E2E Test Staff');

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('Support reaches the quote detail, sees Deactivate (not Confirm Payment) and deactivates it', async ({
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
    // the API grants Support the quotes (realUnitQuotes) but not the dashboard, so the screen stays on the quote's path.
    await openScreen(page, `/realunit/quotes/${quoteId}`, jwt);

    await expect(page.getByRole('button', { name: 'Deactivate Quote' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm Payment Received' })).toHaveCount(0);
    // ensureStaffKycClearance above replaced the verified name loginAs set.
    await expectDeactivated(page, quoteId, 'E2E Support Clearance');

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The payment confirmation stays with Admin and Compliance: the API refuses it to the RealUnit role without a change
  // or an audit row, and its GET /v2/user carries no canConfirmRealUnitPayment. The RealUnit role opens the quote,
  // sees Deactivate and not Confirm Payment, and deactivates the quote.
  test('the RealUnit role gets no payment confirmation and deactivates a quote', async ({ page }) => {
    const quoteId = await seedWaitingForPaymentBuyQuote();
    const jwt = await clearedRealUnitJwt();

    let status: number | undefined;
    await apiPut(`realunit/admin/quotes/${quoteId}/confirm-payment`, undefined, {
      jwt,
      expectOk: false,
      onStatus: (s) => (status = s),
    });
    expect(status, 'PUT admin/quotes/:id/confirm-payment as RealUnit').toBe(403);
    const row = required(
      await queryOne<{ status: string; deactivatedAt: string | Date | null }>(
        `SELECT status, "deactivatedAt" FROM transaction_request WHERE id = $1`,
        [quoteId],
      ),
      'the seeded quote must still exist',
    );
    expect(row).toEqual({ status: 'WaitingForPayment', deactivatedAt: null });
    expect(await quoteAuditRows(quoteId), 'a refused confirmation writes no audit row').toEqual([]);

    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    await openScreen(page, `/realunit/quotes/${quoteId}`, jwt);

    await expect(page.getByRole('button', { name: 'Deactivate Quote' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm Payment Received' })).toHaveCount(0);
    await expectDeactivated(page, quoteId, 'E2E RealUnit Clearance');

    assertNoErrors(pageErrors, consoleErrors);
  });

  test('Support is denied the RealUnit routes outside the quotes (no realUnitStaffDashboard)', async ({ page }) => {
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
          message: `Marketing must be sent through the root from ${target}`,
          timeout: 15000,
        })
        .toBe(followSwitch('rootLoginRedirect') ? '/account' : '/');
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
  // has no RealUnit graph URL, so GET /v1/realunit/account/:address and its /history answer 503. pageerror stays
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

    assertNoErrors(pageErrors, withoutCounted503(consoleErrors, account503));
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

  // A RealUnit customer (the `RealUnit` service provider on the account, the API's scope of the RealUnit support list)
  // opens a ticket as the RealUnit app does (X-Client `realunit-app`). The non-empty list shows it without the App
  // column of the DFX dashboard: the RealUnit support screen does not show that column, whatever source a ticket has.
  test('/realunit/support lists a RealUnit ticket without the App column', async ({ page }) => {
    const customer = await createUser({ tag: 'ru-support-source' });
    await queryOne(`UPDATE user_data SET "serviceProviders" = 'RealUnit' WHERE id = $1`, [customer.userDataId]);
    const name = `E2E RealUnit list ticket ${customer.userDataId}`;
    await createSupportIssue(customer.jwt, { type: 'GenericIssue', name, client: 'realunit-app' });

    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);

    await openScreen(page, '/realunit/support', jwt);
    await page.getByPlaceholder('Search by ID, UID, name, clerk, message...').fill(name);

    const row = page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    await expect(row).toBeVisible({ timeout: 15000 });
    // The header row holds exactly the columns this screen shows, without App, and the ticket's row has one cell for
    // each. The text of a cell cannot tell an App cell here: the API also names the clerk of such a ticket `RealUnit`.
    const columns = ['Type', 'Name', 'Clerk', 'State', 'Msgs', 'Last Msg'];
    await expect(page.locator('thead th')).toHaveText(columns);
    await expect(row.getByRole('cell')).toHaveCount(columns.length);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The filter offers the ticket type SecurityIssue exactly when the API signals it.
  test('/realunit/support filters by SecurityIssue exactly when the API signals the type', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const isOffered = await followSecurityIssue(jwt);
    const customer = await createUser({ tag: 'ru-support-security' });
    await queryOne(`UPDATE user_data SET "serviceProviders" = 'RealUnit' WHERE id = $1`, [customer.userDataId]);
    const otherName = `E2E RealUnit other ticket ${customer.userDataId}`;
    await createSupportIssue(customer.jwt, { type: 'GenericIssue', name: otherName, client: 'realunit-app' });

    await openScreen(page, '/realunit/support', jwt);
    await expect(page.getByText(otherName, { exact: true })).toBeVisible({ timeout: 15000 });
    const typeSelect = page.locator('select').filter({ has: page.locator('option[value="GenericIssue"]') });
    await expect(typeSelect.locator('option[value="SecurityIssue"]')).toHaveCount(isOffered ? 1 : 0);
    if (!isOffered) return;

    const name = `E2E RealUnit security ticket ${customer.userDataId}`;
    await createSupportIssue(customer.jwt, { type: 'SecurityIssue', name, client: 'realunit-app' });
    await typeSelect.selectOption({ label: 'Security' });
    await expect(page.getByText(name, { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(otherName, { exact: true })).toHaveCount(0);
  });

  test('/realunit/support/issue/:id with implausible id shows clean ErrorHint', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const path = `/realunit/support/issue/${IMPLAUSIBLE_ID}`;

    await openScreen(page, path, jwt);

    // getIssueData fails → setLoadError → ErrorHint (error-hint.tsx fixed sentence + raw message).
    await expect(page.getByText(ERROR_HINT)).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The screen reads the name-check batch on open (GET /v1/realunit/compliance/name-check), a staff read the API serves
  // to Compliance: the screen shows its search UI and the empty copy without an error hint. It does not prove the
  // search, the list or the screening.
  test('/realunit/compliance list shows its search UI and loads the name-check state', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    let nameCheck200 = 0;
    page.on('response', (response) => {
      if (response.status() === 200 && new URL(response.url()).pathname === '/v1/realunit/compliance/name-check') {
        nameCheck200 += 1;
      }
    });

    await openScreen(page, '/realunit/compliance', jwt);

    await expect(page.getByPlaceholder('Search by ID, email, phone or name...')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Search' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Load all customers' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Screen all' })).toBeVisible();
    await expect(page.getByText('No customers loaded. Search for a name or load all customers.')).toBeVisible();
    await expect(page.getByText(ERROR_HINT)).toHaveCount(0);
    expect(nameCheck200, 'GET compliance/name-check answered 200').toBeGreaterThan(0);

    assertNoErrors(pageErrors, consoleErrors);
  });

  /**
   * SQL seed: a customer with one completed REALU buy that RealUnit completed at `completedAt`; by default a RealUnit
   * customer (the `RealUnit` service provider on the account, which is the API's export scope), with `realUnit` false
   * a customer without it. Not a buy through the app: the settlement that completes it runs outside this stack (see
   * e2e-stack/docs/test-data.md).
   */
  async function seedRealUnitBuyer(tag: string, completedAt: string, realUnit = true): Promise<{ mail: string }> {
    const customer = await createUser({ tag });
    if (realUnit) {
      await queryOne(`UPDATE user_data SET "serviceProviders" = 'RealUnit' WHERE id = $1`, [customer.userDataId]);
    }
    const realu = await queryOne<{ id: number }>(
      `SELECT id FROM asset WHERE name = 'REALU' AND blockchain = 'Sepolia' AND type = 'Token' ORDER BY id ASC LIMIT 1`,
    );
    const uid = `RX${Date.now().toString(36)}${customer.userId}`.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20);
    const row = await queryOne<{ id: number }>(
      `INSERT INTO transaction_request
         (type, "isComplete", "targetId", status, amount, "estimatedAmount", uid, "userId", "completedAt",
          "routeId", "sourceId", "sourcePaymentMethod", "targetPaymentMethod", "exchangeRate", rate, "isValid")
       VALUES ('Buy', true, $1, 'Completed', 100, 10, $2, $3, $4,
               0, 0, 'Bank', 'Crypto', 1, 1, true)
       RETURNING id`,
      [required(realu?.id, 'loc REALU token on Sepolia'), uid, customer.userId, completedAt],
    );
    trackRow('transaction_request', required(row?.id, 'seeded transaction_request must return an id'));
    return { mail: required(customer.mail, 'createUser sets a mail') };
  }

  /**
   * The switch realunitCustomerExport in the set of the run (fixtures/follow-switch.ts). While it is off the open
   * /realunit/compliance shows no customer export panel and sends no request to the export route. Returns whether the
   * case goes on with the function.
   */
  async function customerExportOn(page: Page, exportRequests: string[]): Promise<boolean> {
    if (followSwitch('realunitCustomerExport')) return true;
    // The compliance page itself is open: its customer search shows.
    await expect(page.getByPlaceholder('Search by ID, email, phone or name...')).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', { name: 'Download CSV' })).toHaveCount(0);
    await expect(page.getByLabel('From')).toHaveCount(0);
    await expect(page.getByLabel('Until')).toHaveCount(0);
    expect(exportRequests, 'requests to the customer export').toEqual([]);
    return false;
  }

  // The customer export against the real API: Compliance downloads the CSV of a period. A RealUnit customer whose
  // first REALU purchase falls in the period is in the file with that day, one whose purchase is after it is not, a
  // customer without the RealUnit service provider is not although the purchase falls in the period, and the API
  // records the export with its period and the clerk.
  test('/realunit/compliance downloads the customer export of a period', async ({ page }) => {
    const inside = await seedRealUnitBuyer('ru-export-in', '2001-02-03T10:00:00Z');
    const outside = await seedRealUnitBuyer('ru-export-out', '2001-03-01T10:00:00Z');
    const notRealUnit = await seedRealUnitBuyer('ru-export-other', '2001-02-04T10:00:00Z', false);
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const exportRequests = recordRequests(page, ['/v1/realunit/compliance/customers/export']);

    await openScreen(page, '/realunit/compliance', jwt);
    if (!(await customerExportOn(page, exportRequests))) return;
    await page.getByLabel('From').fill('2001-02-01');
    await page.getByLabel('Until').fill('2001-02-28');

    const answered = page.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith('/v1/realunit/compliance/customers/export'),
    );
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click();

    expect((await answered).status(), 'GET compliance/customers/export answered 200').toBe(200);
    const file = await download;
    // the name of the API's Content-Disposition, which reaches the browser through front-api; the app's own fallback
    // name is RealUnit_customers.csv
    expect(file.suggestedFilename()).toBe('RealUnit_customers_2001-02-01_2001-02-28.csv');
    const lines = (await readFile(required(await file.path(), 'download path'), 'utf8')).split('\r\n');
    expect(lines[0]).toBe(
      'E-Mail-Adresse,Vorname,Nachname,Telefon,Strasse und Hausnummer,PLZ,Ort,Wohnsitzland,Datum Erstkauf,' +
        'Promo-Code,Lifecycle-Phase,Zielgruppe,Beteiligungs-Typ,Import Quelle',
    );
    const row = lines.find((line) => line.startsWith(`${inside.mail},`));
    expect(row?.split(',')[8], 'the first purchase day of the customer in the period').toBe('2001-02-03');
    expect(lines.some((line) => line.startsWith(`${outside.mail},`))).toBe(false);
    expect(
      lines.some((line) => line.startsWith(`${notRealUnit.mail},`)),
      'a customer without the RealUnit service provider is not in the export',
    ).toBe(false);
    await expect(page.getByText(ERROR_HINT)).toHaveCount(0);

    // the staff audit rows of the export (RealUnitStaffAuditService.run): no customer, the period, the clerk
    const audit = (
      await queryRows<{ message: string | null; clerk: string | null }>(
        `SELECT message, clerk FROM support_log WHERE type = 'SupportLog' AND "userDataId" IS NULL ORDER BY id`,
      )
    )
      .map((r) => ({ message: decryptPii(r.message), clerk: r.clerk }))
      .filter((r) => r.message?.startsWith('RealUnit customer export 2001-02-01 to 2001-02-28 '));
    expect(audit.slice(-2), 'the support log names the period and the verified name of the clerk').toEqual([
      { message: 'RealUnit customer export 2001-02-01 to 2001-02-28 requested', clerk: 'E2E Test Staff' },
      { message: 'RealUnit customer export 2001-02-01 to 2001-02-28 accepted', clerk: 'E2E Test Staff' },
    ]);

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The refusal of the real API: a period that ends before it starts answers 400, and the panel shows its sentence.
  test('/realunit/compliance shows the refusal of the customer export', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const exportRequests = recordRequests(page, ['/v1/realunit/compliance/customers/export']);

    await openScreen(page, '/realunit/compliance', jwt);
    if (!(await customerExportOn(page, exportRequests))) return;
    await page.getByLabel('From').fill('2000-01-31');
    await page.getByLabel('Until').fill('2000-01-01');

    const answered = page.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith('/v1/realunit/compliance/customers/export'),
    );
    await page.getByRole('button', { name: 'Download CSV' }).click();

    expect((await answered).status(), 'GET compliance/customers/export answered 400').toBe(400);
    await expect(page.getByText('From must not be after to')).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });

  // The export paused on purpose: the API's runtime switch (setting `disabledProcess`, reloaded every 30 s) lists
  // RealUnitCustomerExport, as on staging and production, so the panel shows the paused answer of the real API.
  test('/realunit/compliance shows the paused customer export', async ({ page }) => {
    test.setTimeout(300_000); // two waits of up to 120 s for the process map below
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    if (!followSwitch('realunitCustomerExport')) {
      // The panel is not there to show the paused answer: the proof of the off position is the case above.
      const exportRequests = recordRequests(page, ['/v1/realunit/compliance/customers/export']);
      await openScreen(page, '/realunit/compliance', jwt);
      expect(await customerExportOn(page, exportRequests)).toBe(false);
      return;
    }
    const exportStatus = async (): Promise<number> => {
      let status = 0;
      await apiGet('realunit/compliance/customers/export?from=2000-01-01&to=2000-01-01', {
        jwt,
        expectOk: false,
        onStatus: (s) => (status = s),
      });
      return status;
    };
    const before = await queryOne<{ value: string }>(`SELECT value FROM setting WHERE key = 'disabledProcess'`);

    // the processes the setting lists already (scripts/up.sh) stay off
    await withDb((client) =>
      client.query(
        `INSERT INTO setting (key, value) VALUES ('disabledProcess', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify([...((before ? JSON.parse(before.value) : []) as string[]), 'RealUnitCustomerExport'])],
      ),
    );
    try {
      await expect.poll(exportStatus, { timeout: 120000, intervals: [2500] }).toBe(503);

      await openScreen(page, '/realunit/compliance', jwt);
      await page.getByLabel('From').fill('2000-01-01');
      await page.getByLabel('Until').fill('2000-01-31');
      const answered = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/v1/realunit/compliance/customers/export'),
      );
      await page.getByRole('button', { name: 'Download CSV' }).click();

      const answer = await answered;
      expect(answer.status(), 'GET compliance/customers/export answered 503').toBe(503);
      const body = (await answer.json()) as { code?: string; message?: string };
      expect(body.code).toBe(TRANSACTIONS_PAUSED);
      await expect(page.getByText(required(body.message, 'the paused answer carries a message'))).toBeVisible();
      // the clerk can try again once the export is back
      await expect(page.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
    } finally {
      await withDb((client) =>
        before
          ? client.query(`UPDATE setting SET value = $1 WHERE key = 'disabledProcess'`, [before.value])
          : client.query(`DELETE FROM setting WHERE key = 'disabledProcess'`),
      );
      await expect.poll(exportStatus, { timeout: 120000, intervals: [2500] }).toBe(200);
    }

    // the one 503 of the download leaves its browser line
    assertNoErrors(pageErrors, withoutCounted503(consoleErrors, 1));
  });

  test('/realunit/compliance/user/:id with implausible id shows clean ErrorHint', async ({ page }) => {
    const { jwt } = await loginAs('Compliance');
    const { pageErrors, consoleErrors } = attachErrorListeners(page);
    const path = `/realunit/compliance/user/${IMPLAUSIBLE_ID}`;

    await openScreen(page, path, jwt);

    await expect(page.getByText(ERROR_HINT)).toBeVisible();

    assertNoErrors(pageErrors, consoleErrors);
  });
});
