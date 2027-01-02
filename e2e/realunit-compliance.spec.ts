import { test, expect, Page, Route } from './visual/fixtures';
import { withStaffCapabilities } from './helpers/staff-capabilities';
import { realunitStaffCapabilities } from './visual/realunit-staff';

/**
 * E2E Visual Regression Tests: RealUnit staff Compliance dashboards
 *
 * Routes:
 *   - /realunit/compliance             (customer search + Dilisense screen actions)
 *   - /realunit/compliance/user/:id    (reduced dossier — long vertical page)
 *
 * Auth is a synthetic Admin JWT. Feature data and staff bootstrap GETs are MOCKED, so the suite
 * does not need a live API. A green run does not prove production auth or that the API returns
 * these customer fields.
 *
 * Feature data is MOCKED with synthetic fixtures via page.route(...), so the baselines are deterministic AND contain
 * NO real production data.
 *
 * The search screen has NO URL query support (unlike DFX /compliance): the query lives in a controlled input, so the
 * test fills the input and presses Enter (the screen's onKeyDown handler runs handleSearch).
 *
 * Intercepted endpoints (base `/v1/` is prepended by useApi):
 *   - GET  realunit/compliance/customers[?key=...] (on-demand load via Load all or keyed Search → RealUnitCustomerListDto[])
 *   - GET  realunit/compliance/customers/export     (only the refusal case: a synthetic 400)
 *   - GET  realunit/compliance/customers/:id        (dossier → RealUnitCustomerDetailDto)
 *   - PUT  realunit/compliance/customers/:id/insider (mark / unmark insider)
 *   - GET  realunit/compliance/name-check           (batch status)
 *   - POST realunit/compliance/name-check           (start batch)
 *   - POST realunit/compliance/customers/:id/name-check
 *
 * Synthetic fixtures: fake ids (7100+), fixed ISO dates, fake names/emails/IBANs — no production data.
 */

// The app counts a user only for the account of its session (src/contexts/session-user.context.tsx).
const STAFF_ACCOUNT = 1;

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: STAFF_ACCOUNT,
    user: 1,
    role: 'Admin',
    hardwareKey: 1, // a proven staff session: the hardware-key gate lets it through
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

// Author marker the backend stamps on customer messages (mirrors CustomerAuthor in src/util/support-stats.ts).
const CUSTOMER_AUTHOR = 'Customer';

// Numeric id of the customer whose dossier is screenshotted.
const CUSTOMER_ID = 7101;

// ---------------------------------------------------------------------------
// Synthetic fixtures (mirror the RealUnit reduced-compliance DTOs from src/dto/realunit-compliance.dto.ts).
// This is the REDUCED tenant view: Dilisense last-check summary fields only — no DFX AML work products
// (no amlCheck/amlReason, no notes, no limitRequest, no recommendation graph).
// ---------------------------------------------------------------------------

interface RealUnitCustomerListDto {
  id: number;
  kycStatus: string;
  kycLevel?: string;
  accountType?: string;
  mail?: string;
  name?: string;
  // mirrors the real DTO field since the Balance column was added
  balance?: number;
  lastNameCheckDate?: string;
  lastNameCheckStatus?: 'NoMatch' | 'MatchWithoutBirthday' | 'MatchWithBirthday';
  lastNameCheckEvaluation?: 'Confirmed' | 'Ignored' | 'NotMatching' | 'Canceled';
  canScreen: boolean;
  realUnitInsider: boolean;
}

// ~4 synthetic search results (Bob is an empty-balance insider; 7104 has no name and is hidden by the empty filter).
const SEARCH_RESULTS: RealUnitCustomerListDto[] = [
  {
    id: 7101,
    kycStatus: 'Completed',
    kycLevel: '50',
    accountType: 'Organization',
    mail: 'ops@acme-example.com',
    name: 'ACME Example AG',
    balance: 1250,
    canScreen: true,
    realUnitInsider: false,
    lastNameCheckDate: '2024-06-15T12:00:00.000Z',
    lastNameCheckStatus: 'NoMatch',
  },
  {
    id: 7102,
    kycStatus: 'InProgress',
    kycLevel: '30',
    accountType: 'Personal',
    mail: 'alice@example.com',
    name: 'Alice Muster',
    balance: 30.5,
    canScreen: true,
    realUnitInsider: false,
    lastNameCheckDate: '2024-03-01T12:00:00.000Z',
    lastNameCheckStatus: 'MatchWithBirthday',
  },
  // Bob stays visible despite balance 0 because name/mail are set — documents the filter semantics
  {
    id: 7103,
    kycStatus: 'NA',
    kycLevel: '10',
    accountType: 'Personal',
    mail: 'bob@example.com',
    name: 'Bob Beispiel',
    balance: 0,
    canScreen: true,
    realUnitInsider: true,
    lastNameCheckDate: '2024-01-20T12:00:00.000Z',
    lastNameCheckStatus: 'MatchWithoutBirthday',
  },
  // unnamed empty-balance row — still in Load all when the default filters are All; search also returns it
  {
    id: 7104,
    kycStatus: 'NA',
    kycLevel: '0',
    balance: 0,
    canScreen: false,
    realUnitInsider: false,
  },
];

// One rich reduced dossier for CUSTOMER_ID (an organization account, so the Organization panel renders).
const DOSSIER = {
  id: CUSTOMER_ID,
  created: '2024-01-01T00:00:00.000Z',
  accountType: 'Organization',
  realUnitInsider: false,
  mail: 'ops@acme-example.com',
  firstname: 'Petra',
  surname: 'Prokura',
  verifiedName: 'Petra Prokura',
  street: 'Musterstrasse',
  houseNumber: '12',
  zip: '8000',
  location: 'Zürich',
  country: { name: 'Switzerland', symbol: 'CH' },
  nationality: { name: 'Switzerland', symbol: 'CH' },
  language: { name: 'German', symbol: 'DE' },
  birthday: '1985-06-15T00:00:00.000Z',
  phone: '+41 79 000 00 00',
  organization: {
    id: 9101,
    name: 'ACME Example AG',
    street: 'Bahnhofstrasse',
    houseNumber: '1',
    zip: '8001',
    location: 'Zürich',
    country: { name: 'Switzerland', symbol: 'CH' },
    legalEntity: 'AG',
    signatoryPower: 'Single',
    complexOrgStructure: false,
    allBeneficialOwnersName: 'Petra Prokura, Hans Halter',
    allBeneficialOwnersDomicile: 'Zürich, CH',
    accountOpenerAuthorization: 'Board resolution 2024-01, signed by the chairman',
  },

  // KYC / compliance status (no AML work products)
  kycStatus: 'Completed',
  kycLevel: '50',
  kycType: 'Business',
  highRisk: false,
  pep: false,

  // Customer-scoped slices (reduced)
  kycFiles: [
    { uid: 'file-7101-1', type: 'Identification', name: 'passport.pdf', created: '2024-01-02T00:00:00.000Z' },
    {
      uid: 'file-7101-2',
      type: 'AdditionalDocuments',
      name: 'commercial-register.pdf',
      created: '2024-01-03T00:00:00.000Z',
    },
  ],
  kycSteps: [
    {
      id: 7201,
      name: 'Contract',
      type: 'Contract',
      status: 'Completed',
      sequenceNumber: 1,
      created: '2024-01-02T00:00:00.000Z',
    },
    {
      id: 7202,
      name: 'Ident',
      type: 'Auto',
      status: 'Completed',
      sequenceNumber: 2,
      created: '2024-01-03T00:00:00.000Z',
    },
    {
      id: 7203,
      name: 'LegalEntity',
      type: 'Manual',
      status: 'InProgress',
      sequenceNumber: 3,
      created: '2024-01-04T00:00:00.000Z',
    },
  ],
  transactions: [
    {
      id: 7301,
      uid: 'TX-7301',
      buyCryptoId: 5301,
      type: 'Buy',
      sourceType: 'BuyCrypto',
      inputAmount: 10000,
      inputAsset: 'CHF',
      inputTxId: 'bank-ref-7301',
      outputAmount: 9.87,
      outputAsset: 'REALU',
      amountInChf: 10000,
      amountInEur: 10250,
      isCompleted: true,
      created: '2024-01-05T00:00:00.000Z',
    },
    {
      id: 7302,
      uid: 'TX-7302',
      buyFiatId: 5302,
      type: 'Sell',
      sourceType: 'BuyFiat',
      inputAmount: 5,
      inputAsset: 'REALU',
      outputAmount: 5050,
      outputAsset: 'CHF',
      amountInChf: 5050,
      chargebackDate: '2024-01-09T00:00:00.000Z',
      isCompleted: false,
      created: '2024-01-08T00:00:00.000Z',
    },
  ],
  bankDatas: [
    {
      id: 7401,
      iban: 'CH93 0076 2011 6238 5295 7',
      name: 'ACME Example AG',
      type: 'BankAccount',
      status: 'Active',
      approved: true,
      manualApproved: false,
      active: true,
      created: '2024-01-02T00:00:00.000Z',
    },
  ],
  addresses: [
    {
      id: 7901,
      address: '0xabc0000000000000000000000000000000000001',
      status: 'Active',
      created: '2024-01-02T00:00:00.000Z',
    },
  ],
  buyRoutes: [
    {
      id: 7501,
      iban: 'CH93 0076 2011 6238 5295 7',
      bankUsage: 'ABCD-EFGH-IJKL',
      assetName: 'REALU',
      blockchain: 'Ethereum',
      targetAddress: '0xabc0000000000000000000000000000000000001',
      volume: 25000,
      active: true,
      created: '2024-01-02T00:00:00.000Z',
    },
  ],
  sellRoutes: [
    {
      id: 7601,
      iban: 'CH93 0076 2011 6238 5295 7',
      fiatName: 'CHF',
      depositAddress: '0xdef0000000000000000000000000000000000002',
      depositBlockchains: ['Ethereum'],
      volume: 12000,
      active: true,
      created: '2024-01-02T00:00:00.000Z',
    },
  ],
  swapRoutes: [
    {
      id: 7701,
      assetName: 'REALU',
      blockchain: 'Ethereum',
      depositAddress: '0x1230000000000000000000000000000000000003',
      volume: 4000,
      annualVolume: 48000,
      active: false,
      created: '2024-01-06T00:00:00.000Z',
    },
  ],
  virtualIbans: [
    {
      id: 7801,
      iban: 'CH55 0483 5012 3456 7800 9',
      bban: '04835012345678009',
      currency: 'CHF',
      bank: 'Example Bank',
      status: 'Active',
      active: true,
      label: 'Primary',
      buyId: 7501,
      created: '2024-01-02T00:00:00.000Z',
    },
  ],
  supportIssues: [
    {
      id: 7901,
      uid: 'RU-7901-UID',
      type: 'TransactionIssue',
      state: 'Completed',
      reason: 'FundsNotReceived',
      name: 'Missing incoming transfer',
      clerk: 'Rita Clerk',
      department: 'Support',
      information: 'Customer reported a missing incoming transfer; resolved after bank reconciliation.',
      transaction: { id: 7301, uid: 'TX-7301', type: 'Buy', sourceType: 'BuyCrypto', amountInChf: 10000 },
      messages: [
        {
          author: CUSTOMER_AUTHOR,
          message: 'I sent 10000 CHF but do not see the tokens yet.',
          created: '2024-01-05T08:00:00.000Z',
        },
        {
          author: 'Rita Clerk',
          message: 'We located the payment, the tokens have now been credited.',
          created: '2024-01-05T11:00:00.000Z',
        },
      ],
    },
    {
      id: 7902,
      uid: 'RU-7902-UID',
      type: 'KycIssue',
      state: 'Pending',
      reason: 'DataRequest',
      name: 'Beneficial owner clarification',
      clerk: 'Tom Support',
      department: 'Compliance',
      information: 'Follow-up on the beneficial ownership declaration for the organization.',
      messages: [
        {
          author: CUSTOMER_AUTHOR,
          message: 'Please find the updated ownership declaration attached.',
          created: '2024-01-07T09:30:00.000Z',
        },
        {
          author: 'Tom Support',
          message: 'Thank you, we are reviewing the document.',
          created: '2024-01-07T14:15:00.000Z',
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Routing: named RealUnit compliance endpoints plus staff bootstrap GETs. Unmatched GET /v1/**
// returns [] and other unmatched /v1/** methods return {} so a synthetic JWT does not 401.
// The list endpoint is `.../customers?key=...`; the detail endpoint is `.../customers/:id` — match detail first.
// ---------------------------------------------------------------------------

const DETAIL_RE = /\/v1\/realunit\/compliance\/customers\/(\d+)(?:\?|$)/;
const SEARCH_RE = /\/v1\/realunit\/compliance\/customers(?:\?|$)/;
const INSIDER_RE = /\/v1\/realunit\/compliance\/customers\/\d+\/insider(?:\?|$)/;
const NAME_CHECK_BATCH_RE = /\/v1\/realunit\/compliance\/name-check(?:\?|$)/;
const NAME_CHECK_CUSTOMER_RE = /\/v1\/realunit\/compliance\/customers\/\d+\/name-check(?:\?|$)/;

const IDLE_BATCH = { status: 'Idle', total: 0, done: 0, failed: 0, skipped: 0 };
const RUNNING_BATCH = { status: 'Running', total: 3, done: 1, failed: 0, skipped: 1, startedBy: 1 };

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

/** Compliance mocks plus staff GETs so a synthetic JWT does not 401-clear the session. */
async function installComplianceRoutes(
  page: Page,
  batch: { status: string; total: number; done: number; failed: number; skipped: number } = IDLE_BATCH,
  dossier: typeof DOSSIER = DOSSIER,
): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const url = request.url();
    const path = new URL(url).pathname;

    if (NAME_CHECK_CUSTOMER_RE.test(url)) {
      return json(route, { id: CUSTOMER_ID, riskStatus: 'NoMatch', date: '2024-06-15T12:00:00.000Z' });
    }
    if (INSIDER_RE.test(url)) {
      const posted = request.postData() ? (request.postDataJSON() as { realUnitInsider?: boolean }) : undefined;
      return json(route, { ...dossier, realUnitInsider: posted?.realUnitInsider ?? dossier.realUnitInsider });
    }
    if (NAME_CHECK_BATCH_RE.test(url)) return json(route, batch);
    if (DETAIL_RE.test(url)) return json(route, dossier);
    if (SEARCH_RE.test(url)) return json(route, SEARCH_RESULTS);

    if (
      request.method() === 'GET' &&
      ['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)
    ) {
      return json(route, []);
    }

    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') {
      return json(route, null);
    }

    if (request.method() === 'GET') return json(route, []);
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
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
            accountId: STAFF_ACCOUNT,
            activeAddress: {
              address: '0x0000000000000000000000000000000000000001',
              wallet: 'DFX',
            },
            addresses: [],
            kyc: { level: 50, status: 'Completed' },
            language: { id: 1, name: 'English', symbol: 'EN' },
            capabilities: realunitStaffCapabilities('Admin'),
          },
          'Admin',
        ),
      );
    }

    await route.continue();
  });
}

test.describe('RealUnit Compliance dashboards - Visual Regression Tests', () => {
  const token = jwt();

  test('search screen renders customer results', async ({ page }) => {
    await installComplianceRoutes(page);

    await page.goto(`/realunit/compliance?session=${encodeURIComponent(token)}&lang=en`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);

    await expect(page.getByText('No customers loaded')).toBeVisible();
    await page.getByRole('button', { name: 'Load all customers' }).click();
    await expect(page.getByText('ACME Example AG')).toBeVisible();

    // the screen exposes only a controlled input (no ?search= URL support) — type a key and submit via Enter
    const input = page.locator('input').first();
    await expect(input).toBeVisible();
    await input.fill('example');
    // Enter must actually issue the keyed search request. Without this wait the assertions below would also pass on
    // the Load-all list alone (the mock serves the same fixture for both requests), so a broken onKeyDown →
    // handleSearch → loadCustomers(key) wiring would still go green.
    const keyedSearch = page.waitForRequest((req) => /\/realunit\/compliance\/customers\?key=example/.test(req.url()));
    await input.press('Enter');
    await keyedSearch;

    await expect(page.getByText('ACME Example AG')).toBeVisible();
    await expect(page.getByText('bob@example.com')).toBeVisible();
    await expect(page.getByRole('row', { name: /Bob Beispiel/ }).getByText('Yes', { exact: true })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Last Dilisense check' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Result' })).toBeVisible();
    await expect(page.getByText('No match')).toBeVisible();
    await expect(page.getByText('Match without Birthday')).toBeVisible();
    await expect(page.getByText('Match with Birthday (Open)')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Screen all' })).toBeVisible();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('realunit-compliance-01-search.png', {
      fullPage: true,
    });
  });

  test('customer export with a period ready to download', async ({ page }) => {
    await installComplianceRoutes(page);
    await page.goto(`/realunit/compliance?session=${encodeURIComponent(token)}&lang=en`);
    await page.getByLabel('From').fill('2026-12-01');
    await page.getByLabel('Until').fill('2026-12-31');
    await expect(page.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
    // loaded: the screening state answered, so "Screen all" is no longer dimmed
    await expect(page.getByRole('button', { name: 'Screen all' })).toBeEnabled();
    await expect(page).toHaveScreenshot('realunit-compliance-16-export-period.png', { fullPage: true });
  });

  // the screen of a build with the switch realunitCustomerExport off: the visual gate builds with test.json, so this
  // shot switches the panel off with the handbook flag of the screen, which exists only outside production builds and can
  // only switch off
  test('search screen without the customer export, as with the switch off', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxHandbookCustomerExportOff?: boolean }).__dfxHandbookCustomerExportOff = true;
    });
    await installComplianceRoutes(page);
    await page.goto(`/realunit/compliance?session=${encodeURIComponent(token)}&lang=en`);
    await expect(page.getByRole('button', { name: 'Screen all' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Download CSV' })).toHaveCount(0);
    await expect(page).toHaveScreenshot('realunit-compliance-18-export-off.png', { fullPage: true });
  });

  test('customer export shows the refusal of the API', async ({ page }) => {
    await installComplianceRoutes(page);
    await page.route(/\/realunit\/compliance\/customers\/export\?/, (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ statusCode: 400, message: 'From must not be after to' }),
      }),
    );
    await page.goto(`/realunit/compliance?session=${encodeURIComponent(token)}&lang=en`);
    await page.getByLabel('From').fill('2026-12-31');
    await page.getByLabel('Until').fill('2026-12-01');
    await expect(page.getByRole('button', { name: 'Screen all' })).toBeEnabled();
    await page.getByRole('button', { name: 'Download CSV' }).click();

    await expect(page.getByText('From must not be after to')).toBeVisible();
    await expect(page).toHaveScreenshot('realunit-compliance-17-export-refused.png', { fullPage: true });
  });

  test('Screen on a named row opens the Dilisense confirm dialog', async ({ page }) => {
    await installComplianceRoutes(page);

    await page.goto(`/realunit/compliance?session=${encodeURIComponent(token)}&lang=en`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);

    await page.getByRole('button', { name: 'Load all customers' }).click();
    await expect(page.getByText('ACME Example AG')).toBeVisible();
    await page.getByRole('button', { name: 'Screen', exact: true }).first().click();
    await expect(
      page.getByText('A Dilisense screening consumes provider quota and costs money – continue?'),
    ).toBeVisible();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('realunit-compliance-03-screen-confirm.png', {
      fullPage: true,
    });
  });

  test('Screen all opens the Dilisense confirm dialog', async ({ page }) => {
    await installComplianceRoutes(page);

    await page.goto(`/realunit/compliance?session=${encodeURIComponent(token)}&lang=en`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);

    await expect(page.getByRole('button', { name: 'Screen all' })).toBeVisible();
    await page.getByRole('button', { name: 'Screen all' }).click();
    await expect(page.getByText('Screening all named shareholders consumes Dilisense quota – continue?')).toBeVisible();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('realunit-compliance-04-screen-all-confirm.png', {
      fullPage: true,
    });
  });

  test('running batch disables Screen all and shows progress', async ({ page }) => {
    await installComplianceRoutes(page, RUNNING_BATCH);

    await page.goto(`/realunit/compliance?session=${encodeURIComponent(token)}&lang=en`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);

    await page.getByRole('button', { name: 'Load all customers' }).click();
    await expect(page.getByText('ACME Example AG')).toBeVisible();
    await expect(page.getByRole('button', { name: /Screening 1 \/ 3/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Screen', exact: true }).first()).toBeDisabled();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('realunit-compliance-05-batch-running.png', {
      fullPage: true,
    });
  });

  test('dossier screen renders the full reduced customer view', async ({ page }) => {
    await installComplianceRoutes(page);

    await page.goto(`/realunit/compliance/user/${CUSTOMER_ID}?session=${encodeURIComponent(token)}&lang=en`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);

    // top identity/org panels + a late (bottom) section confirm the long page fully rendered. Assertions use text
    // rendered exactly once on the page to avoid strict-mode collisions (e.g. "Organization" is both the org panel
    // title AND the identity "Account Type" value).
    await expect(page.getByText('Identity')).toBeVisible();
    await expect(page.getByText('Account Opener Authorization', { exact: false })).toBeVisible();
    // Wallet address from the Addresses table (Buy Routes keep the same hex as targetAddress but do not render it).
    await expect(page.getByText('0xabc0000000000000000000000000000000000001')).toBeVisible();
    await expect(page.getByText('Support Issues', { exact: false })).toBeVisible();
    await expect(page.getByText('Missing incoming transfer')).toBeVisible();

    await expect(page).toHaveScreenshot('realunit-compliance-02-dossier.png', {
      fullPage: true,
    });
  });

  test('Mark as insider opens the confirm dialog', async ({ page }) => {
    await installComplianceRoutes(page);

    await page.goto(`/realunit/compliance/user/${CUSTOMER_ID}?session=${encodeURIComponent(token)}&lang=en`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);

    await page.getByRole('button', { name: 'Mark as insider' }).click();
    await expect(
      page.getByText('Mark this shareholder as an insider? The 20 REALU referral prize will be withheld.'),
    ).toBeVisible();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('realunit-compliance-06-insider-confirm.png', {
      fullPage: true,
    });
  });

  test('marked-insider dossier shows Remove insider mark', async ({ page }) => {
    await installComplianceRoutes(page, IDLE_BATCH, { ...DOSSIER, realUnitInsider: true });

    await page.goto(`/realunit/compliance/user/${CUSTOMER_ID}?session=${encodeURIComponent(token)}&lang=en`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);

    await expect(page.getByRole('button', { name: 'Remove insider mark' })).toBeVisible();
    await expect(page.getByRole('row', { name: /Insider:\s*Yes/ })).toBeVisible();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('realunit-compliance-07-dossier-insider.png', {
      fullPage: true,
    });
  });
});
