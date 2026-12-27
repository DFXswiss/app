import { test, expect, Locator, Page, Route } from './visual/fixtures';
import { withStaffCapabilities } from './helpers/staff-capabilities';

/**
 * Visual regression: staff ticket screen — the reply suggestion above the composer.
 *
 * Route: /support/dashboard/issue/:id
 * The session is a locally built JWT. The client only checks its shape and the account id,
 * and every API response is mocked, so the baselines do not depend on a running API.
 *
 *   01 — a suggestion waiting for a decision
 *   02 — a suggestion the conversation has moved past (stale warning)
 *   03 — no suggestion
 *   04 — a decision in flight, with both buttons closed
 *   05 — an accepted suggestion in the composer as the clerk's own draft
 */

const ISSUE_ID = 7101;
const ISSUE_UID = 'SI-7101-UID';
const STAFF_ROLE = 'Admin';

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function staffSession(): string {
  const header = b64url({ alg: 'none', typ: 'JWT' });
  // A staff role: the API answers its capabilities (STAFF_USER), which open the staff route.
  const payload = b64url({ account: 8001, exp: 2000000000, role: STAFF_ROLE, hardwareKey: 1 });
  return `${header}.${payload}.xx`;
}

const ENGLISH = { id: 1, name: 'English', foreignName: 'English', symbol: 'EN', enable: true };

// addresses, language and kyc are read as `user?.field.member`. A present user with a missing
// field throws during boot, before the ticket screen mounts.
const SESSION_USER = withStaffCapabilities(
  { accountId: 8001, mail: 'rita@example.com', addresses: [], language: ENGLISH, kyc: { level: 50 } },
  STAFF_ROLE,
);
// The API offers the suggestions through a capability of the session; one that does not know it leaves it out.
const STAFF_USER = {
  ...SESSION_USER,
  capabilities: { ...SESSION_USER.capabilities, canHandleReplySuggestions: true },
};

const ISSUE_DATA = {
  id: ISSUE_ID,
  created: '2024-01-03T09:00:00.000Z',
  uid: ISSUE_UID,
  type: 'TransactionIssue',
  department: 'Support',
  reason: 'FundsNotReceived',
  state: 'Pending',
  name: 'Alice Muster',
  clerk: 'Rita Clerk',
  account: {
    id: 8001,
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
  },
};

const MESSAGES = {
  messages: [
    {
      id: 501,
      author: 'Customer',
      message: 'I sent 500 EUR three days ago and the transfer has not arrived.',
      created: '2024-01-03T09:05:00.000Z',
    },
    {
      id: 502,
      author: 'Rita Clerk',
      message: 'Thanks for reaching out — could you send us the reference of the transfer?',
      created: '2024-01-03T10:00:00.000Z',
    },
    {
      id: 503,
      author: 'Customer',
      message: 'The reference is TX-12345.',
      created: '2024-01-03T12:00:00.000Z',
    },
  ],
};

const SUGGESTION = {
  text: 'Thank you, we found the transfer under TX-12345. It is booked and the payout is on its way — you should see it within the next banking day.',
  state: 'Pending',
  messageId: 503,
  isStale: false,
  created: '2024-01-03T12:05:00.000Z',
};

const DATA_RE = /\/v1\/support\/issue\/\d+\/data(?:\?|$)/;
const SUGGESTION_RE = /\/v1\/support\/issue\/\d+\/suggestion(?:\?|$)/;
const ACCEPT_RE = /\/v1\/support\/issue\/\d+\/suggestion\/\d+\/accept(?:\?|$)/;
const MESSAGES_RE = /\/v1\/support\/issue\/SI-7101-UID(?:\?|$)/;
const CLERKS_RE = /\/v1\/support\/issue\/clerks(?:\?|$)/;
const CLERK_RE = /\/v1\/support\/issue\/clerk(?:\?|$)/;
const ACTIVITY_RE = /\/v1\/support\/issue\/activity(?:\?|$)/;
const PLACEHOLDERS_RE = /\/v1\/support\/template\/placeholders(?:\?|$)/;

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installIssueRoutes(page: Page, suggestion: unknown): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const url = route.request().url();
    if (SUGGESTION_RE.test(url)) return json(route, { suggestion });
    if (DATA_RE.test(url)) return json(route, ISSUE_DATA);
    if (MESSAGES_RE.test(url)) return json(route, MESSAGES);
    if (CLERKS_RE.test(url)) return json(route, ['Rita Clerk', 'Tom Support']);
    if (CLERK_RE.test(url)) return json(route, { clerk: 'Rita Clerk' });
    if (ACTIVITY_RE.test(url)) return json(route, { count: 0 });
    if (PLACEHOLDERS_RE.test(url)) return json(route, { placeholders: [] });
    if (url.includes('/language')) return json(route, [ENGLISH]);
    if (url.includes('infoBanner')) return json(route, null);
    if (url.includes('/asset') || url.includes('/country') || url.includes('/fiat') || url.includes('/bankAccount')) {
      return json(route, []);
    }
    await json(route, {});
  });
  await page.route('**/v2/**', async (route: Route) => {
    await json(route, STAFF_USER);
  });
}

// Opens the ticket and answers its messages panel: the thread, the suggestion and the composer.
async function openIssue(page: Page, suggestion: unknown): Promise<Locator> {
  await installIssueRoutes(page, suggestion);
  await page.setViewportSize({ width: 1280, height: 1600 });
  await page.goto(`/support/dashboard/issue/${ISSUE_ID}?session=${staffSession()}`);
  await expect(page.getByText('The reference is TX-12345.')).toBeVisible();

  return page.locator('div.bg-white.rounded-lg.shadow-sm.p-4').filter({
    has: page.getByRole('heading', { name: /Messages/ }),
  });
}

test.describe('Staff ticket — reply suggestion', () => {
  test.use({ timezoneId: 'Europe/Zurich', locale: 'en-US' });

  test('offers a reply suggestion above the composer', async ({ page }) => {
    const panel = await openIssue(page, SUGGESTION);

    await expect(panel.getByText('Suggested reply')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Accept' })).toBeEnabled();
    await expect(panel.getByRole('button', { name: 'Discard' })).toBeEnabled();
    await expect(panel).toHaveScreenshot('support-issue-01-suggestion.png', { animations: 'disabled' });
  });

  test('marks a suggestion the conversation has moved past', async ({ page }) => {
    const panel = await openIssue(page, { ...SUGGESTION, messageId: 501, isStale: true });

    await expect(panel.getByText(/Written before the newest message/)).toBeVisible();
    await expect(panel).toHaveScreenshot('support-issue-02-suggestion-stale.png', { animations: 'disabled' });
  });

  test('shows the ticket without a suggestion', async ({ page }) => {
    const panel = await openIssue(page, null);

    await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible();
    await expect(panel.getByText('Suggested reply')).toHaveCount(0);
    await expect(panel).toHaveScreenshot('support-issue-03-no-suggestion.png', { animations: 'disabled' });
  });

  test('closes both buttons while a decision is in flight', async ({ page }) => {
    const panel = await openIssue(page, SUGGESTION);

    // the decision is never answered: the state between the click and the answer
    await page.route(ACCEPT_RE, () => undefined);
    await panel.getByRole('button', { name: 'Accept' }).click();

    await expect(panel.getByRole('button', { name: 'Accept' })).toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Discard' })).toBeDisabled();
    await expect(panel).toHaveScreenshot('support-issue-04-decision-in-flight.png', { animations: 'disabled' });
  });

  test('hands an accepted suggestion to the composer', async ({ page }) => {
    const panel = await openIssue(page, SUGGESTION);

    await page.route(ACCEPT_RE, (route: Route) => json(route, { ...SUGGESTION, state: 'Accepted' }));
    await panel.getByRole('button', { name: 'Accept' }).click();

    await expect(panel.getByText('Suggested reply')).toHaveCount(0);
    await expect(panel.getByPlaceholder(/Type a message/)).toHaveValue(SUGGESTION.text);
    await expect(panel.getByRole('button', { name: 'Send' })).toBeEnabled();
    await expect(panel).toHaveScreenshot('support-issue-05-accepted-in-composer.png', { animations: 'disabled' });
  });
});
