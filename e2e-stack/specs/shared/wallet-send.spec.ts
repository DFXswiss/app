/**
 * Send of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the environment's own
 * services, up to the last step before a payment: Send opens from the desk as a customer opens it, takes a Bitcoin
 * address by hand (the wallet's own receive address, read from Receive first, so it is valid on the environment's
 * network: Bitcoin mainnet on dev, the stack's regtest in ci), and the amount step refuses an amount the new wallet
 * cannot pay, on the device: its sentence shows and Continue stays disabled. Back leads to the desk again.
 *
 * Nothing is paid and no payment is prepared: the amount step refuses before it asks wallet-api for a payment
 * (POST /v1/wallet/bitcoin/<blockchain>/prepare stays off every list). Entering the address asks wallet-api what the
 * text is where its config offers the check (POST /v1/wallet/destination, a write of the dev list by owner order of
 * 2026-12-28). The refusal on the device needs the switch walletFiatAmount; without it the test is skipped with the
 * reason. Not covered: a payment itself, its fee choice, its confirmation with the passkey, cancelling and speeding it
 * up (a new wallet on Bitcoin mainnet holds nothing), Lightning and Spark payments, scanning a code (a camera), and the
 * address page of a link (/wallet/send/address, reached only by address, which is a new opening of the wallet).
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route: /wallet/send belongs to the ci-only passkey specs.
 * What the tests plant: nothing.
 */

import type { Locator, Page } from '@playwright/test';
import { expect, featureSwitch, test } from '../fixtures/environment';

/**
 * Opens an action of the desk: its button, and with the glass design (switch walletGlassDesign) the Bitcoin row of the
 * choice it opens. Returns the page.
 */
async function openAction(page: Page, action: 'Receive' | 'Send'): Promise<Locator> {
  const actions = page.getByRole('navigation', { name: 'Actions' });
  const name = action === 'Receive' ? /^Receive( or buy)?$/ : /^Send( or sell)?$/;
  await actions.getByRole('button', { name }).click();
  const choice = page.getByRole('dialog', { name: action, exact: true });
  const shown = page.getByRole('region', { name: action });
  await expect(choice.or(shown).first()).toBeVisible({ timeout: 30_000 });
  if (await choice.isVisible()) {
    await choice.getByRole('button', { name: new RegExp(`^${action} Bitcoin `) }).click();
    await expect(choice).toHaveCount(0);
  }
  await expect(shown.getByRole('heading', { level: 1, name: action })).toBeVisible({ timeout: 30_000 });
  return shown;
}

/** The wallet's own Bitcoin receive address, read on Receive as a customer reads it; ends on the desk. */
async function ownAddress(page: Page): Promise<string> {
  const receive = await openAction(page, 'Receive');
  const address = receive.getByTestId('passkey-receive-address');
  const bitcoin = receive.locator('button[aria-pressed]', { hasText: /^Bitcoin/ });
  await expect(address.or(bitcoin).first()).toBeVisible({ timeout: 30_000 });
  if ((await bitcoin.count()) > 0 && (await bitcoin.first().getAttribute('aria-pressed')) !== 'true') {
    await bitcoin.first().click();
  }
  await expect(address).toHaveAttribute('aria-label', /^(bc1q|bcrt1q)/, { timeout: 30_000 });
  const text = (await address.getAttribute('aria-label')) ?? '';
  await receive.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
  return text;
}

test.describe('DFX Web Wallet: send', () => {
  test(
    'Send takes an address and refuses an amount above the balance of the new wallet',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Send' },
        { type: 'topic-label', description: 'Send refuses an amount above the balance' },
      ],
    },
    async ({ runWallet }) => {
      test.skip(!featureSwitch('walletFiatAmount'), 'walletFiatAmount is off in this environment: no refusal');
      const { page } = runWallet;
      const destination = await ownAddress(page);

      const send = await openAction(page, 'Send');
      await expect(page).toHaveURL(/\/wallet\/send(\?|$)/);
      await send.getByRole('button', { name: 'Enter', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Enter address' });
      // A Bitcoin address only, or also an invoice while the wallet pays over Lightning (wallet-api's config).
      const field = dialog.getByRole('textbox', { name: /^(Bitcoin address|Address or invoice)$/ });
      await expect(field).toBeVisible();
      await field.fill(destination);
      await dialog.getByRole('button', { name: 'Continue', exact: true }).click();

      // The amount step: whatever unit it starts in (BTC, sats or the display currency), 1000 is more than nothing.
      const amount = page.getByTestId('passkey-send-amount');
      await expect(amount).toBeVisible({ timeout: 30_000 });
      await amount.getByRole('textbox', { name: /^Amount \(/ }).fill('1000');
      await expect(amount.getByTestId('passkey-amount-over-balance')).toHaveText(
        'Your balance is not enough for this (including the network fee).',
      );
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();

      // Back leaves the amount step for the Send page, and Back there returns to the desk; nothing was prepared.
      const settings = page.getByRole('button', { name: 'Settings' });
      await send.getByRole('button', { name: 'Back' }).first().click();
      await expect(amount).toHaveCount(0);
      await expect(settings.or(send.getByRole('heading', { level: 1, name: 'Send' })).first()).toBeVisible();
      if (!(await settings.isVisible())) await send.getByRole('button', { name: 'Back' }).first().click();
      await expect(settings).toBeVisible({ timeout: 30_000 });
    },
  );
});
