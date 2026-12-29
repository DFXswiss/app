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
 * What the tests plant: in the glass design a payment of regtest coins, because an empty wallet shows no balances
 * (leaveWelcomeView); otherwise nothing. The starting state is a wallet the test registers through the screen; the outcome is
 * read on the screen first, then where it lands (wallet-api's tables, the DFX API's answer the page received).
 *
 * Runs only while wallet-api in the harness offers the balances (GET /v1/wallet/config reports features.fiatBalances);
 * otherwise each case is reported as skipped with that reason, never as passed. The hand-off case also needs the DFX API
 * order routes (GET /v1/fiatBalance/deposit) in the API the harness builds.
 *
 * After the DFX link (DFXswiss/app#2149), on the isolated loc pair (the isolated loc build on http://localhost:3005, wallet-api in DEV
 * with its sync service, as passkey-business-history.spec.ts; wallet-api's switch fiatBalances is on in DEV): a PRF and
 * a password wallet see "not linked", the DFX login of a buy links the DFX account (the helpers of
 * fixtures/business-history.ts), and back on the desk, without a reload, the section no longer says "not linked". It
 * shows what wallet-api answers to the read after the link: notSynced ("Your balances are being loaded.") until the
 * balances of the new link were synced, or the balances once they were. GET /v1/wallet/fiat says notSynced while
 * `fiat_sync_state.synced_at` of the account is null, and only the sync service's job dfx.fiat-balances sets it (every
 * 60 seconds by default, SYNC_DFX_FIAT_INTERVAL_SECONDS, which the harness does not set; the 10-second link job writes
 * `dfx_link.last_sync_at`, which the route does not read). A run of that job can fall between the link and the read, so
 * both can happen; a read right after the link is usually answered notSynced. The case accepts either, proves that one
 * read was answered from after the link and that no poll follows (see the comment in the case).
 * It follows the switches it passes through (walletBusinessHistory and dfxHistory, walletTradePages, passwordWallet) as
 * the business history cases do, and skips, like the cases above, while wallet-api in DEV does not offer the balances.
 * The isolated loc build calls its local API http://localhost:3015 (front-api-locdev); the browser of the file also
 * resolves the hosted names to tls-edge (HOSTED_RESOLVER_ARGS, set for the file).
 *
 * Not covered here (see docs/test-architecture.md, "passkey-fiat-balances.spec.ts"):
 * - The balances showing by themselves once wallet-api has synced the link: the app reads them once after the link and
 *   asks no more (no poll), so after notSynced only a reload shows them (left open in DFXswiss/app#2149).
 * - The switch off (a config without it, and the 403 WalletFeatureDisabled answer): wallet-api's switch is fixed per
 *   environment, so the harness cannot turn it off for one case; Jest covers the app's handling (passkey-desk.test.tsx).
 * - A password wallet before the link and in the hand-off case: those cases register only with the PRF authenticator
 *   (fixtures/passkey-wallet.ts) on the local build; the link case runs both kinds. Jest runs the section, its DFX
 *   sign-in and the sale payment with a PRF and a password session (passkey-desk.test.tsx, passkey-payment.test.ts).
 */

import { expect, test } from './fixtures';
import {
  DFX_LINK,
  ENV,
  expectLinked,
  expectLinkRequests,
  followBusinessHistory,
  HISTORY,
  leaveBuyAfterLink,
  newDevWallet,
  openBuy,
  recordLinkCalls,
  recordLinkRequests,
  type AccountKind,
} from './fixtures/business-history';
import { HOSTED_RESOLVER_ARGS } from './fixtures/hosted-wallet';
import {
  backToDesk,
  glassOn,
  installPrfAuthenticator,
  openReceiveAddress,
  openWallet,
  registerWallet,
  reloadUntilShown,
} from './fixtures/passkey-wallet';
import { passwordWalletOn } from './fixtures/password-wallet';
import { blockCount, mineBlocks, payTo } from './fixtures/regtest';
import {
  resetWalletLink,
  setPriceMockMode,
  setWalletApiReachable,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiGet,
  walletDb,
  type WalletApiEnv,
} from './fixtures/wallet-api';
import type { Page } from '@playwright/test';

// The link cases run on the isolated loc build, which calls its local API http://localhost:3015; the browser of the
// file also resolves the hosted names to tls-edge.
test.use({ launchOptions: { args: [...HOSTED_RESOLVER_ARGS] } });

const NOT_LINKED = 'Your DFX account is not linked to this wallet yet. An action below signs you in to DFX.';
const NOT_SYNCED = 'Your balances are being loaded.';
const ACTIONS = ['Deposit', 'Buy', 'Sell', 'Pay out'];

async function walletApiOffersFiatBalances(env: WalletApiEnv = 'loc'): Promise<boolean> {
  const config = await walletApiGet('/v1/wallet/config', env);
  return (config.body as { features?: { fiatBalances?: unknown } } | null)?.features?.fiatBalances === true;
}

/**
 * In the glass design an empty wallet shows its welcome view, which has no Cash balances: the visitor's first payment of
 * regtest coins brings them. Without it the section shows on the new wallet at once and nothing is paid.
 */
async function leaveWelcomeView(page: Page, env: WalletApiEnv = 'loc'): Promise<void> {
  const section = page.getByRole('region', { name: 'Cash balances' });
  if (!glassOn()) return;
  await expect(page.getByTestId('passkey-welcome')).toBeVisible({ timeout: 60_000 });
  await expect(section).toHaveCount(0);
  const address = await openReceiveAddress(page);
  await backToDesk(page, 'Receive');
  await payTo(address, 50_000);
  await mineBlocks(1);
  await waitForChainTip(await blockCount(), 60_000, env);
  await reloadUntilShown(page, section, 180_000);
}

test.describe('Passkey wallet: EUR and CHF balances with wallet-api', () => {
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    test.skip(
      !(await walletApiOffersFiatBalances()),
      'wallet-api in the harness does not report features.fiatBalances',
    );
  });

  test('a new wallet shows both currencies as not linked, with their actions', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E fiat wallet');
    await leaveWelcomeView(page);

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
    await leaveWelcomeView(page);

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

test.describe('Passkey wallet: EUR and CHF balances after the DFX link, with wallet-api in DEV', () => {
  test.beforeEach(async () => {
    // Reachable and on wallet-api-dev, also after a case of passkey-business-history-cases.spec.ts that ended inside
    // whileWalletApiDevUnlinked.
    await resetWalletLink(ENV);
    await setPriceMockMode('ok');
    test.skip(
      !(await walletApiOffersFiatBalances(ENV)),
      'wallet-api in DEV in the harness does not report features.fiatBalances',
    );
  });

  for (const kind of ['prf', 'password'] as const satisfies readonly AccountKind[]) {
    test(`a ${kind} wallet leaves "not linked" after the DFX login of a buy links its DFX account, without a reload`, async ({
      page,
    }) => {
      test.setTimeout(600_000);
      if (!(await followBusinessHistory(page, HISTORY))) return;
      if (kind === 'password' && !(await passwordWalletOn(page, 'E2E fiat link password wallet off'))) return;
      const { walletAccountId } = await newDevWallet(page, `E2E fiat link ${kind} wallet`, kind);
      await leaveWelcomeView(page, ENV);
      const section = page.getByRole('region', { name: 'Cash balances' });
      await expect(section.getByTestId('passkey-fiat-state')).toHaveText(NOT_LINKED, { timeout: 30_000 });

      // What the case proves about the reads of the balances, for every order the app may produce:
      // - At least one read was answered from after the link: an answer of GET /v1/wallet/fiat whose state is not
      //   notLinked. wallet-api answers anything else only while the link is active, so such an answer was read after the
      //   link was stored, whichever read of the desk it was (the read the mark starts, or the first read of the desk the
      //   sign-in mounted anew, which may leave the page after wallet-api stored the link but before the page saw the
      //   answer to the PUT; then that read already answers from after the link and the mark starts none).
      // - No poll: at most one read leaves the page after it saw the answer to the PUT. The read the mark starts is the
      //   only one the app sends then (a first read of a new desk sent that late answers from after the link and ends the
      //   mark without a further read), and nothing more follows while the desk stays open.
      let linkSeen = false;
      const readsAfterLinkSeen: string[] = [];
      const fiatAnswers: string[] = [];
      page.on('response', (response) => {
        const path = new URL(response.url()).pathname;
        const method = response.request().method();
        if (method === 'PUT' && DFX_LINK.test(path) && response.ok()) linkSeen = true;
        if (method !== 'GET' || path !== '/v1/wallet/fiat') return;
        void response
          .json()
          .catch(() => undefined)
          .then((body) => fiatAnswers.push(String((body as { state?: unknown } | undefined)?.state)));
      });
      page.on('request', (request) => {
        const path = new URL(request.url()).pathname;
        if (linkSeen && request.method() === 'GET' && path === '/v1/wallet/fiat') readsAfterLinkSeen.push(path);
      });
      const calls = recordLinkCalls(page);
      const requests = recordLinkRequests(page);

      await openBuy(page);
      await expectLinked(calls, walletAccountId);
      await leaveBuyAfterLink(page);
      expectLinkRequests(requests, { grantPost: 1, linkPut: 1, grantDelete: 0 });

      // Back on the desk, no reload: the section shows what wallet-api answered to the read after the link, notSynced or
      // the balances (ok, or stale with its note), never "not linked" again.
      const answered = section
        .getByTestId('passkey-fiat-state')
        .filter({ hasText: NOT_SYNCED })
        .or(section.getByTestId('passkey-fiat-available-EUR'));
      await expect(answered.first()).toBeVisible({ timeout: 60_000 });
      await expect(section.getByText(NOT_LINKED)).toHaveCount(0);
      await expect(section.getByRole('alert')).toHaveCount(0);
      await expect
        .poll(() => fiatAnswers.filter((state) => state !== 'notLinked'), {
          message: `answers of GET /v1/wallet/fiat from after the link: ${JSON.stringify(fiatAnswers)}`,
          timeout: 30_000,
        })
        .not.toHaveLength(0);
      // No poll: at most one read after the page saw the stored link, and none follows while the desk stays open.
      await page.waitForTimeout(15_000);
      expect(readsAfterLinkSeen.length, 'GET /v1/wallet/fiat sent after the answer to the PUT').toBeLessThanOrEqual(1);
      await expect(section.getByText(NOT_LINKED)).toHaveCount(0);
    });
  }
});
