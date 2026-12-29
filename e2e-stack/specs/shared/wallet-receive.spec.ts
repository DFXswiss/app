/**
 * Receive of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the environment's
 * own services: Receive opens from the desk as a customer opens it, shows the wallet's Bitcoin receive address (a
 * native SegWit address of the environment's network: Bitcoin mainnet on dev, the stack's regtest in ci) and offers
 * the bank purchase, and Back returns to the desk.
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

import type { Locator, Page } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';

/**
 * Opens Receive from the desk: the button of the desk's actions, and with the glass design (switch walletGlassDesign)
 * the Bitcoin row of the choice it opens. Returns the page.
 */
async function openReceive(page: Page): Promise<Locator> {
  const actions = page.getByRole('navigation', { name: 'Actions' });
  await actions.getByRole('button', { name: /^Receive( or buy)?$/ }).click();
  const choice = page.getByRole('dialog', { name: 'Receive', exact: true });
  const receive = page.getByRole('region', { name: 'Receive' });
  await expect(choice.or(receive).first()).toBeVisible({ timeout: 30_000 });
  if (await choice.isVisible()) {
    await choice.getByRole('button', { name: /^Receive Bitcoin / }).click();
    await expect(choice).toHaveCount(0);
  }
  await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible({ timeout: 30_000 });
  return receive;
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

/** Back of the Receive page: the desk again. */
async function backToDesk(page: Page, receive: Locator): Promise<void> {
  await receive.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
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
    async ({ runWallet }) => {
      const { page } = runWallet;
      const receive = await openReceive(page);
      await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/);
      const address = await bitcoinAddress(receive);
      // bc1q on Bitcoin mainnet (dev), bcrt1q on the stack's regtest (ci): the full address is the paragraph's name.
      await expect(address).toHaveAttribute('aria-label', /^(bc1q|bcrt1q)[02-9ac-hj-np-z]{38,58}$/, {
        timeout: 30_000,
      });
      await backToDesk(page, receive);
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
    async ({ runWallet }) => {
      // The wallet's own purchase needs walletTradePages (Bank purchase opens /wallet/buy).
      test.skip(!featureSwitch('walletTradePages'), 'walletTradePages is off in this environment: no bank purchase');
      const { page } = runWallet;
      const receive = await openReceive(page);
      await bitcoinAddress(receive);
      await expect(receive.getByRole('button', { name: 'Bank purchase' })).toBeEnabled({ timeout: 30_000 });
      await backToDesk(page, receive);
    },
  );
});
