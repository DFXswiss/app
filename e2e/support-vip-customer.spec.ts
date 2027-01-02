import { test, expect, Locator, Page, Route } from './visual/fixtures';
import { withStaffCapabilities } from './helpers/staff-capabilities';

/**
 * Visual regression: the star before the name of a VIP customer on the staff support screens.
 *
 * The session is a locally built JWT and every API response is mocked, the clock is fixed (the lists show how long a
 * customer waits). Each list also holds a ticket without the star and one with a name too long for its column.
 *
 *   01 — the ticket list (/support/dashboard/all)
 *   02 — the hovered row of a VIP customer
 *   03 — the ticket lists of the overview (/support/dashboard)
 *   04 — the panel "Account Data" of a ticket (/support/dashboard/issue/:id)
 */

const NOW = new Date('2026-06-18T12:00:00.000Z');
const STAFF_ROLE = 'Admin';
const ISSUE_ID = 7201;
const VIP_NAME = 'Payout question of a VIP customer';
const LONG_NAME = 'A ticket of a VIP customer whose name is far too long for the column it is shown in';

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function staffSession(): string {
  const payload = b64url({ account: 8001, exp: 2000000000, role: STAFF_ROLE, hardwareKey: 1 });
  return `${b64url({ alg: 'none', typ: 'JWT' })}.${payload}.xx`;
}

const ENGLISH = { id: 1, name: 'English', foreignName: 'English', symbol: 'EN', enable: true };
const STAFF_USER = withStaffCapabilities(
  { accountId: 8001, mail: 'rita@example.com', addresses: [], language: ENGLISH, kyc: { level: 50 } },
  STAFF_ROLE,
);

function hoursAgo(hours: number): string {
  return new Date(NOW.getTime() - hours * 60 * 60 * 1000).toISOString();
}

function ticket(id: number, name: string, waitingHours: number, waitTiers: string[], isVipCustomer: boolean): object {
  return {
    id,
    uid: `SI-${id}-UID`,
    type: 'LimitRequest',
    reason: 'Other',
    state: 'Pending',
    name,
    clerk: 'Rita Clerk',
    department: 'Support',
    source: 'DFX',
    created: hoursAgo(waitingHours),
    messageCount: 1,
    lastMessageDate: hoursAgo(waitingHours),
    lastMessageAuthor: 'Customer',
    needsReply: true,
    unassigned: false,
    customerWaitingSince: hoursAgo(waitingHours),
    waitTiers,
    escalated: waitTiers.includes('24h'),
    isVipCustomer,
  };
}

const ISSUES = {
  data: [
    ticket(ISSUE_ID, VIP_NAME, 13, ['12h'], true),
    ticket(7202, 'Payout question of another customer', 14, ['12h'], false),
    ticket(7203, LONG_NAME, 30, ['12h', '24h'], true),
    ticket(7204, 'Limit question', 2, ['New'], false),
  ],
  total: 4,
  waitTiers: [
    { key: 'New', minHours: 1 / 3600, maxHours: 12, escalation: false },
    { key: '12h', minHours: 12, escalation: false },
    { key: '24h', minHours: 24, escalation: true },
  ],
};

const ISSUE_DATA = {
  id: ISSUE_ID,
  created: hoursAgo(13),
  uid: `SI-${ISSUE_ID}-UID`,
  type: 'GenericIssue',
  department: 'Support',
  reason: 'Other',
  state: 'Pending',
  name: VIP_NAME,
  clerk: 'Rita Clerk',
  account: {
    id: 8101,
    status: 'Active',
    verifiedName: 'Alice Muster',
    completeName: 'Alice Muster',
    accountType: 'Personal',
    kycLevel: '50',
    depositLimit: 100000,
    annualVolume: 25000,
    isVipCustomer: true,
    kycHash: 'a1b2c3d4e5',
    country: { name: 'Switzerland' },
    language: { name: 'English', symbol: 'EN' },
  },
};

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.route('**/v1/**', async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/support/issue/list')) return json(route, ISSUES);
    if (path.endsWith('/support/issue/counts')) return json(route, {});
    if (path.endsWith('/support/issue/activity')) return json(route, { count: 0 });
    if (path.endsWith('/support/issue/clerks')) return json(route, ['Rita Clerk']);
    if (path.endsWith('/support/issue/clerk')) return json(route, { clerk: 'Rita Clerk' });
    if (path.endsWith(`/support/issue/${ISSUE_ID}/data`)) return json(route, ISSUE_DATA);
    if (path.endsWith(`/support/issue/${ISSUE_DATA.uid}`)) return json(route, { messages: [] });
    if (path.endsWith('/language')) return json(route, [ENGLISH]);
    if (path.includes('infoBanner')) return json(route, null);
    if (/\/(asset|country|fiat|bankAccount)/.test(path)) return json(route, []);
    await json(route, {});
  });
  await page.route('**/v2/**', (route: Route) => json(route, STAFF_USER));
}

function star(within: Page | Locator): Locator {
  return within.getByRole('img', { name: 'VIP customer', exact: true });
}

test.describe('Staff support - VIP customer', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'en-US' });

  test.beforeEach(async ({ page }) => installRoutes(page));

  test('marks the tickets of VIP customers in the ticket list', async ({ page }) => {
    await page.goto(`/support/dashboard/all?session=${staffSession()}`);
    const row = (name: string): Locator => page.getByRole('row').filter({ hasText: name });
    await expect(row(VIP_NAME)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Limit Requests (4)' })).toBeVisible();

    await expect(star(page)).toHaveCount(2);
    await expect(star(row('Payout question of another customer'))).toHaveCount(0);
    // The star changes no row height, and a name too long for its column gives way to it.
    const height = async (name: string): Promise<number | undefined> => (await row(name).boundingBox())?.height;
    expect(await height(VIP_NAME)).toBe(await height('Payout question of another customer'));
    await expect(star(row(LONG_NAME))).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('support-vip-customer-01-list.png');

    await row(VIP_NAME).hover();
    await expect(row(VIP_NAME)).toHaveScreenshot('support-vip-customer-02-row-hovered.png');
  });

  test('marks the tickets of VIP customers in the lists of the overview', async ({ page }) => {
    await page.goto(`/support/dashboard?session=${staffSession()}`);
    const mine = page.locator('#my-tickets');
    await expect(mine.getByText(VIP_NAME)).toBeVisible();

    await expect(star(mine)).toHaveCount(2);
    await expect(star(page.locator('#waiting'))).toHaveCount(1);
    await expect(page).toHaveScreenshot('support-vip-customer-03-overview.png', { fullPage: true });
  });

  test('marks a VIP customer in the account data of a ticket', async ({ page }) => {
    await page.goto(`/support/dashboard/issue/${ISSUE_ID}?session=${staffSession()}`);
    const panel = page.locator('div.bg-white.rounded-lg.shadow-sm.p-4').filter({
      has: page.getByRole('heading', { name: 'Account Data', exact: true }),
    });

    await expect(star(panel.getByRole('row').filter({ hasText: 'DFX Name:' }))).toBeVisible();
    await expect(star(page)).toHaveCount(1);
    await expect(panel).toHaveScreenshot('support-vip-customer-04-account-data.png');
  });
});
