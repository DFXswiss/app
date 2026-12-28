/**
 * PW-TR-019: the wallet's own bank purchase (/wallet/buy, switch walletBuyFlow) when buying is paused while its transfer
 * is open (walletPausedConfirmationCase of fixtures/wallet-buy.ts). The case switches the buy off for the whole DFX API
 * through its `disabledProcess` setting, so no other buy may run while it does: this file runs serially
 * (`test.describe.configure({ mode: 'serial' })`), as sell-swap.spec.ts does for its paused sell, and the case's
 * `finally` waits until the API quotes again before the next case starts.
 *
 * Planted starting state: a new PRF wallet whose DFX account is made ready for a purchase (makeBuyReady: KYC level 50,
 * complete personal data, a deposit limit and an IBAN) and the API's `disabledProcess` setting for the length of the
 * case. Against the real API; no answer is intercepted.
 *
 * Declared only for the test switch set: a build of another set refuses the loc app's regtest chain and with it the bank
 * purchase, as a hosted build does (CONTRIBUTING.md, "The switch set of a run"); passkey-wallet.spec.ts proves that.
 */

import type { Page } from '@playwright/test';
import { cleanupCreatedData, expect, test, waitForRow } from './fixtures';
import { runSwitchSet } from './fixtures/feature-switches';
import {
  backToDesk,
  chooseDeskAction,
  installPrfAuthenticator,
  openReceiveAddress,
  openWallet,
  registerWallet,
  SIGN_IN,
  walletPage,
} from './fixtures/passkey-wallet';
import { setWalletApiReachable } from './fixtures/wallet-api';
import {
  bankPurchaseFromReceive,
  deskAfterReload,
  makeBuyReady,
  WALLET_BUY_FLOW_OFF,
  walletBuyFlowOn,
  walletPausedConfirmationCase,
} from './fixtures/wallet-buy';

test.describe.configure({ mode: 'serial' });

test.describe('Passkey wallet: own bank purchase while buying is paused', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  /** A new PRF wallet whose DFX account exists (its sign-in on the buy page) and is made ready for a purchase. */
  async function readyBuyWallet(page: Page, name: string) {
    await setWalletApiReachable(true);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, name);
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    const openTile = async () => {
      await chooseDeskAction(page, 'Receive');
      await bankPurchaseFromReceive(page);
    };
    // The first visit of the buy page signs the wallet in to DFX, which opens its account.
    await openTile();
    await waitForRow(`SELECT id FROM "user" WHERE address = $1`, [address], 60_000);
    await walletPage(page, 'Buy').getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
    await backToDesk(page, 'Receive');
    await makeBuyReady(page, address, async () => {
      await page.reload();
      await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Log in' }).click();
      await deskAfterReload(page);
    });
    return { address, openTile };
  }

  const it: (title: string, body: Parameters<typeof test>[2]) => void =
    runSwitchSet() === 'test' ? test : () => undefined;

  it('the wallet buy whose confirmation meets a paused buy shows the failure with the API message, not an unknown result', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    test.skip(!walletBuyFlowOn(), WALLET_BUY_FLOW_OFF);
    const wallet = await readyBuyWallet(page, 'E2E buy paused wallet');
    await walletPausedConfirmationCase(page, wallet);
  });
});
