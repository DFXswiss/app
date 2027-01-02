import { expect, Page, Route, test } from './visual/fixtures';

/**
 * Visual regression: the support ticket form of a signed-in account the API offers no ticket. When GET /v2/user
 * answers `capabilities.createSupportTicket` as not available and names no prerequisite (an older API without the
 * capability reads the same way), /support/issue shows the hint "A support ticket cannot be created for this
 * account." instead of the form (src/screens/support-issue.screen.tsx).
 *
 * Variant: the closed form with its hint.
 *
 * Auth is a synthetic unsigned JWT (`alg: none`, role User). Bootstrap GETs are mocked via page.route, so the suite
 * does not need a live API. A green run does not prove production auth or which accounts the API refuses a ticket;
 * the gate itself is tested in src/__tests__/support-issue-receiver-iban.test.tsx.
 *
 * User data is MOCKED with a synthetic fixture so the baseline is deterministic and contains no production data. UI
 * language is pinned with `lang=en`. Unmatched v1/v2 calls are fulfilled with 501 (not continued).
 *
 * Intercepted endpoints:
 *   - GET /v1/language, /v1/fiat, /v1/asset, /v1/bankAccount, /v1/country
 *   - GET /v1/setting/infoBanner  (no banner)
 *   - GET /v2/user                (a mail, KYC level 50, both support capabilities not available without prerequisite)
 */

// The app counts a user only for the account of its session (src/contexts/session-user.context.tsx). Any other user reads
// as a failed load, which shows the same hint without proving the capability.
const ACCOUNT = 1;
const ADDRESS = '0x0000000000000000000000000000000000000001';
const CLOSED_HINT = 'A support ticket cannot be created for this account.';

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: ACCOUNT,
    user: 1,
    address: ADDRESS,
    role: 'User',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function installClosedTicketRoutes(page: Page): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v1/language') {
      return json(route, [
        { id: 1, name: 'Deutsch', symbol: 'DE' },
        { id: 2, name: 'English', symbol: 'EN' },
      ]);
    }

    if (method === 'GET' && path === '/v1/fiat') {
      return json(route, [
        {
          id: 1,
          name: 'CHF',
          buyable: true,
          sellable: true,
          cardBuyable: false,
          cardSellable: false,
          instantBuyable: false,
          instantSellable: false,
        },
      ]);
    }

    if (method === 'GET' && ['/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)) {
      return json(route, []);
    }

    // null is no banner; an empty object would show an empty banner above the hint
    if (method === 'GET' && path === '/v1/setting/infoBanner') {
      return json(route, null);
    }

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();

    if (method === 'GET' && path === '/v2/user') {
      const address = { address: ADDRESS, wallet: 'DFX', explorerUrl: 'https://example.invalid' };
      return json(route, {
        accountId: ACCOUNT,
        id: 1,
        activeAddress: address,
        addresses: [address],
        mail: 'ticket-closed@example.com',
        currency: { id: 1, name: 'CHF' },
        language: { id: 2, name: 'English', symbol: 'EN' },
        kyc: { level: 50, status: 'Completed' },
        capabilities: {
          createSupportTicket: { available: false },
          requestLimitIncrease: { available: false },
        },
        disabledAddresses: [],
      });
    }

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
}

test.describe('Support ticket form closed', () => {
  test.use({ timezoneId: 'Europe/Zurich' });

  test('shows the hint instead of the form when the API offers the account no ticket', async ({ page }) => {
    await installClosedTicketRoutes(page);

    await page.goto(`/support/issue?session=${encodeURIComponent(jwt())}&lang=en`);
    // the last part of the page to appear: the hint, shown once the user and its capabilities are loaded
    await expect(page.getByText(CLOSED_HINT, { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Issue type', { exact: true })).toHaveCount(0);

    await expect(page).toHaveScreenshot('support-issue-ticket-closed-01-hint.png', { fullPage: true });
  });
});
