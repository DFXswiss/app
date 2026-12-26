/**
 * The entry points of the passkey wallet in the main app (switch `walletEntryPoints`, which gates these four entries
 * and nothing else): the home Wallet tile, the menu entry Wallet, the passkey login tile of /login and the DFX Wallet
 * tile of the wallet selection. With the switch on they show to every visitor of the standalone app without
 * `?feature=Passkey`. With it off the app behaves as before the switch: a normal visitor sees no entry, the internal
 * way stays (a direct link to /wallet, and the entries with `?feature=Passkey`).
 *
 * Every case inside the loop over the positions runs in the position of the switch set of the run
 * (fixtures/feature-switches.ts), and with the test switch set, where the switch is on, in both positions; two cases
 * after it run once: the case of a password account and "with the switch off a normal visitor sees no entry point".
 * Real tests: the real frontend, front-api, wallet-api with its own Postgres and a Chromium virtual authenticator
 * with the PRF extension (fixtures/passkey-wallet.ts). Each case starts where a visitor starts and uses the entry
 * point the visitor has in that position. The cases that call `createWalletHere` create a wallet from there with a
 * real WebAuthn ceremony, and the outcome is checked on the screen and in wallet-api's table of passkeys; the other
 * cases check which tiles the screen offers (their order, Back, with the integrator's wallets allowlist
 * Passkey,MetaMask, in the older tile grid of ?borderless=1 and ?headless=true), which view another spelling of a
 * login URL (/login/, /login/wallet/, /Login/Wallet) opens, also framed by another site (fixtures/embedder.ts) or
 * with an integrator's redirect-uri, or that the entry reaches /wallet. The cases of the returning customer (also
 * with a dismissed prompt and with a prompt held open for Cancel, setPresence of the device) create the wallet on
 * /wallet opened directly first and then sign in again through the passkey tile of /login. The case of a password
 * account runs with the switch as the set of the run holds it, on the build of the password pair with a passkey
 * without PRF (fixtures/password-wallet.ts), and follows the password wallet as that fixture does. That build is an
 * isolated loc build (compose.yml, PASSWORD_ENV): built for its local API, but with the switch set of the run like
 * every build of the harness, so tilePromptOn() holds for it too; as for the other specs on that build, the file sets
 * the browser's resolver rules for the hosted names (HOSTED_RESOLVER_ARGS of fixtures/hosted-wallet.ts). In a build
 * of the test switch set the position off is switched off by each case itself with the runtime override
 * `window.__dfxWalletEntryPointsOff`, which only a development build and a build of the test switch set read
 * (src/hooks/feature-flag.hook.ts); with the switch set prd the build itself has the position of prd.json. The
 * passkey tile cases follow the switch `walletPasskeyTilePrompt` of the set, and with the test switch set one case
 * switches it off with `window.__dfxWalletPasskeyTilePromptOff` (src/components/home/wallet/passkey-login-start.ts)
 * in the same way.
 *
 * The login's wallet selection (/login -> Crypto wallet, /login/wallet) never offers the DFX Wallet tile; the other
 * wallet selections whose tile list holds dfx-passkey-wallet do. So the DFX Wallet tile is used, and the rules that
 * hide it (the redirect-uri, `walletEntryPoints` off) are checked, on /connect.
 *
 * Owns no route: /, /login, /login/wallet, /connect and /wallet are claimed by auth.spec.ts
 * (registry/auth-account.ts).
 *
 * The page host decides one thing here: on `localhost` (the loc relying party, the host where this spec creates its
 * passkey wallets but the password account's) the DFX Wallet tile of the wallet selection shows anyway
 * (`openOnTestNetwork`) in every selection whose tile list holds it but the login's, so its position of the switch is
 * checked on `frontend.e2e.test`, which the app treats like the production host. The framed and widget cases are
 * auth.spec.ts ("a third-party page that frames the app never gets the passkey wallet") and the unit tests: an
 * embedded app shows no entry point in either position.
 */

import type { Page } from '@playwright/test';
import { expect, normPath, test } from './fixtures';
import { startEmbedder } from './fixtures/embedder';
import { appSwitch, followSwitch, RUNTIME_SWITCH_OFF_ANNOTATION, runSwitchSet } from './fixtures/feature-switches';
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
  leavePasswordStep,
  loginWithPassword,
  passwordWalletOn,
  registerPasswordWallet,
  signOut,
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

const WIDTHS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

type Position = { name: 'on' | 'off'; on: boolean };
const ON: Position = { name: 'on', on: true };
const OFF: Position = { name: 'off', on: false };

/** The position of the switch in the set the build used (fixtures/feature-switches.ts). */
const SET_POSITION = appSwitch('walletEntryPoints');

/**
 * The positions a case can reach: the one of the set, and, in a build of the test switch set with the switch on, off as
 * well through the runtime override, which only a development build and a build of test.json read. Each position is
 * defined only where it can be reached: a case that is not defined is not skipped either.
 */
const POSITIONS: Position[] = SET_POSITION ? (runSwitchSet() === 'test' ? [ON, OFF] : [ON]) : [OFF];

/** The query a visitor of that position comes with: none with the switch on, the internal flag with it off. */
function entryQuery(position: Position, lang = 'en'): string {
  return position.on ? `?lang=${lang}` : `?feature=Passkey&lang=${lang}`;
}

/**
 * Sets the switch for every document of this page: as the set of the run holds it (recorded on the case, followSwitch),
 * or off with the runtime override where the set has it on.
 */
async function setPosition(page: Page, position: Position): Promise<void> {
  if (position.on === SET_POSITION) {
    followSwitch('walletEntryPoints');
    return;
  }
  await page.addInitScript(() => {
    (window as unknown as { __dfxWalletEntryPointsOff?: boolean }).__dfxWalletEntryPointsOff = true;
  });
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
 * a moment only (the Passkey tile of /login opens the passkey prompt instead of it).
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

/**
 * Whether the passkey tile of /login asks /wallet for the prompt: the switch `walletPasskeyTilePrompt` of the set of the
 * run, followed and recorded for the running case.
 */
function tilePromptOn(): boolean {
  return followSwitch('walletPasskeyTilePrompt');
}

/**
 * The passkey tile of /login clicked, and the login form of /wallet it opens: only while walletPasskeyTilePrompt is
 * off (by the switch set of the run or its runtime override) and no fresh sign-in target waits; the callers call it only
 * then.
 */
async function openLoginTile(page: Page, position: Position): Promise<void> {
  await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}`);
  await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
  await page.locator('[data-dfx-tile="login-with-passkey"]').click();
  await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
  expect(new URL(page.url()).searchParams.get('feature')).toBe(position.on ? null : 'Passkey');
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
}

/** Opens /login and clicks its passkey tile, which leaves /login for /wallet. */
async function clickLoginTile(page: Page, position: Position): Promise<void> {
  await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}`);
  await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
  await page.locator('[data-dfx-tile="login-with-passkey"]').click();
  await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
}

/**
 * A returning customer: the wallet is created on /wallet opened directly and closed (Use another passkey). Watches the
 * login card from the next document on and returns the device and the counter of the passkey sign-ins from now on.
 */
async function signedOutCustomer(
  page: Page,
  position: Position,
): Promise<{ device: VirtualPasskeyDevice; signIns: () => number }> {
  await setPosition(page, position);
  const device = await installPrfAuthenticator(page);
  await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet${entryQuery(position)}`);
  await createWalletHere(page, device);
  await signOutWallet(page);
  await watchLoginCard(page);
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

/** Creates a wallet from the passkey login form the entry point opened, and checks it in wallet-api. */
async function createWalletHere(
  page: Page,
  device: Awaited<ReturnType<typeof installPrfAuthenticator>>,
): Promise<void> {
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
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

      // Product owner order of 2026-12-17, switch walletPasskeyTilePrompt as the test switch set holds it: on, the
      // click is the choice of the passkey sign-in, so /wallet opens the passkey prompt without its login card and
      // Log in. This device holds no passkey of the site yet: the virtual authenticator refuses the prompt
      // (NotAllowedError), so the login card shows with its own Log in, as for a prompt a browser blocked; its Log in
      // leads to the choice, and the visitor creates a wallet from it. Off, the login card shows at once. Each login()
      // asks wallet-api for its challenge (authenticate/begin) before the prompt, and the registration uses
      // register/begin, so the tile's prompt is sign-in 1 and the Log in's sign-in 2.
      test('the passkey login tile of /login opens /wallet as walletPasskeyTilePrompt says and a wallet is created there', async ({
        page,
      }) => {
        test.setTimeout(120000);
        await setPosition(page, position);
        const device = await installPrfAuthenticator(page);
        await watchLoginCard(page);
        if (!tilePromptOn()) {
          await openLoginTile(page, position);
          await createWalletHere(page, device);
          return;
        }

        await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}`);
        await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
        const tile = page.locator('[data-dfx-tile="login-with-passkey"]');
        await expect(tile).toBeVisible();
        // The name the visitor reads on the tile.
        await expect(tile.locator('.dfx-wallet-auth-choice-label strong')).toHaveText(/^Passkey$/);
        await expect(tile).toHaveAccessibleName(/^Passkey$/);
        const signIns = countPasskeySignIns(page);
        await tile.click();

        // Without a fresh sign-in target the tile leaves /login for /wallet, which opens the passkey prompt itself.
        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
        expect(new URL(page.url()).searchParams.get('feature')).toBe(position.on ? null : 'Passkey');
        await expect(page.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
        await expect(page.getByText('Do you already have a DFX wallet?')).toHaveCount(0);
        expect(signIns(), 'one passkey sign-in, started by the tile').toBe(1);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page.getByText('Do you already have a DFX wallet?')).toBeVisible({ timeout: 30000 });
        expect(signIns(), 'the second passkey sign-in, started by Log in').toBe(2);
        await page.getByRole('button', { name: 'Create a new wallet' }).click();
        await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
        await page.getByRole('button', { name: 'Create wallet' }).click();
        await expectDesk(page);
        const account = await walletAccountOfCredential(await device.onlyCredentialId());
        expect(account, 'wallet-api registered the passkey the entry point created').toBeDefined();
        expect(account?.revoked_at).toBeNull();
      });

      // A returning customer (PW-LG-005), switch walletPasskeyTilePrompt as the test switch set holds it. The wallet
      // is created first on /wallet opened directly, then closed (Use another passkey). On, the prompt the tile asks
      // for signs in and the wallet opens without another click; off, the login card's Log in does it.
      test('the passkey login tile of /login opens the wallet of a returning customer as walletPasskeyTilePrompt says', async ({
        page,
      }) => {
        test.setTimeout(150000);
        await setPosition(page, position);
        const device = await installPrfAuthenticator(page);
        await page.goto(`${PASSKEY_PAGE_ORIGIN}/wallet${entryQuery(position)}`);
        await createWalletHere(page, device);
        // Use another passkey: the wallet closes, also for the next load, so only a passkey prompt opens it again.
        await signOutWallet(page);

        await watchLoginCard(page);
        const signIns = countPasskeySignIns(page);
        if (!tilePromptOn()) {
          await openLoginTile(page, position);
          await page.getByRole('button', { name: 'Log in' }).click();
          await expectDesk(page);
          expect(signIns(), 'one passkey sign-in, started by Log in').toBe(1);
          return;
        }
        await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}`);
        await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
        await page.locator('[data-dfx-tile="login-with-passkey"]').click();
        await expectDesk(page);
        expect(normPath(new URL(page.url()).pathname)).toBe('/wallet');
        expect(signIns(), 'one passkey sign-in, started by the tile').toBe(1);
        expect(await loginCardShown(page), 'the login card never showed between the click and the prompt').toBe(false);
      });

      // PW-LG-007: a returning customer's device refuses the prompt the tile asks for (NotAllowedError, as a cancelled
      // browser dialog or a prompt Safari blocked for want of a gesture). The login form shows with its own Log in, no
      // choice and no error, and no second prompt opens by itself. With walletPasskeyTilePrompt off the tile opens the
      // login form and no prompt. This case drives NotAllowedError only: the prompt follows the click within Chromium's
      // transient user activation, and nothing here delays it past that window, so the expired activation
      // ('user-activation-missing') is not driven.
      test('a refused prompt of the passkey login tile of /login ends on the login form and opens no second prompt', async ({
        page,
      }) => {
        test.setTimeout(150000);
        const signIns = await signedOutReturningCustomer(page, position);
        if (!tilePromptOn()) {
          await openLoginTile(page, position);
          expect(signIns(), 'no passkey sign-in before Log in').toBe(0);
          return;
        }
        await clickLoginTile(page, position);
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
        await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
        await expect(page.getByText('Do you already have a DFX wallet?')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
        await expect(page.getByText(GENERIC_ERROR)).toHaveCount(0);
        expect(signIns(), 'one passkey sign-in, started by the tile').toBe(1);
        await page.waitForTimeout(2000);
        expect(signIns(), 'no second passkey sign-in by itself').toBe(1);
      });

      // PW-LG-022: after the refused prompt the history entry of /wallet holds no request any more, so a reload,
      // Back to /login and Forward to /wallet show the login form and open no prompt. The visible login form is the
      // end state: while a request waits, the preparing view stands in its place. No test runs a reload before the
      // wallet screen loaded: the unit tests of connect-passkey.test.tsx mount the screen with the request in the
      // history state, as a load does, but reload only after the screen loaded.
      test('after a dismissed prompt of the passkey login tile of /login a reload, Back and Forward open no prompt', async ({
        page,
      }) => {
        test.setTimeout(150000);
        const signIns = await signedOutReturningCustomer(page, position);
        if (!tilePromptOn()) {
          await openLoginTile(page, position);
          expect(signIns(), 'no passkey sign-in before Log in').toBe(0);
          return;
        }
        await clickLoginTile(page, position);
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
        expect(signIns(), 'one passkey sign-in, started by the tile').toBe(1);

        await page.reload();
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
        expect(signIns(), 'no passkey sign-in after the reload').toBe(1);

        await page.goBack();
        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/login');
        await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
        await page.goForward();
        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
        expect(signIns(), 'no passkey sign-in after Back and Forward').toBe(1);
      });

      // PW-LG-021: a returning customer's device waits for the user's presence (setPresence(false)), so the prompt the
      // tile asks for stays open behind the preparing view. Cancel gives that prompt up (the app aborts its
      // navigator.credentials call) and starts the wallet over on its login form with its own Log in, no choice and no
      // error, and no second prompt opens by itself; with presence back, Log in signs in again and opens the wallet.
      // With walletPasskeyTilePrompt off the tile opens the login form and no prompt.
      test('Cancel during the prompt of the passkey login tile of /login ends on the login form', async ({ page }) => {
        test.setTimeout(150000);
        const { device, signIns } = await signedOutCustomer(page, position);
        if (!tilePromptOn()) {
          await openLoginTile(page, position);
          expect(signIns(), 'no passkey sign-in before Log in').toBe(0);
          return;
        }
        await device.setPresence(false);
        await clickLoginTile(page, position);
        await expect(page.getByText('Preparing your login…', { exact: true })).toBeVisible({ timeout: 30000 });
        await expect.poll(signIns, { timeout: 15000 }).toBe(1);
        await page.getByRole('button', { name: 'Cancel' }).click();

        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
        await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
        await expect(page.getByText('Do you already have a DFX wallet?')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
        await expect(page.getByText(GENERIC_ERROR)).toHaveCount(0);
        await page.waitForTimeout(2000);
        expect(signIns(), 'no second passkey sign-in by itself').toBe(1);

        await device.setPresence(true);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expectDesk(page);
        expect(signIns(), 'the second passkey sign-in, started by Log in').toBe(2);
      });

      // PW-LG-023: Cancel before the prompt is open. The browser holds wallet-api's challenge request of the tile's
      // sign-in (authenticate/begin) back, Cancel is pressed, then the real answer goes through unchanged: the given-up
      // sign-in opens no prompt (no navigator.credentials.get), the wallet does not open by itself, and Log in then
      // signs in. With walletPasskeyTilePrompt off the tile opens the login form and no prompt.
      test('Cancel of the passkey login tile of /login before its prompt opens no prompt afterwards', async ({
        page,
      }) => {
        test.setTimeout(150000);
        const { signIns } = await signedOutCustomer(page, position);
        if (!tilePromptOn()) {
          await openLoginTile(page, position);
          expect(signIns(), 'no passkey sign-in before Log in').toBe(0);
          return;
        }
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
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });

        release();
        await page.waitForTimeout(3000);
        expect(await prompts(), 'the given-up sign-in opened no prompt').toBe(0);
        await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();

        await page.getByRole('button', { name: 'Log in' }).click();
        await expectDesk(page);
        expect(await prompts(), 'one prompt, opened by Log in').toBe(1);
        expect(signIns(), 'the second passkey sign-in, started by Log in').toBe(2);
      });

      // PW-LG-020: the switch walletPasskeyTilePrompt off, by its runtime override, as a build with the switch off has
      // it. Only a build of the test switch set reads the override; where the set itself holds the switch off, the tile
      // cases above prove that position. The tile is a plain link to /wallet, whose login card asks for Log in before
      // any prompt.
      if (runSwitchSet() === 'test' && appSwitch('walletPasskeyTilePrompt')) {
        test('with walletPasskeyTilePrompt off the passkey login tile of /login opens the login form of /wallet and a wallet is created there', async ({
          page,
        }) => {
          test.setTimeout(120000);
          await setPosition(page, position);
          await page.addInitScript(() => {
            (window as unknown as { __dfxWalletPasskeyTilePromptOff?: boolean }).__dfxWalletPasskeyTilePromptOff = true;
          });
          test
            .info()
            .annotations.push({ type: RUNTIME_SWITCH_OFF_ANNOTATION, description: 'walletPasskeyTilePrompt=off' });
          const device = await installPrfAuthenticator(page);
          const signIns = countPasskeySignIns(page);

          await openLoginTile(page, position);
          expect(signIns(), 'no passkey sign-in before Log in').toBe(0);
          await createWalletHere(page, device);
        });
      }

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
        const dfxWallet = page.getByRole('button', { name: 'DFX Bitcoin Wallet', exact: true });
        await expect(dfxWallet).toBeVisible({ timeout: 15000 });
        await expect(dfxWallet).toHaveAttribute('data-dfx-tile', 'dfx-passkey-wallet');
        await dfxWallet.click();

        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
        await createWalletHere(page, device);
      });

      for (const { lang, label } of [
        { lang: 'en', label: 'DFX Bitcoin Wallet' },
        { lang: 'de', label: 'DFX Bitcoin Wallet' },
        { lang: 'fr', label: 'Portefeuille Bitcoin DFX' },
        { lang: 'it', label: 'Portafoglio Bitcoin DFX' },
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
  // gets the same prompt from the tile: the same login as Log in, after it the password step as after Log in. It runs
  // on the build of the password pair (fixtures/password-wallet.ts) with walletEntryPoints as the switch set of the run
  // holds it: on, the tile shows to every visitor, off, with the internal flag. The wallet is created on /wallet opened
  // directly, not kept unlocked on this device, and closed with Sign out, so only the passkey and the password open it
  // again. With walletPasskeyTilePrompt off the tile opens the login form, and its Log in leads to the same password
  // step.
  test('the passkey login tile of /login leads a password account to its password step as walletPasskeyTilePrompt says', async ({
    page,
  }) => {
    test.setTimeout(180000);
    if (!(await passwordWalletOn(page))) return;
    const { origin } = await registerPasswordWallet(page, 'E2E password tile', { keepUnlocked: false });
    await signOut(page);

    const position = followSwitch('walletEntryPoints') ? ON : OFF;
    await watchLoginCard(page);
    const signIns = countPasskeySignIns(page);
    await page.goto(`${origin}/login${entryQuery(position)}`);
    await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.locator('[data-dfx-tile="login-with-passkey"]').click();
    await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
    if (!tilePromptOn()) {
      await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
      expect(signIns(), 'no passkey sign-in before Log in').toBe(0);
      await loginWithPassword(page);
      return;
    }

    await expect(page.getByRole('heading', { name: UNLOCK_HEADING })).toBeVisible({ timeout: 30000 });
    expect(signIns(), 'one passkey sign-in, started by the tile').toBe(1);
    expect(await loginCardShown(page), 'the login card never showed between the click and the prompt').toBe(false);

    // Back of the password step leads to the login form, and no second prompt opens by itself.
    await leavePasswordStep(page);
    await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30000 });
    expect(signIns(), 'no second passkey sign-in by itself').toBe(1);

    await loginWithPassword(page);
    expect(normPath(new URL(page.url()).pathname)).toBe('/wallet');
    expect(signIns(), 'the second passkey sign-in, started by Log in').toBe(2);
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
