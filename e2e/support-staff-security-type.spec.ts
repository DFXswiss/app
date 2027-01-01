import { expect, Page, Route, test } from './visual/fixtures';
import { staffCapabilitiesForRole } from './helpers/staff-capabilities';
import { realunitStaffCapabilities } from './visual/realunit-staff';

/**
 * Visual regression: the ticket type "Security" on the staff screens /support/dashboard/create, /support/dashboard/all
 * and /realunit/support, each with the type chosen. Their type lists are native selects: the browser draws the open list
 * outside the page, so no screenshot can hold it.
 *
 * The session is a locally built JWT and every API answer is a fixture with invented names. The real test of the type is
 * in e2e-stack/specs/support-dashboard.spec.ts and e2e-stack/specs/realunit.spec.ts.
 */

const NOW = '2024-01-08T12:00:00.000Z';
const STAFF_ROLE = 'Admin';
const ENGLISH = { id: 1, name: 'English', foreignName: 'English', symbol: 'EN', enable: true };

const STAFF_USER = {
  accountId: 8001,
  mail: 'rita@example.com',
  addresses: [],
  language: ENGLISH,
  kyc: { level: 50 },
  capabilities: {
    ...staffCapabilitiesForRole(STAFF_ROLE),
    ...realunitStaffCapabilities(STAFF_ROLE),
    canCreateSecurityIssue: true,
  },
};

const ISSUES = {
  data: [
    {
      id: 7401,
      uid: 'SI-7401-UID',
      type: 'SecurityIssue',
      reason: 'Other',
      state: 'Pending',
      name: 'Alice Muster',
      clerk: 'Rita Clerk',
      department: 'Support',
      source: 'DFX',
      created: '2024-01-08T09:00:00.000Z',
      messageCount: 1,
      lastMessageDate: '2024-01-08T09:00:00.000Z',
      lastMessageAuthor: 'Customer',
      needsReply: true,
      unassigned: false,
      customerWaitingSince: '2024-01-08T09:00:00.000Z',
      waitTiers: ['New'],
      escalated: false,
    },
  ],
  total: 1,
  waitTiers: [
    { key: 'New', minHours: 1 / 3600, maxHours: 12, escalation: false },
    { key: '12h', minHours: 12, escalation: false },
    { key: '24h', minHours: 24, escalation: true },
  ],
};

function staffSession(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = { account: 8001, exp: 2000000000, role: STAFF_ROLE, hardwareKey: 1 };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(payload)}.xx`;
}

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

function answer(path: string): unknown {
  if (/\/support\/(issue\/)?list$/.test(path)) return ISSUES;
  if (/\/support\/(issue\/)?counts$/.test(path)) return { OnHold: 0, Canceled: 0, Completed: 0 };
  if (/\/support\/(issue\/)?activity$/.test(path)) return { count: 0 };
  if (/\/support\/(issue\/)?clerks$/.test(path)) return ['Rita Clerk'];
  if (path.endsWith('/support/issue/clerk')) return { clerk: 'Rita Clerk' };
  if (path === '/v1/language') return [ENGLISH];
  if (path === '/v1/setting/infoBanner') return null;
  return [];
}

async function openWithSecurityChosen(page: Page, path: string): Promise<void> {
  await page.goto(`${path}?session=${staffSession()}`);
  const typeSelect = page.locator('select').filter({ has: page.locator('option[value="GenericIssue"]') });
  await typeSelect.selectOption({ label: 'Security' }, { timeout: 15_000 });
}

test.describe('Staff support screens: type Security', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'en-US' });

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await page.route('**/v1/**', (route) => json(route, answer(new URL(route.request().url()).pathname)));
    await page.route('**/v2/**', (route) => json(route, STAFF_USER));
  });

  test('the form for a new ticket', async ({ page }) => {
    await openWithSecurityChosen(page, '/support/dashboard/create');
    await expect(page.getByText('Rita Clerk', { exact: true })).toBeVisible();

    await expect(page).toHaveScreenshot('support-staff-security-type-01-create.png', { fullPage: true });
  });

  for (const { path, image } of [
    { path: '/support/dashboard/all', image: 'support-staff-security-type-02-dashboard.png' },
    { path: '/realunit/support', image: 'support-staff-security-type-03-realunit.png' },
  ]) {
    test(`the filter of ${path}`, async ({ page }) => {
      await openWithSecurityChosen(page, path);
      await expect(page.getByRole('row').filter({ hasText: 'Alice Muster' })).toContainText('Security');

      await expect(page).toHaveScreenshot(image, { fullPage: true });
    });
  }
});
