import { expect, Page, Route, test } from './visual/fixtures';

/**
 * Visual regression: the open "Issue type" list of the customer support form (/support/issue,
 * src/screens/support-issue.screen.tsx) with the type "Security", in German, English, French and Italian.
 *
 * Variants: the list in each language when the API signals the type (`capabilities.canCreateSecurityIssue` of
 * GET /v2/user), and the list without it when the API sends no such field (an API that does not know the type).
 *
 * Auth is a synthetic unsigned JWT (`alg: none`, role User) and every API answer is a fixture, so a green run does not
 * prove production auth, which accounts the API signals the type to, or that it takes the ticket. The request the form
 * sends is tested in src/__tests__/support-issue-screen.test.tsx. Unmatched v1/v2 calls are fulfilled with 501.
 *
 * Intercepted endpoints:
 *   - GET /v1/language, /v1/fiat, /v1/asset, /v1/bankAccount, /v1/country
 *   - GET /v1/setting/infoBanner  (no banner)
 *   - GET /v2/user                (a mail, the ticket and the limit request available, the signal per variant)
 */

const ADDRESS = '0x0000000000000000000000000000000000000001';

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', placeholder: 'Auswählen...', security: 'Sicherheit' },
  { id: 2, name: 'English', symbol: 'EN', placeholder: 'Select...', security: 'Security' },
  { id: 3, name: 'Français', symbol: 'FR', placeholder: 'Choisir...', security: 'Sécurité' },
  { id: 4, name: 'Italiano', symbol: 'IT', placeholder: 'Selezionare...', security: 'Sicurezza' },
];

type Language = (typeof LANGUAGES)[number];

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    address: ADDRESS,
    role: 'User',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

async function installRoutes(page: Page, language: Language, signal: object): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();

    if (method === 'GET' && path === '/v1/language') {
      return json(
        route,
        LANGUAGES.map(({ id, name, symbol }) => ({ id, name, symbol, foreignName: name, enable: true })),
      );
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

    if (method === 'GET' && ['/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)) return json(route, []);

    // null is no banner; an empty object would show an empty banner above the form
    if (method === 'GET' && path === '/v1/setting/infoBanner') return json(route, null);

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });

  await page.route('**/v2/**', async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();

    if (method === 'GET' && path === '/v2/user') {
      const address = { address: ADDRESS, wallet: 'DFX', explorerUrl: 'https://example.invalid' };
      return json(route, {
        accountId: 1,
        activeAddress: address,
        addresses: [address],
        mail: 'security-type@example.com',
        currency: { id: 1, name: 'CHF' },
        language: { id: language.id, name: language.name, symbol: language.symbol },
        kyc: { level: 50, status: 'Completed' },
        capabilities: {
          createSupportTicket: { available: true },
          requestLimitIncrease: { available: true },
          ...signal,
        },
        disabledAddresses: [],
      });
    }

    await json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
}

/** Opens the list of types and scrolls it to its last entry: the list is lower than its entries and scrolls. */
async function openTypes(page: Page, language: Language, lastType: string): Promise<void> {
  await page.goto(`/support/issue?session=${encodeURIComponent(jwt())}&lang=${language.symbol.toLowerCase()}`);
  await page.getByRole('button', { name: language.placeholder }).click({ timeout: 15_000 });

  const last = page.getByRole('button', { name: lastType, exact: true });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
}

test.describe('Support form: type Security', () => {
  test.use({ timezoneId: 'Europe/Zurich' });

  for (const [index, language] of LANGUAGES.entries()) {
    const symbol = language.symbol.toLowerCase();

    test(`offers the type in ${language.name}`, async ({ page }) => {
      await installRoutes(page, language, { canCreateSecurityIssue: true });
      await openTypes(page, language, language.security);

      await expect(page).toHaveScreenshot(`support-issue-security-type-0${index + 1}-${symbol}.png`, {
        fullPage: true,
      });
    });
  }

  test('does not offer the type when the API sends no signal', async ({ page }) => {
    const english = LANGUAGES[1];
    await installRoutes(page, english, {});
    await openTypes(page, english, 'Bug report');
    await expect(page.getByText(english.security, { exact: true })).toHaveCount(0);

    await expect(page).toHaveScreenshot('support-issue-security-type-05-no-signal.png', { fullPage: true });
  });
});
