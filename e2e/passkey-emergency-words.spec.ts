import { expect, test, type Page, type Route } from './visual/fixtures';
import { DESK_CREDENTIAL_BYTES, deskBase64Url, installDeskAuthenticator } from './passkey-desk-authenticator';

// Handbook baselines of M-03 part A: the emergency way to the recovery words on the /wallet login screen. Every
// visible state has a shot: the calm link, the highlighted link after a login without an answer from wallet-api,
// the warnings, the words with the address to compare or the confirmed address, and each message an export can end
// with. Bootstrap calls are answered with fixtures, every wallet-api request is refused (wallet-api down), and the
// passkey is the fixed in-page authenticator of passkey-desk-authenticator.ts, so the words are the same in every
// run. The real export without wallet-api is tested in e2e-stack/specs/passkey-emergency-words.spec.ts.

const LINK = 'Emergency: show recovery words';
const CACHE_KEY = 'dfx.wallet.credentials.v1.localhost';
const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italiano', symbol: 'IT', enable: true },
];

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page): Promise<void> {
  await page.route('https://geolocation-db.com/**', (route) => fulfillJson(route, { country_code: 'CH' }));
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    // wallet-api is down: no answer at all.
    if (path.startsWith('/v1/wallet/')) return route.abort('connectionrefused');
    if (request.method() === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
    if (request.method() === 'GET' && path === '/v1/fiat') {
      return fulfillJson(route, [{ id: 1, name: 'CHF', buyable: true, sellable: true }]);
    }
    if (request.method() === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
    return fulfillJson(route, []);
  });
  await page.route('**/v2/**', (route) => fulfillJson(route, { message: 'Unauthorized' }, 401));
}

/** A seed check address this device remembers for the fixed passkey (written before the visit). */
async function rememberSeedCheck(page: Page, seedCheckAddress: string): Promise<void> {
  await page.addInitScript(({ key, entry }) => window.localStorage.setItem(key, JSON.stringify([entry])), {
    key: CACHE_KEY,
    entry: {
      credentialId: deskBase64Url(DESK_CREDENTIAL_BYTES),
      rpId: 'localhost',
      state: 'active',
      seedCheckAddress,
      createdAt: 1764849600000,
    },
  });
}

/** An authenticator that answers the passkey prompt with nothing (an unexpected failure of the export). */
async function answerWithNothing(page: Page): Promise<void> {
  await page.addInitScript(() => {
    navigator.credentials.get = (() => Promise.resolve(null)) as unknown as CredentialsContainer['get'];
  });
}

async function openWallet(page: Page): Promise<void> {
  await installRoutes(page);
  await page.goto('/wallet?lang=en');
  // The first load of the dev server can take a while on a small machine.
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole('button', { name: LINK })).toBeVisible();
}

async function openWarnings(page: Page): Promise<void> {
  await page.getByRole('button', { name: LINK }).click();
  await expect(page.getByTestId('passkey-recovery-warnings')).toBeVisible();
}

async function confirmAndReveal(page: Page): Promise<void> {
  const boxes = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
  for (let index = 0; index < 6; index += 1) await boxes.nth(index).check();
  await page.getByRole('button', { name: 'Show recovery phrase' }).click();
}

async function revealedAddress(page: Page): Promise<string> {
  await expect(page.getByTestId('passkey-recovery-words').locator('li')).toHaveCount(12);
  return (await page.getByTestId('passkey-emergency-address').locator('code').textContent())?.trim() ?? '';
}

test.describe('Passkey wallet: recovery words without wallet-api', () => {
  test('offers the emergency link on the login form', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await openWallet(page);
    await expect(page.getByRole('status')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-emergency-login.png', { fullPage: true });
  });

  test('highlights the link when the login gets no answer from wallet-api', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await openWallet(page);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(
      page.getByText(
        'The DFX service is not reachable right now. Your Bitcoin is safe. You can still show your words.',
      ),
    ).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-emergency-service-down.png', { fullPage: true });
  });

  test('shows the six warnings before the passkey is asked', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await openWallet(page);
    await openWarnings(page);
    await expect(page.getByRole('button', { name: 'Show recovery phrase' })).toBeDisabled();
    await expect(page).toHaveScreenshot('passkey-emergency-warnings.png', { fullPage: true });
  });

  test('shows the words and the first address to compare', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await openWallet(page);
    await openWarnings(page);
    await confirmAndReveal(page);
    expect(await revealedAddress(page)).toMatch(/^bcrt1q/);
    await expect(page.getByTestId('passkey-emergency-address')).toContainText('Compare this address');
    await expect(page).toHaveScreenshot('passkey-emergency-words-compare.png', { fullPage: true });
  });

  test('confirms the address when this passkey opened the wallet on this device before', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await openWallet(page);
    await openWarnings(page);
    await confirmAndReveal(page);
    const address = await revealedAddress(page);

    await rememberSeedCheck(page, address);
    await page.reload();
    await expect(page.getByRole('button', { name: LINK })).toBeVisible({ timeout: 20000 });
    await openWarnings(page);
    await confirmAndReveal(page);
    expect(await revealedAddress(page)).toBe(address);
    await expect(page.getByTestId('passkey-emergency-address')).toContainText(
      'This passkey opened this wallet on this device before.',
    );
    await expect(page).toHaveScreenshot('passkey-emergency-words-checked.png', { fullPage: true });
  });

  test('says so when the passkey prompt was closed', async ({ page }) => {
    await installDeskAuthenticator(page, true, true);
    await openWallet(page);
    await openWarnings(page);
    await confirmAndReveal(page);
    await expect(page.getByRole('alert')).toHaveText('The passkey prompt was closed. No words were shown.');
    await expect(page.getByRole('alert')).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-emergency-dismissed.png', { fullPage: true });
  });

  test('says so when the passkey cannot hold a wallet', async ({ page }) => {
    await installDeskAuthenticator(page, false);
    await openWallet(page);
    await openWarnings(page);
    await confirmAndReveal(page);
    await expect(page.getByRole('alert')).toHaveText('This passkey cannot hold a wallet on this device.');
    await expect(page.getByRole('alert')).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-emergency-prf.png', { fullPage: true });
  });

  test('refuses when the cache entry of this passkey names another seed', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await rememberSeedCheck(page, 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080');
    await openWallet(page);
    await openWarnings(page);
    await confirmAndReveal(page);
    await expect(page.getByRole('alert')).toHaveText(
      'This passkey no longer matches the wallet it opened on this device. No words were shown.',
    );
    await expect(page.getByRole('alert')).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-emergency-seed-mismatch.png', { fullPage: true });
  });

  test('says so when the export fails otherwise', async ({ page }) => {
    await installDeskAuthenticator(page, true);
    await answerWithNothing(page);
    await openWallet(page);
    await openWarnings(page);
    await confirmAndReveal(page);
    await expect(page.getByRole('alert')).toHaveText('The words could not be shown. Please try again.');
    await expect(page.getByRole('alert')).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-emergency-failed.png', { fullPage: true });
  });
});
