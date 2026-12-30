/**
 * The entry points of the passkey wallet in the main app (switch `walletEntryPoints`, which gates these four entries and
 * nothing else): the home Wallet tile, the menu entry Wallet, the passkey login tile of /login and the DFX Wallet tile
 * of the wallet selection. With the switch on they show to every visitor of the standalone app without
 * `?feature=Passkey`. With it off the app behaves as before the switch: a normal visitor sees no entry, the internal
 * way stays (a direct link to /wallet, and the entries with `?feature=Passkey`).
 *
 * Every case inside the loop over the positions runs in the position of the switch set of the run, and with the test
 * switch set also with the switch off; the cases after it run once: a password account, the DFX session of a mail
 * account, the target of the sign-in, /wallet after a DFX logout, and "with the switch off a normal visitor sees no
 * entry point" (only where the position off can be reached). Real tests: the real frontend, front-api, wallet-api with
 * its own Postgres and a Chromium virtual authenticator with the PRF extension (fixtures/passkey-wallet.ts). Each case starts where a visitor starts and uses the entry point
 * the visitor has in that position. The cases that call `createWalletHere` create a wallet from there with a real
 * WebAuthn ceremony, and the outcome is checked on the screen and in wallet-api's table of passkeys; the other cases
 * check which tiles the screen offers (their order, Back, with the integrator's wallets allowlist Passkey,MetaMask, in
 * the older tile grid of ?borderless=1 and ?headless=true),
 * which view another spelling of a login URL (/login/, /login/wallet/, /Login/Wallet) opens, also
 * framed by another site (fixtures/embedder.ts) or with an integrator's redirect-uri, or that the entry reaches /wallet.
 * The cases of the returning customer (also with a dismissed prompt and
 * with a prompt held open for Cancel, setPresence of the device) create the wallet on /wallet opened directly first and
 * then sign in again through the passkey tile of /login, which opens /login/passkey: the page signs in to the DFX
 * account with the real DFX API of the stack and leads to /buy, or on /wallet opened directly. The case of a password account runs with the switch as the
 * switch set of the run holds it, on the build of the password pair with a passkey without PRF (fixtures/password-wallet.ts),
 * and follows the password wallet as that fixture does. That build is the isolated loc build of DEV's profile
 * (compose.yml frontend-locdev, PASSWORD_ENV): built for its local API, but with the switch set of the run like every
 * build of the harness; as for the other specs on that build, the file sets the
 * browser's resolver rules for the hosted names (HOSTED_RESOLVER_ARGS of fixtures/hosted-wallet.ts). In a build of
 * the test switch set each case of the position off switches it off itself with a runtime override
 * (fixtures/follow-switch.ts, switchEntryPointsOff); a build of another set reads no override and has one position.
 *
 * The login's wallet selection (/login -> Crypto wallet, /login/wallet) never offers the DFX Wallet tile; the other
 * wallet selections whose tile list holds dfx-passkey-wallet do. So the DFX Wallet tile is used, and the rules that hide it (the redirect-uri, `walletEntryPoints`
 * off) are checked, on /connect.
 *
 * Owns /login/passkey; /, /login, /login/wallet, /connect and /wallet are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * The page host decides one thing here: on `localhost` (the loc relying party, the host where this spec creates its
 * passkey wallets but the password account's) the DFX Wallet tile of the wallet selection shows anyway
 * (`openOnTestNetwork`) in every selection whose tile list holds it but the login's, so its
 * position of the switch is checked on `frontend.e2e.test`, which the app treats like the production host. The
 * framed and widget cases are auth.spec.ts ("a third-party page that frames the app never gets the passkey wallet")
 * and the unit tests: an embedded app shows no entry point in either position.
 */

import type { Page } from '@playwright/test';
import {
  completeMailLogin,
  expect,
  gotoWithSession,
  normPath,
  requestMailLogin,
  test,
  testEmail,
  trackRow,
  waitForRow,
} from './fixtures';
import { openInApp } from './fixtures/business-history';
import { queryRows } from './fixtures/db';
import { startEmbedder } from './fixtures/embedder';
import { runSwitchSet, testSwitch } from './fixtures/feature-switches';
import { followAccountChoice, followSwitch, switchEntryPointsOff } from './fixtures/follow-switch';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  countPasskeySignIns,
  expectDesk,
  installPrfAuthenticator,
  PASSKEY_PAGE_ORIGIN,
  registerWallet,
  signOutWallet,
  type VirtualPasskeyDevice,
} from './fixtures/passkey-wallet';
import {
  PASSWORD,
  passwordWalletOn,
  registerPasswordWallet,
  signOut,
  submitPassword,
  UNLOCK_HEADING,
} from './fixtures/password-wallet';
import { walletAccountOfCredential } from './fixtures/wallet-api';
import { ensurePasskeyPage } from './passkey-virtual-authenticator';

// The browser resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS); the isolated loc build of the password
// case calls its local API. At file level: inside a describe group the launch options broke every shard
// (CONTRIBUTING.md).
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const FRONTEND = process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test';

/** The sentence of the wallet's error card for a failure without a code of its own. */
const GENERIC_ERROR = 'Something went wrong. Your bitcoin is safe. Please try again.';

/** The page a sign-in returns to, and where this tab keeps it (LOGIN_RETURN_PATHS, LOGIN_RETURN_KEY of src/util/login-return.ts). */
const PARTNER_PAGE = '/partner/onboarding-fee';
const LOGIN_RETURN_KEY = 'dfx.login.return';

const WIDTHS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

type Position = { name: 'on' | 'off'; on: boolean };
const ON: Position = { name: 'on', on: true };
const OFF: Position = { name: 'off', on: false };

/**
 * The positions a case can reach: the one of the switch set of the run and, with the switch on in a build of the test
 * switch set, also off by the runtime override. A position no build of the run can have declares no case.
 */
function reachablePositions(): Position[] {
  if (!testSwitch('walletEntryPoints')) return [OFF];
  return runSwitchSet() === 'test' ? [ON, OFF] : [ON];
}
const POSITIONS = reachablePositions();

/** The query a visitor of that position comes with: none with the switch on, the internal flag with it off. */
function entryQuery(position: Position, lang = 'en'): string {
  return position.on ? `?lang=${lang}` : `?feature=Passkey&lang=${lang}`;
}

/**
 * Sets the switch for every document of this page and records its position on the case: on as the switch set of the run
 * holds it, off by that set or by the runtime override.
 */
async function setPosition(page: Page, position: Position): Promise<void> {
  const isOn = position.on ? followSwitch('walletEntryPoints') : await switchEntryPointsOff(page);
  expect(isOn, 'the position of walletEntryPoints on the page').toBe(position.on);
}

/** The tiles of the wallet selection on the screen, in their order. */
async function selectionTiles(page: Page): Promise<(string | null)[]> {
  return page
    .locator('.dfx-wallet-auth-choices [data-dfx-tile]')
    .evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('data-dfx-tile')));
}

const LOGIN_CHOICE = ['metamask', 'hw-wallet', 'phantom-sol', 'trust-sol', 'tronlink-trx', 'walletconnect', 'cli'];

async function openMenu(page: Page): Promise<ReturnType<Page['getByRole']>> {
  await page.locator('div.absolute.right-4').click();
  const menu = page.getByRole('navigation');
  await expect(menu.getByText('Swap', { exact: true })).toBeVisible({ timeout: 15000 });
  return menu;
}

/**
 * Notes every login card of the wallet that is added to a document of this page from now on, also one that shows for
 * a moment only (/wallet opens the passkey prompt instead of it).
 */
async function watchLoginCard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const card = '[data-testid="passkey-login-card"]';
    new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (node instanceof Element && (node.matches(card) || node.querySelector(card) != null)) {
            (window as unknown as { __loginCardShown?: boolean }).__loginCardShown = true;
          }
        });
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

/**
 * Counts the passkey prompts of the documents of this page from now on: every navigator.credentials.get, which still
 * reaches the virtual authenticator. Unlike countPasskeySignIns it does not count a challenge request that opens none.
 */
async function countPrompts(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const counted = window as unknown as { __passkeyPrompts?: number };
    counted.__passkeyPrompts = 0;
    const credentials = navigator.credentials;
    const get = credentials.get.bind(credentials);
    credentials.get = ((options?: CredentialRequestOptions) => {
      counted.__passkeyPrompts = (counted.__passkeyPrompts ?? 0) + 1;
      return get(options);
    }) as CredentialsContainer['get'];
  });
  return () => page.evaluate(() => (window as unknown as { __passkeyPrompts?: number }).__passkeyPrompts ?? 0);
}

async function loginCardShown(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __loginCardShown?: boolean }).__loginCardShown === true);
}

/** Notes an open wallet (the Settings button of its home) in every document of this page from now on, also for a moment. */
async function watchWallet(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const look = () => {
      const buttons = Array.from(document.querySelectorAll('button'));
      if (
        buttons.some((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim() === 'Settings')
      )
        (window as unknown as { __walletShown?: boolean }).__walletShown = true;
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
  });
}

interface DfxSession {
  account: number;
  address?: string;
}

/** The DFX session this browser holds: the claims of its stored token. */
async function dfxSession(page: Page): Promise<DfxSession> {
  const token = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
  expect(token, 'a DFX session is stored').toBeTruthy();
  return JSON.parse(Buffer.from((token as string).split('.')[1], 'base64url').toString()) as DfxSession;
}

/** The choice between an existing and a new wallet, where a prompt that opened by itself ends: no login card, no error. */
async function expectChoice(page: Page): Promise<void> {
  await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible();
  await expect(page.getByText('Log in with your passkey')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByText(GENERIC_ERROR)).toHaveCount(0);
}

/**
 * /login/passkey signed in to the DFX account and went on where every login leads, without showing the wallet (also not
 * for a moment, where the case called watchWallet): the stored session is the one of the wallet's login address, whose
 * account the real DFX API holds.
 */
async function expectSignedInToDfx(page: Page): Promise<DfxSession> {
  await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 60000 }).toBe('/buy');
  await expect(page.getByTestId('passkey-flow')).toHaveCount(0);
  const session = await dfxSession(page);
  expect(session.address, 'the login address of the regtest wallet').toMatch(/^bcrt1q/);
  const user = await waitForRow<{ userDataId: number }>(
    `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
    [session.address],
    20000,
  );
  trackRow('user_data', user.userDataId);
  expect(session.account, 'the account of that address').toBe(user.userDataId);
  const walletShown = await page.evaluate(
    () => (window as unknown as { __walletShown?: boolean }).__walletShown === true,
  );
  expect(walletShown, 'the wallet never showed').toBe(false);
  return session;
}

/**
 * Opens /login/passkey over a DFX session of another account and cancels its question. The passkey here answers at once,
 * maybe before the page has loaded that account; it then asks without the choice of the account, so either question
 * counts. Asked again (Log in), the account is loaded.
 */
async function openOverSession(page: Page, token: string): Promise<void> {
  const user = page.waitForResponse((response) => new URL(response.url()).pathname === '/v2/user', { timeout: 60000 });
  await gotoWithSession(page, `${PASSKEY_PAGE_ORIGIN}/login/passkey?lang=en`, token);
  const asked = page.getByRole('dialog', {
    name: /^(Switch your DFX login\?|Which DFX account should this wallet use\?)$/,
  });
  await expect(asked).toBeVisible({ timeout: 60000 });
  await user;
  await asked.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(asked).toHaveCount(0);
  expect(normPath(new URL(page.url()).pathname)).toBe('/login/passkey');
}

/** Opens /login and clicks its passkey tile, which opens /login/passkey. */
async function clickLoginTile(page: Page, position: Position): Promise<void> {
  await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}`);
  await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
  await page.locator('[data-dfx-tile="login-with-passkey"]').click();
  await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login/passkey');
}

/** Logout of the app's menu: the DFX session of this browser is gone. */
async function logoutOfDfx(page: Page): Promise<void> {
  await page.locator('button[aria-controls="dfx-navigation-menu"]').click();
  await page.locator('#dfx-navigation-menu').getByRole('button', { name: 'Logout', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken')), { timeout: 15000 })
    .toBeFalsy();
}

/** Opens the partner page without a DFX session, which leads to /login and keeps the page as the sign-in's target. */
async function openPartnerPageSignedOut(page: Page): Promise<void> {
  await page.goto(`${PASSKEY_PAGE_ORIGIN}${PARTNER_PAGE}?lang=en`);
  await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 20000 }).toBe('/login');
  await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toBeVisible({ timeout: 20000 });
  expect(await page.evaluate((key) => window.sessionStorage.getItem(key), LOGIN_RETURN_KEY)).toContain(PARTNER_PAGE);
}

/**
 * A returning customer: the wallet is created on /wallet opened directly and closed (Use another passkey). Watches the
 * login card from the next document on and returns the device, whose browser refuses no prompt for want of a click, and
 * the counter of the passkey sign-ins from now on.
 */
async function signedOutCustomer(
  page: Page,
  position: Position,
): Promise<{ device: VirtualPasskeyDevice; signIns: () => number }> {
  await setPosition(page, position);
  const device = await installPrfAuthenticator(page, { promptByItself: true });
  await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet${entryQuery(position)}`);
  await createWalletHere(page, device);
  await signOutWallet(page);
  await watchLoginCard(page);
  await watchWallet(page);
  return { device, signIns: countPasskeySignIns(page) };
}

/**
 * A returning customer whose device refuses the next prompts (signedOutCustomer): the device stops confirming the user,
 * so every prompt fails as a cancelled browser dialog does (NotAllowedError). Returns the counter of the passkey
 * sign-ins from now on.
 */
async function signedOutReturningCustomer(page: Page, position: Position): Promise<() => number> {
  const { device, signIns } = await signedOutCustomer(page, position);
  await device.setUserVerified(false);
  return signIns;
}

/** Creates a wallet from the choice of /wallet the entry point opened, and checks it in wallet-api. */
async function createWalletHere(
  page: Page,
  device: Awaited<ReturnType<typeof installPrfAuthenticator>>,
): Promise<void> {
  await expectChoice(page);
  await registerWallet(page);
  await expectDesk(page);
  const account = await walletAccountOfCredential(await device.onlyCredentialId());
  expect(account, 'wallet-api registered the passkey the entry point created').toBeDefined();
  expect(account?.revoked_at).toBeNull();
}

test.describe('Passkey wallet entry points', () => {
  test.beforeEach(async () => {
    await ensurePasskeyPage();
  });

  for (const position of POSITIONS) {
    test.describe(`switch walletEntryPoints ${position.name}`, () => {
      test('a direct link to /wallet opens the passkey wallet and a wallet is created there', async ({ page }) => {
        test.setTimeout(120000);
        await setPosition(page, position);
        const device = await installPrfAuthenticator(page);

        await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
        expect(normPath(new URL(page.url()).pathname)).toBe('/wallet');
        await createWalletHere(page, device);
      });

      for (const size of WIDTHS) {
        test(`the home Wallet tile opens /wallet and a wallet is created there (${size.name})`, async ({ page }) => {
          test.setTimeout(120000);
          await setPosition(page, position);
          await page.setViewportSize({ width: size.width, height: size.height });
          const device = await installPrfAuthenticator(page);

          await page.goto(`${PASSKEY_PAGE_ORIGIN}/${entryQuery(position)}`);
          const tile = page.getByAltText('Wallet', { exact: true });
          await expect(tile).toBeVisible({ timeout: 20000 });
          await tile.click();

          await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
          // The tile keeps the query: the internal flag stays with it off, no flag is added with it on.
          expect(new URL(page.url()).searchParams.get('feature')).toBe(position.on ? null : 'Passkey');
          await createWalletHere(page, device);
        });

        test(`the menu entry Wallet opens /wallet and a wallet is created there (${size.name})`, async ({ page }) => {
          test.setTimeout(120000);
          await setPosition(page, position);
          await page.setViewportSize({ width: size.width, height: size.height });
          const device = await installPrfAuthenticator(page);

          await page.goto(`${PASSKEY_PAGE_ORIGIN}/${entryQuery(position)}`);
          await expect(page.getByAltText('Wallet', { exact: true })).toBeVisible({ timeout: 20000 });
          const menu = await openMenu(page);
          await menu.getByText('Wallet', { exact: true }).click();

          await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
          await expect(page.getByRole('navigation')).toHaveCount(0);
          await createWalletHere(page, device);
        });
      }

      // Owner decision of 2026-12-26 (CONTRIBUTING.md, "The passkey prompt of `/wallet`"): /wallet opened directly asks for
      // the passkey without a click. The browser of these cases is left as it is (promptByItself), so the virtual
      // authenticator answers that prompt.
      test('/wallet opened directly opens the wallet of a returning customer without a click', async ({ page }) => {
        test.setTimeout(150000);
        const { signIns } = await signedOutCustomer(page, position);
        await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet${entryQuery(position)}`);
        await expectDesk(page);
        // Positive control of watchWallet, whose absence the cases of /login/passkey check.
        expect(
          await page.evaluate(() => (window as unknown as { __walletShown?: boolean }).__walletShown === true),
          'the open wallet is noticed',
        ).toBe(true);
        expect(signIns(), 'one passkey sign-in, started by the opening').toBe(1);
        expect(await loginCardShown(page), 'the login card never showed').toBe(false);
      });

      // The device refuses the prompt (NotAllowedError, as a dismissed dialog or a browser that wants a click): the
      // choice shows, never the login card, and no second prompt opens by itself; a new opening (a reload) asks once more.
      test('a refused prompt of /wallet opened directly ends on the choice and opens no second prompt', async ({
        page,
      }) => {
        test.setTimeout(150000);
        const signIns = await signedOutReturningCustomer(page, position);
        await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet${entryQuery(position)}`);
        await expectChoice(page);
        await page.waitForTimeout(2000);
        expect(signIns(), 'one passkey sign-in, started by the opening').toBe(1);
        await page.reload();
        await expectChoice(page);
        await page.waitForTimeout(2000);
        expect(signIns(), 'one more passkey sign-in, started by the reload').toBe(2);
        expect(await loginCardShown(page), 'the login card never showed').toBe(false);
      });

      // The Passkey tile of /login leads to /login/passkey, whose prompt opens without the login card and Log in. This device holds no passkey of the site yet: the virtual
      // authenticator refuses the prompt (NotAllowedError), so the choice shows, and the visitor creates a wallet from it.
      // Each login() asks wallet-api for its challenge (authenticate/begin) before the prompt, and the registration uses
      // register/begin, so the one prompt is the only sign-in.
      test('the passkey login tile of /login opens /login/passkey and a wallet is created there', async ({ page }) => {
        test.setTimeout(120000);
        await setPosition(page, position);
        const device = await installPrfAuthenticator(page, { promptByItself: true });
        await watchLoginCard(page);

        await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}`);
        await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
        const tile = page.locator('[data-dfx-tile="login-with-passkey"]');
        await expect(tile).toBeVisible();
        // The name the visitor reads on the tile.
        await expect(tile.locator('.dfx-wallet-auth-choice-label strong')).toHaveText(/^Passkey$/);
        await expect(tile).toHaveAccessibleName(/^Passkey$/);
        const signIns = countPasskeySignIns(page);
        await tile.click();

        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login/passkey');
        expect(new URL(page.url()).searchParams.get('feature')).toBe(position.on ? null : 'Passkey');
        await expectChoice(page);
        expect(signIns(), 'one passkey sign-in, started by the page').toBe(1);
        expect(await loginCardShown(page), 'the login card never showed').toBe(false);
        await page.getByRole('button', { name: 'Create a new wallet' }).click();
        await page.getByRole('button', { name: 'Create wallet' }).click();
        await expectSignedInToDfx(page);
        const account = await walletAccountOfCredential(await device.onlyCredentialId());
        expect(account, 'wallet-api registered the passkey the page created').toBeDefined();
        expect(signIns(), 'no further passkey sign-in').toBe(1);
      });

      // A returning customer (PW-LG-005): the wallet is created on /wallet first, then closed (Use another passkey). The
      // prompt the tile leads to signs in, and the page signs in to DFX and goes on to /buy without another click.
      test('the passkey login tile of /login signs a returning customer in to DFX', async ({ page }) => {
        test.setTimeout(150000);
        const { signIns } = await signedOutCustomer(page, position);
        await clickLoginTile(page, position);
        await expectSignedInToDfx(page);
        expect(signIns(), 'one passkey sign-in, started by the tile').toBe(1);
        expect(await loginCardShown(page), 'the login card never showed between the click and the prompt').toBe(false);
      });

      // PW-LG-007: a returning customer's device refuses the prompt the tile leads to (NotAllowedError, as a cancelled
      // browser dialog or a prompt a browser blocked for want of a gesture). The choice shows, no login card and no
      // error, and no second prompt opens by itself.
      test('a refused prompt of the passkey login tile of /login ends on the choice and opens no second prompt', async ({
        page,
      }) => {
        test.setTimeout(150000);
        const signIns = await signedOutReturningCustomer(page, position);
        await clickLoginTile(page, position);
        await expectChoice(page);
        expect(signIns(), 'one passkey sign-in, started by the tile').toBe(1);
        await page.waitForTimeout(2000);
        expect(signIns(), 'no second passkey sign-in by itself').toBe(1);
        expect(await loginCardShown(page), 'the login card never showed').toBe(false);
      });

      // A typed address or a bookmark of the page works like the tile; the arrow of the header leads to /login. The first
      // prompt waits for the user and is cancelled: after a refused one (setUserVerified(false)) the virtual authenticator
      // refuses every later prompt too (CANCELLED_LAST of passkey-transaction-confirmation.spec.ts).
      test('/login/passkey opened directly signs in to DFX, and its way back leads to /login', async ({ page }) => {
        test.setTimeout(150000);
        const { device, signIns } = await signedOutCustomer(page, position);
        await device.setPresence(false);
        await page.goto(`${PASSKEY_PAGE_ORIGIN}/login/passkey${entryQuery(position)}`);
        await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible({ timeout: 30000 });
        await expect.poll(signIns, { message: 'one passkey sign-in, started by the page', timeout: 15000 }).toBe(1);
        await page.getByRole('button', { name: 'Cancel' }).click();
        await expectChoice(page);
        await page.locator('.dfx-wallet-navigation').getByRole('button', { name: 'Back', exact: true }).click();
        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');

        await device.setPresence(true);
        await page.goto(`${PASSKEY_PAGE_ORIGIN}/login/passkey${entryQuery(position)}`);
        await expectSignedInToDfx(page);
        expect(signIns(), 'one passkey sign-in of the second opening').toBe(2);
      });

      // PW-LG-022: a reload is a new opening of /login/passkey and asks once; Back to /login and Forward to that entry
      // show the choice and open no prompt.
      test('after a dismissed prompt of the passkey login tile of /login a reload asks once more, Back and Forward do not', async ({
        page,
      }) => {
        test.setTimeout(150000);
        const signIns = await signedOutReturningCustomer(page, position);
        await clickLoginTile(page, position);
        await expectChoice(page);
        expect(signIns(), 'one passkey sign-in, started by the tile').toBe(1);

        await page.reload();
        await expectChoice(page);
        expect(signIns(), 'one passkey sign-in of the reload').toBe(2);

        await page.goBack();
        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');
        await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
        await page.goForward();
        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login/passkey');
        await expectChoice(page);
        await page.waitForTimeout(2000);
        expect(signIns(), 'no passkey sign-in after Back and Forward').toBe(2);
      });

      // PW-LG-021: a returning customer's device waits for the user's presence (setPresence(false)), so the prompt the
      // tile leads to stays open behind the preparing view. Cancel gives that prompt up (the app aborts its
      // navigator.credentials call) and shows the choice, no error, and no second prompt opens by itself; with presence
      // back, Log in with existing wallet signs in again and the page goes on to /buy.
      test('Cancel during the prompt of the passkey login tile of /login ends on the choice', async ({ page }) => {
        test.setTimeout(150000);
        const { device, signIns } = await signedOutCustomer(page, position);
        await device.setPresence(false);
        await clickLoginTile(page, position);
        await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible({ timeout: 30000 });
        await expect.poll(signIns, { timeout: 15000 }).toBe(1);
        await page.getByRole('button', { name: 'Cancel' }).click();

        await expectChoice(page);
        await page.waitForTimeout(2000);
        expect(signIns(), 'no second passkey sign-in by itself').toBe(1);

        await device.setPresence(true);
        await page.getByRole('button', { name: 'Log in with existing wallet' }).click();
        await expectSignedInToDfx(page);
        expect(signIns(), 'the second passkey sign-in, started by the click').toBe(2);
      });

      // PW-LG-023: Cancel before the prompt is open. The browser holds wallet-api's challenge request of the sign-in
      // (authenticate/begin) back, Cancel is pressed, then the real answer goes through unchanged: the given-up sign-in
      // opens no prompt (no navigator.credentials.get), the wallet does not open by itself, and a click then signs in.
      test('Cancel of the passkey login tile of /login before its prompt opens no prompt afterwards', async ({
        page,
      }) => {
        test.setTimeout(150000);
        const { signIns } = await signedOutCustomer(page, position);
        const prompts = await countPrompts(page);
        let release: () => void = () => undefined;
        const held = new Promise<void>((next) => (release = next));
        await page.route(
          '**/wallet/authenticate/begin',
          async (route) => {
            await held;
            await route.continue();
          },
          { times: 1 },
        );
        await clickLoginTile(page, position);
        await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible({ timeout: 30000 });
        await expect.poll(signIns, { timeout: 15000 }).toBe(1);
        await page.getByRole('button', { name: 'Cancel' }).click();
        await expectChoice(page);

        release();
        await page.waitForTimeout(3000);
        expect(await prompts(), 'the given-up sign-in opened no prompt').toBe(0);
        await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);

        await page.getByRole('button', { name: 'Log in with existing wallet' }).click();
        await expectSignedInToDfx(page);
        expect(await prompts(), 'one prompt, opened by the click').toBe(1);
        expect(signIns(), 'the second passkey sign-in, started by the click').toBe(2);
      });

      test('an integrator visit with a redirect-uri offers no entry into the passkey wallet', async ({ page }) => {
        await setPosition(page, position);
        // A return target the app accepts (a local page; an https target must be a known partner page).
        const redirect = encodeURIComponent('http://localhost:4000/return');

        await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}&redirect-uri=${redirect}`);
        await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('[data-dfx-tile="login-with-crypto-wallet"]')).toBeVisible();
        // The wallet never returns to the integrator, so no entry of the visit leads into it.
        await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toHaveCount(0);
        await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 15000 });
        await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);

        // /connect offers the DFX Wallet tile without a redirect-uri (the cases below): here only that rule hides it.
        await page.goto(`${PASSKEY_PAGE_ORIGIN}/connect${entryQuery(position)}&redirect-uri=${redirect}`);
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);

        await page.goto(`${PASSKEY_PAGE_ORIGIN}/${entryQuery(position)}&redirect-uri=${redirect}`);
        await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible({ timeout: 20000 });
        await expect(page.getByAltText('Wallet', { exact: true })).toHaveCount(0);
        const menu = await openMenu(page);
        await expect(menu.getByText('Wallet', { exact: true })).toHaveCount(0);
      });

      test('the login wallet selection offers no DFX Wallet, the other wallets in their order', async ({ page }) => {
        await setPosition(page, position);
        const expected = LOGIN_CHOICE;

        // /login -> "crypto wallet" -> the wallet selection, as a visitor gets there.
        await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}`);
        await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
        await expect(page.getByText('Choose a wallet to continue', { exact: true })).toBeVisible({ timeout: 15000 });
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible();
        expect(await selectionTiles(page)).toEqual(expected);
        // Back to the choice of methods: its Passkey tile stays.
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toBeVisible({ timeout: 15000 });

        // /login/wallet, the same selection by its own address.
        await page.goto(`${FRONTEND}/login/wallet${entryQuery(position)}`);
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
        expect(await selectionTiles(page)).toEqual(expected);
      });

      // Other spellings of the login's URLs (a trailing slash, another case), which the router opens on the same screen:
      // for a standalone visitor they are the login's wallet choice without the tile.
      for (const url of [
        { path: '/login/wallet/', viaCryptoWallet: false },
        { path: '/Login/Wallet', viaCryptoWallet: false },
        { path: '/login/', viaCryptoWallet: true },
      ]) {
        test(`${url.path} opens the login wallet selection without the DFX Wallet`, async ({ page }) => {
          await setPosition(page, position);

          await page.goto(`${FRONTEND}${url.path}${entryQuery(position)}`);
          if (url.viaCryptoWallet) {
            await expect(page.getByText('Log in to DFX', { exact: true }).first()).toBeVisible({ timeout: 20000 });
            await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
          }
          await expect(page.getByText('Choose a wallet to continue', { exact: true })).toBeVisible({ timeout: 20000 });
          await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible();
          expect(await selectionTiles(page)).toEqual(LOGIN_CHOICE);
        });
      }

      // Only a standalone visitor gets the other spellings as the login: framed by another site or with an integrator's
      // redirect-uri, /login/wallet/ is compared exactly, as before, while the exact /login/wallet keeps its selection
      // (without the tile, which the frame and redirect-uri rules hide).
      test('/login/wallet/ framed by another site shows the start view as before, /login/wallet its selection', async ({
        page,
      }) => {
        await setPosition(page, position);
        const embedder = await startEmbedder(page);

        const spelled = await embedder.frame(`${FRONTEND}/login/wallet/${entryQuery(position)}`);
        await expect(spelled.locator('[data-dfx-tile="buy"]')).toBeVisible({ timeout: 20000 });
        await expect(spelled.locator('[data-dfx-tile="metamask"]')).toHaveCount(0);

        const exact = await embedder.frame(`${FRONTEND}/login/wallet${entryQuery(position)}`);
        await expect(exact.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
        await expect(exact.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);
      });

      test("/login/wallet/ with an integrator's redirect-uri shows the start view as before, /login/wallet its selection", async ({
        page,
      }) => {
        await setPosition(page, position);
        // A return target the app accepts (a local page; an https target must pass `isKnownReturnTarget`,
        // src/util/return-target.ts).
        const redirect = encodeURIComponent('http://localhost:4000/return');

        await page.goto(`${FRONTEND}/login/wallet/${entryQuery(position)}&redirect-uri=${redirect}`);
        await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('[data-dfx-tile="metamask"]')).toHaveCount(0);

        await page.goto(`${FRONTEND}/login/wallet${entryQuery(position)}&redirect-uri=${redirect}`);
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);
      });

      // The integrator's wallets allowlist with the passkey wallet: the login's selection keeps MetaMask and offers no
      // DFX Wallet tile; /connect, with the same allowlist, offers it.
      test('the wallets allowlist Passkey,MetaMask in the login wallet selection and on /connect', async ({ page }) => {
        await setPosition(page, position);
        const query = `${entryQuery(position)}&wallets=Passkey,MetaMask`;

        await page.goto(`${FRONTEND}/login${query}`);
        await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
        await expect(page.getByText('Choose a wallet to continue', { exact: true })).toBeVisible({ timeout: 20000 });
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible();
        await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);

        await page.goto(`${FRONTEND}/login/wallet${query}`);
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);

        await page.goto(`${FRONTEND}/connect${query}`);
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(1);
      });

      // The older tile grid of the login's wallet selection, which a standalone visitor gets without the wallet card
      // (?borderless=1, ?headless=true; src/components/layout.tsx): MetaMask or Rabby in the grid, no DFX Wallet tile.
      for (const layout of ['borderless=1', 'headless=true']) {
        test(`the login wallet selection as a tile grid with ?${layout} offers no DFX Wallet`, async ({ page }) => {
          await setPosition(page, position);
          const query = `${entryQuery(position)}&${layout}`;
          const dfxWallet = page.locator('img[data-dfx-tile="dfx-passkey-wallet"]');

          await page.goto(`${FRONTEND}/login${query}`);
          await page.locator('img[data-dfx-tile="login-with-crypto-wallet"]').click({ timeout: 20000 });
          await expect(page.locator('img[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
          await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);
          await expect(dfxWallet).toHaveCount(0);

          await page.goto(`${FRONTEND}/login/wallet${query}`);
          await expect(page.locator('img[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
          await expect(page.locator('.dfx-wallet-auth')).toHaveCount(0);
          await expect(dfxWallet).toHaveCount(0);
        });
      }

      test('the DFX Wallet tile of the wallet selection opens /wallet and a wallet is created there', async ({
        page,
      }) => {
        test.setTimeout(120000);
        await setPosition(page, position);
        const device = await installPrfAuthenticator(page);

        // /connect, a wallet selection that offers the DFX Wallet (the login's does not).
        await page.goto(`${PASSKEY_PAGE_ORIGIN}/connect${entryQuery(position)}`);
        const dfxWallet = page.getByRole('button', { name: 'DFX Web Wallet', exact: true });
        await expect(dfxWallet).toBeVisible({ timeout: 15000 });
        await expect(dfxWallet).toHaveAttribute('data-dfx-tile', 'dfx-passkey-wallet');
        await dfxWallet.click();

        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
        await createWalletHere(page, device);
      });

      for (const { lang, label } of [
        { lang: 'en', label: 'DFX Web Wallet' },
        { lang: 'de', label: 'DFX Web Wallet' },
        { lang: 'fr', label: 'DFX Web Wallet' },
        { lang: 'it', label: 'DFX Web Wallet' },
      ]) {
        test(`on a production-like host the wallet selection of /connect offers the DFX Wallet first and it opens /wallet (${lang})`, async ({
          page,
        }) => {
          await setPosition(page, position);
          await page.goto(`${FRONTEND}/connect${entryQuery(position, lang)}`);
          const dfxWallet = page.getByRole('button', { name: label, exact: true });
          await expect(dfxWallet).toBeVisible({ timeout: 20000 });
          await expect(page.locator('[data-dfx-tile]').first()).toHaveAttribute('data-dfx-tile', 'dfx-passkey-wallet');

          await dfxWallet.click();
          await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
        });
      }
    });
  }

  // PW-LG-009: a password account (switch passwordWallet of the app and of wallet-api, followed by passwordWalletOn)
  // gets the same prompt from the tile, after it the password step as after Log in. It runs on the build of the password
  // pair (fixtures/password-wallet.ts) with walletEntryPoints as the switch set of the run holds it: on, the tile shows
  // to every visitor, off, with the internal flag. The wallet is created on
  // /wallet opened directly, not kept unlocked on this device, and closed with Sign out, so only the passkey and the
  // password open it again. That fixture's browser refuses a prompt before the first click; the click on the tile is one.
  test('the passkey login tile of /login leads a password account to its password step', async ({ page }) => {
    test.setTimeout(180000);
    const position = followSwitch('walletEntryPoints') ? ON : OFF;
    if (!(await passwordWalletOn(page))) return;
    const { origin } = await registerPasswordWallet(page, 'E2E password tile', { keepUnlocked: false });
    await signOut(page);

    await watchLoginCard(page);
    const signIns = countPasskeySignIns(page);
    await page.goto(`${origin}/login${entryQuery(position)}`);
    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.locator('[data-dfx-tile="login-with-passkey"]').click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login/passkey');

    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30000 });
    expect(signIns(), 'one passkey sign-in, started by the tile').toBe(1);
    expect(await loginCardShown(page), 'the login card never showed between the click and the prompt').toBe(false);

    // The password step of this page has no way back of its own: the arrow of the header leads to /login and gives the
    // step up. The next click on the tile is a new opening and asks for the passkey again.
    await expect(page.getByTestId('passkey-flow-back')).toHaveCount(0);
    await page.locator('.dfx-wallet-navigation').getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');
    expect(signIns(), 'no second passkey sign-in by itself').toBe(1);

    await page.locator('[data-dfx-tile="login-with-passkey"]').click();
    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30000 });
    await submitPassword(page, PASSWORD);
    await expectSignedInToDfx(page);
    expect(signIns(), 'the second passkey sign-in, started by the second click on the tile').toBe(2);
  });

  // PW-LG-010: a mail account is signed in to DFX in this browser. The page asks before it replaces that session;
  // Cancel keeps it, Continue opens the session of the wallet's own account.
  test('/login/passkey asks before it replaces the DFX session of a mail account', async ({ page }) => {
    test.setTimeout(240000);
    const { signIns } = await signedOutCustomer(page, POSITIONS[0]);
    const email = testEmail('login-passkey-over-session');
    await requestMailLogin(email);
    const mailSession = await completeMailLogin(email);
    const mailAccount = await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 20000);
    trackRow('user_data', mailAccount.id);
    await ensurePasskeyPage();

    const { question, own } = await followAccountChoice(mailSession);
    await openOverSession(page, mailSession);
    expect((await dfxSession(page)).account, 'Cancel keeps the mail account').toBe(mailAccount.id);

    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    const replace = page.getByRole('dialog', { name: question });
    await replace.getByRole('button', { name: own, exact: true }).click();
    const session = await expectSignedInToDfx(page);
    expect(session.account, 'another account than the mail account').not.toBe(mailAccount.id);
    expect(signIns(), 'one passkey sign-in for both').toBe(1);
  });

  // PW-LG-024: DFX does not know the wallet yet. Where the DFX API lets the mail account take a further login address,
  // the page offers to add the wallet to it; where not, it offers only the wallet's own account.
  test('/login/passkey adds a new wallet to the signed-in mail account where the DFX API allows it', async ({
    page,
  }) => {
    test.setTimeout(240000);
    const { signIns } = await signedOutCustomer(page, POSITIONS[0]);
    const email = testEmail('login-passkey-add-to-account');
    await requestMailLogin(email);
    const mailSession = await completeMailLogin(email);
    const mailAccount = await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 20000);
    trackRow('user_data', mailAccount.id);
    await ensurePasskeyPage();

    const { offered, question, own } = await followAccountChoice(mailSession);
    await openOverSession(page, mailSession);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: question });
    await expect(dialog.getByRole('button', { name: own, exact: true })).toBeVisible({ timeout: 30000 });
    const add = dialog.getByRole('button', { name: 'Add to this account', exact: true });
    if (!offered) {
      await expect(add).toHaveCount(0);
      expect((await dfxSession(page)).account).toBe(mailAccount.id);
      return;
    }
    await add.click();
    const session = await expectSignedInToDfx(page);
    expect(session.account, 'the mail account').toBe(mailAccount.id);
    expect(signIns(), 'one passkey sign-in').toBe(1);
  });

  // PW-LG-013: the signed-out partner page sends the visitor to /login and keeps itself as the target of the sign-in for
  // 30 minutes (src/util/login-return.ts). The passkey sign-in returns to it while it is fresh. The page reads the target
  // only once the DFX API accepted the sign-in, so one that expires while that request is under way leads to /buy: the
  // case holds the request back, moves the stored time 31 minutes into the past, and lets the request go on unchanged.
  test('/login/passkey returns to the partner page that asked for the sign-in, and to /buy once that target expired', async ({
    page,
  }) => {
    test.setTimeout(240000);
    const { signIns } = await signedOutCustomer(page, POSITIONS[0]);
    await clickLoginTile(page, POSITIONS[0]);
    const { address } = await expectSignedInToDfx(page);
    // Starting state: the wallet's DFX account is a VipPartner, which only an admin of DFX sets. The next sign-in
    // carries the role.
    await queryRows(`UPDATE "user" SET role = 'VipPartner' WHERE address = $1`, [address]);
    await logoutOfDfx(page);

    await openPartnerPageSignedOut(page);
    await page.locator('[data-dfx-tile="login-with-passkey"]').click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 60000 }).toBe(PARTNER_PAGE);
    await expect(page.getByRole('button', { name: 'Assign by address', exact: true })).toBeVisible({ timeout: 20000 });
    expect((await dfxSession(page)).address, 'signed in with the wallet').toBe(address);
    expect(signIns(), 'one passkey sign-in per click on the tile').toBe(2);
    await logoutOfDfx(page);

    await openPartnerPageSignedOut(page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((next) => (release = next));
    let dfxSignIns = 0;
    await page.route(/\/v1\/auth(\?|$)/, async (route) => {
      if (route.request().method() === 'POST') {
        dfxSignIns += 1;
        await held;
      }
      await route.continue();
    });
    await page.locator('[data-dfx-tile="login-with-passkey"]').click();
    await expect.poll(() => dfxSignIns, { message: 'the DFX sign-in is under way', timeout: 60000 }).toBe(1);
    await page.evaluate((key) => {
      const target = JSON.parse(window.sessionStorage.getItem(key) as string) as { path: string; at: number };
      window.sessionStorage.setItem(key, JSON.stringify({ ...target, at: target.at - 31 * 60 * 1000 }));
    }, LOGIN_RETURN_KEY);
    release();
    expect((await expectSignedInToDfx(page)).address, 'signed in with the wallet').toBe(address);
    expect(signIns(), 'one passkey sign-in per click on the tile').toBe(3);
  });

  // PW-LG-018: the DFX logout closes the wallet the passkey sign-in left open in this tab. /wallet, opened next without a
  // page load, shows its login card and opens no prompt by itself; Log in opens the wallet again.
  test('after a DFX logout /wallet shows the login card and opens no passkey prompt by itself', async ({ page }) => {
    test.setTimeout(150000);
    const { signIns } = await signedOutCustomer(page, POSITIONS[0]);
    await clickLoginTile(page, POSITIONS[0]);
    await expectSignedInToDfx(page);
    await logoutOfDfx(page);

    await openInApp(page, '/wallet?lang=en');
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(2000);
    expect(signIns(), 'no passkey sign-in by itself after the logout').toBe(1);
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expectDesk(page);
    expect(signIns(), 'the second passkey sign-in, started by the click').toBe(2);
  });

  if (POSITIONS.includes(OFF)) {
    test('with the switch off a normal visitor sees no entry point', async ({ page }) => {
      await setPosition(page, OFF);

      await page.goto(`${PASSKEY_PAGE_ORIGIN}/?lang=en`);
      await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeAttached({ timeout: 20000 });
      await expect(page.getByAltText('Wallet', { exact: true })).toHaveCount(0);
      const menu = await openMenu(page);
      await expect(menu.getByText('Wallet', { exact: true })).toHaveCount(0);

      await page.goto(`${PASSKEY_PAGE_ORIGIN}/login?lang=en`);
      await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible({ timeout: 20000 });
      await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toHaveCount(0);

      // The DFX Wallet tile on /connect, a selection that offers it (the login's never does).
      await page.goto(`${FRONTEND}/connect?lang=en`);
      await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
      await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);

      // Positive control: the same selection with the internal flag shows the tile, so its absence above is the switch's.
      await page.goto(`${FRONTEND}/connect?feature=Passkey&lang=en`);
      await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
      await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(1);
    });
  }
});
