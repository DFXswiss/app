/**
 * EUR and CHF balances in the passkey wallet against the real wallet-api. The app has no switch for them: the desk
 * shows the section only while GET /v1/wallet/config of wallet-api reports its switch fiatBalances on.
 *
 * The real frontend, wallet-api with its own Postgres and the real DFX API: a new passkey wallet shows the EUR and CHF
 * section as wallet-api answers GET /v1/wallet/fiat from its database, and an action of that section signs in to the
 * DFX API with the passkey and opens the order page there. The device is the Chromium virtual authenticator with the
 * PRF extension (fixtures/passkey-wallet.ts), as in passkey-wallet.spec.ts.
 *
 * Owns no route: /wallet is claimed by auth.spec.ts and /wallet/fiat-balance by fiat-balance.spec.ts.
 *
 * What the tests plant: nothing. The starting state is a wallet the test registers through the screen; the outcome is
 * read on the screen first, then where it lands (wallet-api's tables, the DFX API's answer the page received).
 *
 * Runs only while wallet-api offers the balances (GET /v1/wallet/config, features.fiatBalances). wallet-api switches
 * them per environment, and its loc environment, which the harness runs, keeps them off until its fiat balance pull
 * request turns them on there; until then each case is reported as skipped with that reason, never as passed. The
 * hand-off case also needs the DFX API order routes (GET /v1/fiatBalance/deposit) in the API the harness builds.
 *
 * Not covered here (see docs/test-architecture.md, "passkey-fiat-balances.spec.ts"):
 * - Synced balances (ok, stale) and notSynced: they need a linked DFX account. wallet-api links one with
 *   PUT /v1/wallet/dfx-link (switch dfxHistory, off in its loc environment); the app calls it only with the merged
 *   business history (#1804, switch walletBusinessHistory), not with this section. A link row written by the test
 *   would plant the outcome of that link.
 * - The switch off (a config without it, and the 403 WalletFeatureDisabled answer): wallet-api's switch is fixed per
 *   environment, so the harness cannot turn it off for one case; Jest covers the app's handling (passkey-desk.test.tsx).
 * - A password wallet: no harness spec registers one (fixtures/passkey-wallet.ts registers only with the PRF
 *   authenticator, and passkey-reload.spec.ts leaves the password wallet to the unit tests as well). The section and
 *   its DFX sign-in use no PRF-specific key; Jest runs them, and the sale payment, with a PRF and a password session
 *   (passkey-desk.test.tsx, passkey-payment.test.ts).
 */

import { expect, test } from './fixtures';
import { installPrfAuthenticator, openWallet, registerWallet } from './fixtures/passkey-wallet';
import { walletAccountOfCredential, walletApiGet, walletDb, setWalletApiReachable } from './fixtures/wallet-api';

const NOT_LINKED = 'Your DFX account is not linked to this wallet yet. An action below signs you in to DFX.';
const ACTIONS = ['Deposit', 'Buy', 'Sell', 'Pay out'];

async function walletApiOffersFiatBalances(): Promise<boolean> {
  const config = await walletApiGet('/v1/wallet/config');
  return (config.body as { features?: { fiatBalances?: unknown } } | null)?.features?.fiatBalances === true;
}

test.describe('Passkey wallet: EUR and CHF balances with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    test.skip(
      !(await walletApiOffersFiatBalances()),
      'wallet-api in the harness does not offer fiatBalances (its loc environment keeps the switch off)',
    );
  });

  test('a new wallet shows both currencies as not linked, with their actions', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E fiat wallet');

    const section = page.getByRole('region', { name: 'Cash balances' });
    await expect(section.getByTestId('passkey-fiat-state')).toHaveText(NOT_LINKED, { timeout: 30_000 });
    for (const currency of ['EUR', 'CHF']) {
      const row = section.getByRole('listitem', { name: currency });
      await expect(row).toBeVisible();
      // notLinked comes without balances: no amounts, but every action, which signs in to DFX and opens the order page.
      await expect(row.getByTestId(`passkey-fiat-available-${currency}`)).toHaveCount(0);
      for (const action of ACTIONS) {
        await expect(row.getByRole('button', { name: `${action} ${currency}`, exact: true })).toBeEnabled();
      }
    }

    // wallet-api answered notLinked because it holds no link for this account, not because of a failure.
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    expect(account).toBeDefined();
    const links = await walletDb<{ n: number }>(
      `SELECT count(*)::int AS n FROM dfx_link WHERE wallet_account_id = $1`,
      [account!.wallet_account_id],
    );
    expect(links[0].n).toBe(0);
    await expect(section.getByRole('alert')).toHaveCount(0);
  });

  // The wallet is new, so its DFX account is not verified: the DFX API answers the deposit route of such an account
  // with its verification request, as fiat-balance.spec.ts checks for a customer of KYC level 0. The case ends there;
  // the deposit details of a verified customer are covered in fiat-balance.spec.ts.
  test('Deposit EUR signs in to the DFX API with the passkey and shows the verification the API asks for', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E fiat deposit wallet');

    const section = page.getByRole('region', { name: 'Cash balances' });
    await expect(section.getByTestId('passkey-fiat-state')).toHaveText(NOT_LINKED, { timeout: 30_000 });
    const answer = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' && response.url().includes('/v1/fiatBalance/deposit?currency=EUR'),
      { timeout: 60_000 },
    );
    await section
      .getByRole('listitem', { name: 'EUR' })
      .getByRole('button', { name: 'Deposit EUR', exact: true })
      .click();

    // The order page was opened with the DFX session of the passkey login: the API answered the route itself, with
    // its refusal for an unverified account, not with a missing session.
    await expect(page).toHaveURL(/\/wallet\/fiat-balance\?action=deposit&currency=EUR$/, { timeout: 60_000 });
    const response = await answer;
    expect(response.status()).toBeGreaterThanOrEqual(400);
    expect(response.status()).not.toBe(401);
    expect(((await response.json()) as { code?: string }).code).toBe('KYC_REQUIRED');
    await expect(page.getByText('Please complete your verification first.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Complete verification' })).toBeVisible();
    await expect(page.getByTestId('fiat-deposit-details')).toHaveCount(0);
  });
});
