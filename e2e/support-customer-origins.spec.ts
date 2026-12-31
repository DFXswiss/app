import { test, expect, Page, Route } from './visual/fixtures';
import { withStaffCapabilities } from './helpers/staff-capabilities';

/**
 * Visual regression: the wallets and referrers a customer came through, on the ticket list and on the ticket.
 *
 * Routes: /support/dashboard/all and /support/dashboard/issue/:id
 * The session is a locally built JWT and every API response is mocked with invented names, so the baselines do not
 * depend on a running API.
 */

const ISSUE_ID = 7301;
const STAFF_ROLE = 'Admin';
const NOW = '2024-01-04T12:00:00.000Z';

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function staffSession(): string {
  const header = b64url({ alg: 'none', typ: 'JWT' });
  const payload = b64url({ account: 8001, exp: 2000000000, role: STAFF_ROLE, hardwareKey: 1 });
  return `${header}.${payload}.xx`;
}

const ENGLISH = { id: 1, name: 'English', foreignName: 'English', symbol: 'EN', enable: true };

const STAFF_USER = withStaffCapabilities(
  { accountId: 8001, mail: 'rita@example.com', addresses: [], language: ENGLISH, kyc: { level: 50 } },
  STAFF_ROLE,
);

const WAIT_TIERS = [
  { key: 'New', minHours: 1 / 3600, maxHours: 12, escalation: false },
  { key: '12h', minHours: 12, escalation: false },
  { key: '24h', minHours: 24, escalation: true },
];

function listedIssue(id: number, name: string, created: string, customerOrigins?: string[]): object {
  return {
    id,
    uid: `SI-${id}-UID`,
    type: 'TransactionIssue',
    reason: 'FundsNotReceived',
    state: 'Pending',
    name,
    clerk: 'Rita Clerk',
    department: 'Support',
    source: 'DFX',
    created,
    messageCount: 1,
    lastMessageDate: created,
    lastMessageAuthor: 'Customer',
    needsReply: true,
    unassigned: false,
    customerWaitingSince: created,
    waitTiers: ['New'],
    escalated: false,
    customerOrigins,
  };
}

const LONG_NAME = 'Wallet with a very long display name';
const FOUR_ORIGINS = ['Orchid Wallet', 'Tulip', 'Acacia', 'Birch'];

const ISSUES = [
  listedIssue(ISSUE_ID, 'Alice Muster', '2024-01-04T11:00:00.000Z', FOUR_ORIGINS),
  listedIssue(7302, 'Bob Beispiel', '2024-01-04T10:00:00.000Z'),
  listedIssue(7303, 'Carla Test', '2024-01-04T09:00:00.000Z', ['Tulip']),
  listedIssue(7304, 'Dieter Demo', '2024-01-04T08:00:00.000Z', ['Orchid Wallet', LONG_NAME]),
];

const ISSUE_DATA = {
  id: ISSUE_ID,
  created: '2024-01-04T11:00:00.000Z',
  uid: `SI-${ISSUE_ID}-UID`,
  type: 'TransactionIssue',
  department: 'Support',
  reason: 'FundsNotReceived',
  state: 'Pending',
  name: 'Alice Muster',
  clerk: 'Rita Clerk',
  account: {
    id: 8002,
    status: 'Active',
    verifiedName: 'Alice Muster',
    completeName: 'Alice Muster',
    accountType: 'Personal',
    kycLevel: '50',
    depositLimit: 100000,
    annualVolume: 25000,
    kycHash: 'a1b2c3d4e5',
    country: { name: 'Switzerland' },
    language: { name: 'English', symbol: 'EN' },
    customerOrigins: FOUR_ORIGINS,
  },
};

const EMPTY_LISTS = ['/v1/asset', '/v1/country', '/v1/fiat', '/v1/bankAccount'];

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

function answer(url: URL): unknown {
  switch (url.pathname) {
    case '/v1/support/issue/list': {
      const data = url.searchParams.get('type') === 'LimitRequest' ? [] : ISSUES;
      return { data, total: data.length, waitTiers: WAIT_TIERS };
    }
    case '/v1/support/issue/counts':
      return { OnHold: 0, Canceled: 0, Completed: 0 };
    case '/v1/support/issue/activity':
      return { count: 0 };
    case '/v1/support/issue/clerks':
      return ['Rita Clerk', 'Tom Support'];
    case '/v1/support/issue/clerk':
      return { clerk: 'Rita Clerk' };
    case `/v1/support/issue/${ISSUE_ID}/data`:
      return ISSUE_DATA;
    case `/v1/support/issue/SI-${ISSUE_ID}-UID`:
      return { messages: [] };
    case '/v1/language':
      return [ENGLISH];
    case '/v1/setting/infoBanner':
      return null;
    default:
      return EMPTY_LISTS.includes(url.pathname) ? [] : {};
  }
}

async function openPage(page: Page, path: string): Promise<void> {
  await page.clock.setFixedTime(new Date(NOW));
  await page.route('**/v1/**', (route) => json(route, answer(new URL(route.request().url()))));
  await page.route('**/v2/**', (route) => json(route, STAFF_USER));
  await page.goto(`${path}?session=${staffSession()}`);
}

test.describe('Staff tickets — origin of the customer', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'en-US' });

  for (const { theme, dark, image } of [
    { theme: 'light', dark: false, image: 'support-customer-origins-01-list.png' },
    { theme: 'dark', dark: true, image: 'support-customer-origins-02-list-dark.png' },
  ]) {
    test(`the ticket list shows at most two origins below the name, ${theme} theme`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('dfx.srv.darkMode', value), String(dark));
      await openPage(page, '/support/dashboard/all');

      const origins = page.getByRole('img', { name: /^Origin: / });
      await expect(origins).toHaveCount(3);
      await expect(page.getByRole('img', { name: `Origin: ${FOUR_ORIGINS.join(', ')}`, exact: true })).toContainText(
        '+2',
      );
      // The row under the pointer turns blue; the origins on it stay readable.
      await page.getByText('Alice Muster', { exact: true }).hover();

      await expect(page).toHaveScreenshot(image, { animations: 'disabled' });
    });
  }

  test('the account data of the ticket names every origin', async ({ page }) => {
    await openPage(page, `/support/dashboard/issue/${ISSUE_ID}`);

    const account = page
      .locator('div.bg-white')
      .filter({ has: page.getByText('Account Data', { exact: true }) })
      .last();
    await expect(account.getByText(FOUR_ORIGINS.join(', '), { exact: true })).toBeVisible();

    await expect(account).toHaveScreenshot('support-customer-origins-03-account-data.png', {
      animations: 'disabled',
    });
  });
});
