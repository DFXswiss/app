import { expect, test, type Page } from './visual/fixtures';
import {
  fulfillJson,
  installDeskRoutes,
  installLoginRoutes,
  registerThroughGuidance,
  waitForPlatform,
} from './helpers/passkey-wallet';
import {
  installPasskeySpecHooks,
  openPasskeyLoginDirectly,
  openSelection,
  passkeyPromptsOfTab,
  waitForGlassRest,
} from './helpers/passkey-spec';
import { installDeskAuthenticator } from './passkey-desk-authenticator';

// A wallet DFX does not know yet over the DFX session of an account the DFX API lets take a further login address: the
// wallet asks which account it should use (passkey-account-choice-sheet.tsx). The answers of the DFX API and the tokens
// are fixtures; they prove no signature check of the real API (e2e-stack/specs/wallet-entry-points.spec.ts). A spec of
// its own, so a partial baseline update renders it within the limit of one part.

installPasskeySpecHooks();

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 720 };
const CHOICE = 'Which DFX account should this wallet use?';
const ADD = 'Add to this account';
const SEPARATE = 'Open a separate account';
// The local API's login text, which the wallet signs only for its own DFX login address.
const DFX_LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

// The session of another account (a mail sign-in): an account claim without a login address, unsigned.
function sessionOf(account: number): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ exp: 4102444800, blockchains: [], account })}.x`;
}

async function storeSession(page: Page, token: string): Promise<void> {
  await page.addInitScript((value) => window.localStorage.setItem('dfx.authenticationToken', value), token);
}

const stored = (page: Page) => page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));

for (const [name, size, refusedName] of [
  ['passkey-account-choice.png', MOBILE, 'passkey-replace-session-notice.png'],
  ['passkey-account-choice-desktop.png', DESKTOP, 'passkey-replace-session-notice-desktop.png'],
] as const) {
  test(`Buy asks which DFX account a wallet DFX does not know should use (${name})`, async ({ page }) => {
    const other = sessionOf(7);
    await storeSession(page, other);
    await page.setViewportSize(size);
    await installDeskAuthenticator(page, true, true);
    await installLoginRoutes(page);
    await installDeskRoutes(page);
    await page.route('**/v2/**', (route) =>
      fulfillJson(
        route,
        new URL(route.request().url()).pathname === '/v2/user'
          ? {
              accountId: 7,
              mail: 'user@example.com',
              language: { id: 2, name: 'English', symbol: 'EN' },
              kyc: { hash: '' },
              addresses: [],
              capabilities: { canAddLoginAddress: true },
            }
          : [],
      ),
    );
    const signIns: unknown[] = [];
    await page.route(/\/v1\/auth(\/signMessage|\/addressStatus)?(\?|$)/, (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/v1/auth/signMessage') {
        const message = `${DFX_LOGIN_TEXT}${url.searchParams.get('address')}`;
        return fulfillJson(route, { message, blockchains: ['BitcoinRegtest'] });
      }
      // The refused sign-in below means that DFX has linked the wallet to another account meanwhile.
      if (url.pathname === '/v1/auth/addressStatus') return fulfillJson(route, { known: signIns.length > 0 }, 201);
      signIns.push(route.request().postDataJSON());
      return fulfillJson(route, { statusCode: 409, code: 'ADDRESS_LINKED_TO_OTHER_ACCOUNT', message: 'Linked' }, 409);
    });
    await page.goto('/wallet?lang=en');
    await waitForPlatform(page);
    await registerThroughGuidance(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await (await openSelection(page, 'Receive')).getByRole('button', { name: /^Buy / }).click();

    const dialog = page.getByRole('dialog', { name: CHOICE });
    const add = dialog.getByRole('button', { name: ADD, exact: true });
    const separate = dialog.getByRole('button', { name: SEPARATE, exact: true });
    await expect(add).toBeVisible();
    await expect(separate).toBeVisible();
    await expect(dialog.getByTestId('passkey-account-hint')).toHaveText('u***@example.com');
    // Nothing is preselected: neither option has the focus.
    await expect(add).not.toBeFocused();
    await expect(separate).not.toBeFocused();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot(name, { fullPage: true });
    // Only the question whether DFX knows the wallet was sent so far.
    expect(signIns).toEqual([]);

    // DFX refuses to add the wallet: one request for exactly that account, none for a separate one, the session stays,
    // and the wallet says why and asks again.
    await add.click();
    const again = page.getByRole('dialog', { name: 'Switch your DFX login?' });
    await expect(again.getByRole('alert')).toHaveText(
      'This wallet already belongs to another DFX account. It was not added to yours.',
    );
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot(refusedName, { fullPage: true });
    expect(signIns).toEqual([expect.objectContaining({ accountId: 7 })]);
    expect(await stored(page)).toBe(other);
  });
}

test('/login/passkey asks as well; Add to this account signs in to the open account', async ({ page }) => {
  const other = sessionOf(9);
  await storeSession(page, other);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // This passkey answers at once, maybe before the open account is loaded: the page waits for it before it asks.
  await openPasskeyLoginDirectly(page, 'unlocked', false, 9);
  const dialog = page.getByRole('dialog', { name: CHOICE });
  await expect(dialog.getByRole('button', { name: SEPARATE, exact: true })).toBeVisible();
  await expect(dialog.getByTestId('passkey-account-hint')).toHaveText('u***@example.com');
  await page
    .getByTestId('passkey-dfx-spinner')
    .locator('img')
    .evaluate((node) => (node as HTMLImageElement).decode());
  expect(await stored(page)).toBe(other);
  await expect(page).toHaveScreenshot('login-passkey-account-choice.png', { fullPage: true });

  const signIn = page.waitForRequest(
    (request) => request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth',
  );
  await dialog.getByRole('button', { name: ADD, exact: true }).click();
  expect((await signIn).postDataJSON()).toMatchObject({ accountId: 9 });
  expect((await signIn).headers()['authorization']).toBe(`Bearer ${other}`);
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/buy');
  expect(await stored(page)).not.toBe(other);
  expect(await passkeyPromptsOfTab(page)).toBe(1);
});

for (const [name, size] of [
  ['login-passkey-separate-account.png', DESKTOP],
  ['login-passkey-separate-account-mobile.png', MOBILE],
] as const) {
  test(`/login/passkey opens a separate account after a refusal only by its name (${name})`, async ({ page }) => {
    const other = sessionOf(9);
    await storeSession(page, other);
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPasskeyLoginDirectly(page, 'unlocked', false, 9);
    const signIns: unknown[] = [];
    await page.route(/\/v1\/auth(\?|$)/, (route) => {
      signIns.push(route.request().postDataJSON());
      return fulfillJson(route, { statusCode: 403, message: 'Forbidden' }, 403);
    });
    await page.getByRole('dialog', { name: CHOICE }).getByRole('button', { name: ADD, exact: true }).click();

    // DFX still does not know the wallet: no sign-in follows by itself, and the page names what is left.
    const dialog = page.getByRole('dialog', { name: SEPARATE });
    await expect(dialog.getByRole('alert')).toHaveText(
      'This wallet cannot be added to your DFX account. Nothing was changed.',
    );
    await expect(dialog.getByRole('button', { name: SEPARATE, exact: true })).not.toBeFocused();
    await page
      .getByTestId('passkey-dfx-spinner')
      .locator('img')
      .evaluate((node) => (node as HTMLImageElement).decode());
    await expect(page).toHaveScreenshot(name, { fullPage: true });
    expect(signIns).toEqual([expect.objectContaining({ accountId: 9 })]);
    expect(await stored(page)).toBe(other);
  });
}
