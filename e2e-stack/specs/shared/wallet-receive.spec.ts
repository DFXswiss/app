/**
 * Receive of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the environment's
 * own services: Receive opens from the desk as a customer opens it, shows the wallet's Bitcoin receive address (a
 * native SegWit address of the environment's network: Bitcoin mainnet on dev, the stack's regtest in ci) and offers
 * the bank purchase, and Back returns to the desk. In the glass design the desk offers both: the welcome view of the
 * empty wallet, or, where the environment's wallet-api syncs no Bitcoin chain and so cannot know that the wallet is
 * empty, the selection behind "Receive or buy" (newWalletDesk, fixtures/run-wallet-desk.ts).
 *
 * Only reads: the address is derived on the device and was stored at wallet-api when the wallet opened. The bank
 * purchase is not opened: /wallet/buy asks the DFX API for a quote of its default amount as soon as it opens
 * (PUT /v1/buy/paymentInfos and the estimate PUT /v1/buy/quote), writes the lists do not take (docs/test-environments.md,
 * "The DFX Web Wallet on dev"). Not covered: the address pages of a link (/wallet/receive/address, reached only by
 * address, which is a new opening of the wallet), the Lightning address and the other networks of Expert mode.
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route: /wallet/receive belongs to the ci-only passkey
 * specs. What the tests plant: nothing.
 */

import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';
import {
  expectDeskAgain,
  newWalletDesk,
  openFromActions,
  openSelection,
  welcomeStart,
} from '../fixtures/run-wallet-desk';

/**
 * Opens Receive from the desk: with the desk's actions, or in the glass design (switch walletGlassDesign), where the
 * empty wallet of the run shows its welcome view, with that view's row for a transfer. Returns the page, and whether it
 * was opened over the selection of "Receive or buy".
 */
async function openReceive(
  page: Page,
  request: APIRequestContext,
): Promise<{ receive: Locator; overSelection: boolean }> {
  const receive = page.getByRole('region', { name: 'Receive' });
  let overSelection = false;
  if (featureSwitch('walletGlassDesign') && (await newWalletDesk(page, request)) === 'welcome') {
    await welcomeStart(page, 'Transfer to your wallet').click({ timeout: 30_000 });
  } else {
    overSelection = await openFromActions(page, 'Receive');
  }
  await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible({ timeout: 30_000 });
  return { receive, overSelection };
}

/** The Bitcoin address of the open Receive page; with several networks the Bitcoin choice is made first. */
async function bitcoinAddress(receive: Locator): Promise<Locator> {
  const address = receive.getByTestId('passkey-receive-address');
  const bitcoin = receive.locator('button[aria-pressed]', { hasText: /^Bitcoin/ });
  await expect(address.or(bitcoin).first()).toBeVisible({ timeout: 30_000 });
  if ((await bitcoin.count()) > 0 && (await bitcoin.first().getAttribute('aria-pressed')) !== 'true') {
    await bitcoin.first().click();
    await expect(bitcoin.first()).toHaveAttribute('aria-pressed', 'true');
  }
  return address;
}

/** Back of the Receive page: the desk again, over the selection where the page was opened from it. */
async function backToDesk(page: Page, receive: Locator, overSelection: boolean): Promise<void> {
  await receive.getByRole('button', { name: 'Back' }).click();
  await expectDeskAgain(page, 'Receive', overSelection);
}

test.describe('DFX Web Wallet: receive', () => {
  test(
    "Receive shows the wallet's Bitcoin receive address and Back returns to the desk",
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Receive' },
        { type: 'topic-label', description: "Receive shows the wallet's Bitcoin address" },
      ],
    },
    async ({ runWallet, request }) => {
      const { page } = runWallet;
      const { receive, overSelection } = await openReceive(page, request);
      await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/);
      const address = await bitcoinAddress(receive);
      // bc1q on Bitcoin mainnet (dev), bcrt1q on the stack's regtest (ci): the full address is the paragraph's name.
      await expect(address).toHaveAttribute('aria-label', /^(bc1q|bcrt1q)[02-9ac-hj-np-z]{38,58}$/, {
        timeout: 30_000,
      });
      await backToDesk(page, receive, overSelection);
    },
  );

  test(
    'Receive offers the bank purchase of the wallet',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Receive' },
        { type: 'topic-label', description: 'Receive offers to buy Bitcoin by bank transfer' },
      ],
    },
    async ({ runWallet, request }) => {
      // The wallet's own purchase needs walletTradePages (Bank purchase opens /wallet/buy).
      test.skip(!featureSwitch('walletTradePages'), 'walletTradePages is off in this environment: no bank purchase');
      const { page } = runWallet;
      if (featureSwitch('walletGlassDesign')) {
        // The welcome view, or the selection behind "Receive or buy", names the purchase; it is not opened, as in the
        // other design.
        if ((await newWalletDesk(page, request)) === 'welcome') {
          await expect(welcomeStart(page, 'Buy Bitcoin')).toBeEnabled();
          return;
        }
        const selection = await openSelection(page, 'Receive');
        await expect(selection.getByRole('button', { name: /^Buy / })).toBeEnabled();
        await expectDeskAgain(page, 'Receive', true);
        return;
      }
      const { receive, overSelection } = await openReceive(page, request);
      await bitcoinAddress(receive);
      await expect(receive.getByRole('button', { name: 'Bank purchase' })).toBeEnabled({ timeout: 30_000 });
      await backToDesk(page, receive, overSelection);
    },
  );
});
