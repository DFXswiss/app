/**
 * The entry points of the passkey wallet in the main app (switch `walletEntryPoints`, which gates these four entries and
 * nothing else): the home Wallet tile, the menu entry Wallet, the passkey login tile of /login and the DFX Wallet tile
 * of the wallet selection. With the switch on they show to every visitor of the standalone app without
 * `?feature=Passkey`. With it off the app behaves as before the switch: a normal visitor sees no entry, the internal
 * way stays (a direct link to /wallet, and the entries with `?feature=Passkey`).
 *
 * Every case inside the loop over the positions runs in both positions of the switch; the case "with the switch off a
 * normal visitor sees no entry point" after it runs only with the switch off. Real tests: the real frontend (built with the test switch set
 * test.json, where the switch is on), front-api, wallet-api with its own Postgres and a Chromium virtual authenticator
 * with the PRF extension (fixtures/passkey-wallet.ts). Each case starts where a visitor starts and uses the entry point
 * the visitor has in that position. The cases that call `createWalletHere` create a wallet from there with a real
 * WebAuthn ceremony, and the outcome is checked on the screen and in wallet-api's table of passkeys; the other cases
 * check which tiles the screen offers (their order, Back, with the integrator's wallets allowlist Passkey,MetaMask),
 * which view another spelling of a login URL (/login/, /login/wallet/, /Login/Wallet, /login/%77allet) opens, also
 * framed by another site (fixtures/embedder.ts) or with an integrator's redirect-uri (those two with
 * loginWalletChoiceWithoutPasskey as test.json holds it), or that the entry reaches /wallet. The position off is switched off by each case itself
 * with the runtime override `window.__dfxWalletEntryPointsOff`, which only a development build and a build of the test
 * switch set read (src/hooks/feature-flag.hook.ts).
 *
 * The switch `loginWalletChoiceWithoutPasskey` (on in test.json) takes the DFX Wallet tile out of the login's wallet
 * selection (/login -> Crypto wallet, /login/wallet) only. Both of its positions run here: as test.json holds it, and
 * off with the runtime override `window.__dfxLoginWalletChoiceWithoutPasskeyOff`, which switches it off and never on,
 * under the same condition as `__dfxWalletEntryPointsOff` (src/hooks/feature-flag.hook.ts). The cases that prove another
 * rule hides the tile in the login's selection (the redirect-uri, `walletEntryPoints` off) switch the hiding off first,
 * so the tile they expect to miss would show without that rule.
 *
 * Owns no route: /, /login, /login/wallet, /connect and /wallet are claimed by auth.spec.ts (registry/auth-account.ts).
 *
 * The page host decides one thing here: on `localhost` (the loc relying party, the host where this spec creates its
 * wallets) the DFX Wallet tile of the wallet selection shows anyway (`openOnTestNetwork`) in every
 * selection but the login's, and in the login's only with `loginWalletChoiceWithoutPasskey` switched off, so its
 * position of the switch is checked on `frontend.e2e.test`, which the app treats like the production host. The
 * framed and widget cases are auth.spec.ts ("a third-party page that frames the app never gets the passkey wallet")
 * and the unit tests: an embedded app shows no entry point in either position.
 */

import type { Page } from '@playwright/test';
import { expect, normPath, test } from './fixtures';
import { startEmbedder } from './fixtures/embedder';
import { testSwitch } from './fixtures/feature-switches';
import { expectDesk, installPrfAuthenticator, PASSKEY_PAGE_ORIGIN, registerWallet } from './fixtures/passkey-wallet';
import { walletAccountOfCredential } from './fixtures/wallet-api';
import { ensurePasskeyPage } from './passkey-virtual-authenticator';

const FRONTEND = process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test';

const WIDTHS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

type Position = { name: 'on' | 'off'; on: boolean };
const POSITIONS: Position[] = [
  { name: 'on', on: true },
  { name: 'off', on: false },
];

/** The query a visitor of that position comes with: none with the switch on, the internal flag with it off. */
function entryQuery(position: Position, lang = 'en'): string {
  return position.on ? `?lang=${lang}` : `?feature=Passkey&lang=${lang}`;
}

/** Sets the switch for every document of this page: off with the runtime override, on as test.json holds it. */
async function setPosition(page: Page, position: Position): Promise<void> {
  if (position.on) return;
  await page.addInitScript(() => {
    (window as unknown as { __dfxWalletEntryPointsOff?: boolean }).__dfxWalletEntryPointsOff = true;
  });
}

/** Switches loginWalletChoiceWithoutPasskey off for every document of this page: the login's selection hides nothing. */
async function showLoginChoicePasskey(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (
      window as unknown as { __dfxLoginWalletChoiceWithoutPasskeyOff?: boolean }
    ).__dfxLoginWalletChoiceWithoutPasskeyOff = true;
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
  test.beforeAll(() => {
    // The harness builds with test.json; the position on needs the switch there as the file holds it.
    expect(testSwitch('walletEntryPoints'), 'test.json sets walletEntryPoints on').toBe(true);
  });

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

      test('the passkey login tile of /login opens /wallet and a wallet is created there', async ({ page }) => {
        test.setTimeout(120000);
        await setPosition(page, position);
        const device = await installPrfAuthenticator(page);

        await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}`);
        await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 20000 });
        const tile = page.locator('[data-dfx-tile="login-with-passkey"]');
        await expect(tile).toBeVisible();
        // The name the visitor reads on the tile.
        await expect(tile.locator('.dfx-wallet-auth-choice-label strong')).toHaveText(/^Passkey$/);
        await expect(tile).toHaveAccessibleName(/^Passkey$/);
        await tile.click();

        // A link like the other entries: the wallet opens on its own page, never as a sign-in in place on /login.
        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
        expect(new URL(page.url()).searchParams.get('feature')).toBe(position.on ? null : 'Passkey');
        await expect(page.getByText('Log in to DFX', { exact: true })).toHaveCount(0);
        await createWalletHere(page, device);
      });

      test('an integrator visit with a redirect-uri offers no entry into the passkey wallet', async ({ page }) => {
        await setPosition(page, position);
        // Without the redirect-uri the login's selection would show the DFX Wallet tile: only that rule hides it here.
        await showLoginChoicePasskey(page);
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

        await page.goto(`${PASSKEY_PAGE_ORIGIN}/${entryQuery(position)}&redirect-uri=${redirect}`);
        await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible({ timeout: 20000 });
        await expect(page.getByAltText('Wallet', { exact: true })).toHaveCount(0);
        const menu = await openMenu(page);
        await expect(menu.getByText('Wallet', { exact: true })).toHaveCount(0);
      });

      test('the login wallet selection offers the DFX Wallet as loginWalletChoiceWithoutPasskey says', async ({
        page,
      }) => {
        await setPosition(page, position);
        // The login's wallet selection as test.json holds the switch: without the tile while it is on, the other
        // wallets in their order.
        const expected = testSwitch('loginWalletChoiceWithoutPasskey')
          ? LOGIN_CHOICE
          : ['dfx-passkey-wallet', ...LOGIN_CHOICE];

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

      // Other spellings of the login's URLs (a trailing slash, another case), which the router opens on the same screen.
      // With loginWalletChoiceWithoutPasskey on they are the login's wallet choice without the tile; with it off the app
      // compares them exactly, as before, so they show the start view without a sign-in step.
      for (const url of [
        { path: '/login/wallet/', viaCryptoWallet: false },
        { path: '/Login/Wallet', viaCryptoWallet: false },
        { path: '/login/%77allet', viaCryptoWallet: false },
        { path: '/login/', viaCryptoWallet: true },
      ]) {
        test(`${url.path} opens the login wallet selection without the DFX Wallet as test.json holds loginWalletChoiceWithoutPasskey`, async ({
          page,
        }) => {
          expect(testSwitch('loginWalletChoiceWithoutPasskey'), 'test.json sets the switch on').toBe(true);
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

        test(`${url.path} with loginWalletChoiceWithoutPasskey off shows the start view as before`, async ({
          page,
        }) => {
          await setPosition(page, position);
          await showLoginChoicePasskey(page);

          await page.goto(`${FRONTEND}${url.path}${entryQuery(position)}`);
          await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible({ timeout: 20000 });
          await expect(page.locator('.dfx-wallet-auth-choices')).toHaveCount(0);
          await expect(page.locator('[data-dfx-tile="login-with-crypto-wallet"]')).toHaveCount(0);
          await expect(page.locator('[data-dfx-tile="metamask"]')).toHaveCount(0);
          await expect(page.getByText('Choose a wallet to continue', { exact: true })).toHaveCount(0);
        });
      }

      // Only a standalone visitor gets the other spellings as the login: framed by another site or with an integrator's
      // redirect-uri, /login/wallet/ is compared exactly, as before, also with loginWalletChoiceWithoutPasskey on, while
      // the exact /login/wallet keeps its selection (without the tile, which the frame and redirect-uri rules hide).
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
        // A return target the app accepts (a local page; an https target must be a known partner page).
        const redirect = encodeURIComponent('http://localhost:4000/return');

        await page.goto(`${FRONTEND}/login/wallet/${entryQuery(position)}&redirect-uri=${redirect}`);
        await expect(page.locator('[data-dfx-tile="buy"]')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('[data-dfx-tile="metamask"]')).toHaveCount(0);

        await page.goto(`${FRONTEND}/login/wallet${entryQuery(position)}&redirect-uri=${redirect}`);
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
        await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);
      });

      // The integrator's wallets allowlist with the passkey wallet: the login's selection keeps MetaMask, and the DFX
      // Wallet tile only while loginWalletChoiceWithoutPasskey hides nothing.
      for (const hiding of [
        { name: 'as test.json holds loginWalletChoiceWithoutPasskey', off: false },
        { name: 'with loginWalletChoiceWithoutPasskey off', off: true },
      ]) {
        test(`the wallets allowlist Passkey,MetaMask in the login wallet selection ${hiding.name}`, async ({
          page,
        }) => {
          await setPosition(page, position);
          if (hiding.off) await showLoginChoicePasskey(page);
          const expected = hiding.off || !testSwitch('loginWalletChoiceWithoutPasskey') ? 1 : 0;
          const query = `${entryQuery(position)}&wallets=Passkey,MetaMask`;

          await page.goto(`${FRONTEND}/login${query}`);
          await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
          await expect(page.getByText('Choose a wallet to continue', { exact: true })).toBeVisible({ timeout: 20000 });
          await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible();
          await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(expected);

          await page.goto(`${FRONTEND}/login/wallet${query}`);
          await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
          await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(expected);
        });
      }

      test('with loginWalletChoiceWithoutPasskey off the DFX Wallet tile of /login -> Crypto wallet opens /wallet and a wallet is created there', async ({
        page,
      }) => {
        test.setTimeout(120000);
        await setPosition(page, position);
        await showLoginChoicePasskey(page);
        const device = await installPrfAuthenticator(page);

        await page.goto(`${PASSKEY_PAGE_ORIGIN}/login${entryQuery(position)}`);
        await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click();
        await expect(page.getByText('Choose a wallet to continue', { exact: true })).toBeVisible({ timeout: 15000 });
        expect(await selectionTiles(page)).toEqual(['dfx-passkey-wallet', ...LOGIN_CHOICE]);
        const dfxWallet = page.getByRole('button', { name: 'DFX Bitcoin Wallet', exact: true });
        await dfxWallet.click();

        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
        await createWalletHere(page, device);
      });

      test('with loginWalletChoiceWithoutPasskey off /login/wallet on a production-like host offers the DFX Wallet first and it opens /wallet', async ({
        page,
      }) => {
        await setPosition(page, position);
        await showLoginChoicePasskey(page);

        await page.goto(`${FRONTEND}/login/wallet${entryQuery(position)}`);
        await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
        expect(await selectionTiles(page)).toEqual(['dfx-passkey-wallet', ...LOGIN_CHOICE]);
        await page.getByRole('button', { name: 'DFX Bitcoin Wallet', exact: true }).click();
        await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 15000 }).toBe('/wallet');
      });

      test('the DFX Wallet tile of the wallet selection opens /wallet and a wallet is created there', async ({
        page,
      }) => {
        test.setTimeout(120000);
        await setPosition(page, position);
        const device = await installPrfAuthenticator(page);

        // /connect, the wallet selection that keeps the DFX Wallet with the switch loginWalletChoiceWithoutPasskey on.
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

  test('with the switch off a normal visitor sees no entry point', async ({ page }) => {
    await setPosition(page, POSITIONS[1]);
    // The login's selection hides nothing by loginWalletChoiceWithoutPasskey, so only walletEntryPoints hides the tile.
    await showLoginChoicePasskey(page);

    await page.goto(`${PASSKEY_PAGE_ORIGIN}/?lang=en`);
    await expect(page.locator('img[src$="/kaufen_en.jpg"]')).toBeAttached({ timeout: 20000 });
    await expect(page.getByAltText('Wallet', { exact: true })).toHaveCount(0);
    const menu = await openMenu(page);
    await expect(menu.getByText('Wallet', { exact: true })).toHaveCount(0);

    await page.goto(`${PASSKEY_PAGE_ORIGIN}/login?lang=en`);
    await expect(page.locator('[data-dfx-tile="login-with-mail"]')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-dfx-tile="login-with-passkey"]')).toHaveCount(0);

    await page.goto(`${FRONTEND}/login/wallet?lang=en`);
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(0);

    // Positive control: the same selection with the internal flag shows the tile, so its absence above is the switch's.
    await page.goto(`${FRONTEND}/login/wallet?feature=Passkey&lang=en`);
    await expect(page.locator('[data-dfx-tile="metamask"]')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-dfx-tile="dfx-passkey-wallet"]')).toHaveCount(1);
  });
});
