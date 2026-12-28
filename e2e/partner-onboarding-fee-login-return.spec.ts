import { ethers } from 'ethers';
import { expect, imagesLoaded, test, type Page, type Route } from './visual/fixtures';
import { CHF, EUR } from './helpers/handbook-api-fixtures';
import { fulfillJson, installDeskRoutes, installLoginRoutes } from './helpers/passkey-wallet';
import { installDeskAuthenticator } from './passkey-desk-authenticator';

/**
 * The signed-out partner link (owner order of 2026-12-17): /partner/onboarding-fee opened without a session leads to
 * /login, which offers every sign-in method (Crypto wallet, Email, Passkey); a sign-in with any of them ends directly
 * on /partner/onboarding-fee, never on /, /buy, /account or /wallet, and without a second click or a manual way back.
 *
 * - Passkey: the tap on the Passkey tile opens /login/passkey and its passkey prompt at once (the in-page authenticator
 *   of passkey-desk-authenticator.ts answers it); the page signs in to DFX with the login address of the passkey and
 *   returns to the partner page. No wallet shows.
 * - Crypto wallet: the command-line wallet signs the text the DFX API issues; the case reloads /login first, so the
 *   target outlives a full page load.
 * - Email: the mail link is opened in a new tab (/mail-login?otp=…): the callback path the app sent with the mail
 *   request is the page, and the new tab lands on it signed in.
 *
 * The DFX API and wallet-api are answered by the test (fixtures of helpers/passkey-wallet.ts and the synthetic
 * routes below): the DFX user grants canManagePartnerOnboardingFee, the tokens are unsigned JWTs. A green run does
 * not prove a real signature check or a real mail; e2e-stack/specs/partner.spec.ts runs the page against the real API.
 *
 * A gate spec (project `chromium`): no backend is needed, every call is answered here. Its one screenshot is /login as
 * the signed-out link opens it.
 */

const PAGE = '/partner/onboarding-fee';
const MAIL = 'partner-return@example.com';
const OTP = 'visual-otp';

// The local API's login text (prefix `[loc]_` of @dfx.swiss/wallet's SIGN_MESSAGE_PREFIX, its `general` template).
const LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

function chainOf(address: string): string {
  return address.startsWith('bcrt1') ? 'BitcoinRegtest' : 'Ethereum';
}

function unsignedToken(address: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 7,
    user: 17,
    address,
    role: 'Partner',
    blockchains: [chainOf(address)],
    exp: 4102444800,
  })}.visual`;
}

function partnerUser(address: string): Record<string, unknown> {
  const active = { address, wallet: 'DFX', blockchains: [chainOf(address)], isCustody: false };
  return {
    id: 17,
    accountId: 7,
    activeAddress: active,
    addresses: [active],
    mail: MAIL,
    currency: CHF,
    language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kyc: { level: 30, status: 'Completed', hash: '' },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
    capabilities: {
      canManagePartnerOnboardingFee: true,
      partnerOnboardingFeeAttributesToCaller: true,
      canViewPartnerCustomerOverview: false,
    },
  };
}

interface DfxApi {
  // the body of every POST /v1/auth/mail
  mailRequests: { mail?: string; redirectUri?: string }[];
}

// The DFX API of the sign-in and of the page, shared by the tabs of a case. Registered on a page after the wallet's and
// the login screen's own routes, so it answers first; every other call goes on to them (`fallback`).
function dfxApi(api: DfxApi): (route: Route) => Promise<void> {
  let address = '';
  return async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith('/v1/wallet/')) return route.fallback();
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${LOGIN_TEXT}${address}`, blockchains: [chainOf(address)] });
    }
    if (method === 'POST' && path === '/v1/auth') {
      const body = (request.postDataJSON() ?? {}) as { address?: string };
      address = body.address ?? address;
      return fulfillJson(route, { accessToken: unsignedToken(address) }, 201);
    }
    if (method === 'POST' && path === '/v1/auth/mail') {
      api.mailRequests.push((request.postDataJSON() ?? {}) as DfxApi['mailRequests'][number]);
      return fulfillJson(route, {}, 201);
    }
    if (method === 'GET' && path === '/v1/auth/mail/redirect' && url.searchParams.get('code') === OTP) {
      address = '0x00000000000000000000000000000000000a11ce';
      const target = api.mailRequests.at(-1)?.redirectUri ?? '/account';
      const redirect = new URL(target);
      redirect.searchParams.set('session', unsignedToken(address));
      return fulfillJson(route, { redirectUrl: redirect.toString() });
    }
    if (method === 'GET' && path === '/v2/user') {
      if (!request.headers()['authorization']) return fulfillJson(route, { message: 'Unauthorized' }, 401);
      return fulfillJson(route, partnerUser(address));
    }
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    return route.fallback();
  };
}

interface Case {
  api: DfxApi;
  answer: (route: Route) => Promise<void>;
}

// A tab of the case: the login screen's and the wallet's routes, then the DFX API of the case on top.
async function installRoutes(page: Page, { answer }: Case): Promise<void> {
  await installLoginRoutes(page);
  await installDeskRoutes(page);
  await page.route(/\/v[12]\//, answer);
}

// Every path the main frame shows, in order (also the in-app navigations of the router).
function recordPaths(page: Page): string[] {
  const paths: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) paths.push(new URL(frame.url()).pathname.replace(/(.)\/$/, '$1'));
  });
  return paths;
}

async function setup(page: Page): Promise<Case> {
  const api: DfxApi = { mailRequests: [] };
  const testCase = { api, answer: dfxApi(api) };
  await installDeskAuthenticator(page, true);
  await installRoutes(page, testCase);
  return testCase;
}

// The signed-out partner link: straight to /login, with every sign-in method and nothing of the link's query.
async function openSignedOut(page: Page): Promise<void> {
  await page.goto(`${PAGE}?lang=en`);
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe('/login');
  await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-dfx-tile]')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Key pair (suitable for AI agents)' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Crypto wallet' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Email' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Passkey' })).toBeVisible();
}

async function expectOnPage(page: Page): Promise<void> {
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe(PAGE);
  // The partner of this case has no customer overview, so the page offers the onboarding fee by wallet address.
  await expect(page.getByRole('heading', { name: 'Manage by wallet address', exact: true })).toBeVisible({
    timeout: 20_000,
  });
  // stays there: no later redirect to another page, and the target is consumed
  await page.waitForTimeout(1_500);
  expect(new URL(page.url()).pathname).toBe(PAGE);
  expect(await page.evaluate(() => sessionStorage.getItem('dfx.login.return'))).toBeNull();
}

// After the sign-in the tab goes from /login to the page and nowhere else.
function expectNoDetour(paths: string[]): void {
  const after = paths.slice(paths.lastIndexOf('/login'));
  for (const detour of ['/', '/buy', '/account', '/wallet']) expect(after).not.toContain(detour);
}

test.describe('partner onboarding fee: sign in from the signed-out link and return', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('shows every sign-in method on /login for the signed-out link', async ({ page }) => {
    await setup(page);
    await openSignedOut(page);
    expect(new URL(page.url()).search).toBe('');
    expect(await page.evaluate(() => sessionStorage.getItem('dfx.login.return'))).toContain(PAGE);
    await imagesLoaded(page);
    await expect(page).toHaveScreenshot('partner-onboarding-fee-login.png');
  });

  test('Passkey: one tap, the passkey prompt, and back on the page', async ({ page }) => {
    await setup(page);
    const paths = recordPaths(page);
    await openSignedOut(page);

    const signIns: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.endsWith('/wallet/authenticate/begin') || path === '/v1/auth') signIns.push(path);
    });
    await page.getByRole('button', { name: 'Passkey' }).click();

    await expectOnPage(page);
    // the passkey prompt ran once, then the wallet's DFX sign-in, and no Log in of the wallet's login card was needed
    expect(signIns.filter((path) => path.endsWith('/wallet/authenticate/begin'))).toHaveLength(1);
    expect(signIns).toContain('/v1/auth');
    expectNoDetour(paths);
  });

  test('Crypto wallet: a sign-in after a reload of /login returns to the page', async ({ page }) => {
    await setup(page);
    const paths = recordPaths(page);
    await openSignedOut(page);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Passkey' })).toBeVisible({ timeout: 20_000 });

    const wallet = ethers.Wallet.createRandom();
    await page.getByRole('button', { name: 'Crypto wallet' }).click();
    await page.locator('[data-dfx-tile="cli"]').click();
    // /login opens with its own defaults (the link's query stays behind): the command line starts on Bitcoin
    await page.getByText('Bitcoin', { exact: true }).click();
    await page.getByText('Ethereum', { exact: true }).click();
    const address = page.locator('input[name="address"]');
    await address.fill(wallet.address);
    await address.blur();
    const messageNode = page.locator('p.text-dfxBlue-800.min-w-0.break-words');
    await expect(messageNode).toBeVisible({ timeout: 20_000 });
    const message = (await messageNode.textContent()) ?? '';
    expect(message).toBe(`${LOGIN_TEXT}${wallet.address}`);
    const signature = page.locator('input[name="signature"]');
    await signature.fill(await wallet.signMessage(message));
    await signature.blur();
    await page.getByRole('button', { name: 'Login' }).click();

    await expectOnPage(page);
    expectNoDetour(paths);
  });

  test('Email: the mail link opened in a new tab lands on the page', async ({ page, context }) => {
    const testCase = await setup(page);
    const { api } = testCase;
    await openSignedOut(page);

    await page.getByRole('button', { name: 'Email' }).click();
    await page.getByPlaceholder('example@mail.com').fill(MAIL);
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(
      page.getByText('We have sent an email with further instructions to the address provided.'),
    ).toBeVisible({ timeout: 20_000 });

    // the callback of the mail is the page itself, on the app's own origin, without any query of the link
    expect(api.mailRequests).toHaveLength(1);
    expect(api.mailRequests[0].mail).toBe(MAIL);
    expect(api.mailRequests[0].redirectUri).toBe(`${new URL(page.url()).origin}${PAGE}`);

    const tab = await context.newPage();
    await installRoutes(tab, testCase);
    const paths = recordPaths(tab);
    await tab.goto(`/mail-login?otp=${OTP}&lang=en`);
    await expectOnPage(tab);
    expect(paths).not.toContain('/login');
    expect(paths).not.toContain('/account');
    expect(new URL(tab.url()).searchParams.get('session')).toBeNull();
  });
});
