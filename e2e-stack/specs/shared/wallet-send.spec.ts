/**
 * Send of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the environment's own
 * services, up to the last step before a payment: Send opens from the desk as a customer opens it, takes a Bitcoin
 * address by hand (the wallet's own receive address, read from Receive first, so it is valid on the environment's
 * network: Bitcoin mainnet on dev, the stack's regtest in ci), and the amount step refuses an amount the new wallet
 * cannot pay, on the device: its sentence shows and Continue stays disabled. Back leads to the desk again.
 *
 * In the glass design (switch walletGlassDesign) the empty wallet welcomes without a Send, so its page opens by its
 * address inside the running app; where the environment's wallet-api syncs no Bitcoin chain, the desk keeps its actions
 * (newWalletDesk, fixtures/run-wallet-desk.ts) and Send opens with them. Amount and address stand on one form, which
 * names the missing balance, offers no way on and leads back to Receive.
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
import {
  expectDeskAgain,
  newWalletDesk,
  openFromActions,
  welcomeStart,
  type NewWalletDesk,
} from '../fixtures/run-wallet-desk';

/** Opens an action of the desk with its button. Returns the page. */
async function openAction(page: Page, action: 'Receive' | 'Send'): Promise<Locator> {
  await page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: action }).click();
  const shown = page.getByRole('region', { name: action });
  await expect(shown.getByRole('heading', { level: 1, name: action })).toBeVisible({ timeout: 30_000 });
  return shown;
}

/**
 * Glass design: Receive from the desk the new wallet has, its welcome view or its actions. Returns whether it was opened
 * over the selection of "Receive or buy".
 */
async function openGlassReceive(page: Page, desk: NewWalletDesk): Promise<boolean> {
  let overSelection = false;
  if (desk === 'welcome') await welcomeStart(page, 'Transfer to your wallet').click({ timeout: 30_000 });
  else overSelection = await openFromActions(page, 'Receive');
  const receive = page.getByRole('region', { name: 'Receive' });
  await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible({ timeout: 30_000 });
  return overSelection;
}

/**
 * The glass design: the page of Send opens with the desk's actions, or, where the welcome view stands in their place, by
 * its address inside the running app (a page load would open the wallet anew); Enter address opens the form. The form
 * recognises the address; whatever the amount, it says that there is no balance, or, beside a Spark wallet or without a
 * synced chain, that it is not enough, and leads on nowhere. Back leads over the camera to the desk; nothing was prepared.
 */
async function expectNothingToSend(page: Page, desk: NewWalletDesk, destination: string): Promise<void> {
  let overSelection = false;
  if (desk === 'actions') overSelection = await openFromActions(page, 'Send');
  else {
    await page.evaluate(() => {
      window.history.pushState({}, '', '/wallet/send');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
  }
  const camera = page.getByRole('region', { name: 'Scan' });
  await camera.getByRole('button', { name: 'Enter address', exact: true }).click({ timeout: 30_000 });
  const form = page.getByRole('region', { name: 'Send' }).getByTestId('passkey-send-form');
  // Its name also offers an invoice while the wallet pays over Lightning (wallet-api's config).
  const invoice = form.getByRole('textbox', { name: 'Address or invoice', exact: true });
  const field = form.getByRole('textbox', { name: 'Bitcoin address', exact: true }).or(invoice);
  await expect(field).toBeVisible();
  const lightning = (await invoice.count()) > 0;
  await field.fill(destination);
  await expect(form.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', destination, {
    timeout: 30_000,
  });
  const proceed = form.getByRole('button', { name: 'Continue to review', exact: true });
  await expect(proceed).toBeDisabled();
  // Whatever unit it starts in (BTC, sats or the display currency), 1000 is more than nothing.
  await form.getByRole('textbox', { name: /^Amount \(/ }).fill('1000');
  // "No balance yet" only where the whole wallet is known to be empty: the empty Bitcoin account says nothing of a Spark
  // wallet beside it, and without a synced chain it is not known to be empty itself.
  const knownEmpty = desk === 'welcome' && !lightning;
  await expect(form.getByTestId('passkey-send-amount-note')).toHaveText(
    knownEmpty ? 'You have no balance yet' : "You don't have that much available",
  );
  await expect(form.getByRole('button', { name: 'Receive or buy', exact: true })).toHaveCount(knownEmpty ? 1 : 0);
  await expect(form.getByRole('button', { name: 'Send everything', exact: true })).toHaveCount(knownEmpty ? 0 : 1);
  await expect(proceed).toBeDisabled();

  await page.getByRole('region', { name: 'Send' }).getByRole('button', { name: 'Back' }).first().click();
  await expect(form).toHaveCount(0);
  await camera.getByRole('button', { name: 'Back' }).first().click();
  await expectDeskAgain(page, 'Send', overSelection);
}

/**
 * The wallet's own Bitcoin receive address, read on Receive as a customer reads it; ends on the desk. `desk` names the
 * desk of the glass design, undefined without it.
 */
async function ownAddress(page: Page, desk: NewWalletDesk | undefined): Promise<string> {
  const receive = page.getByRole('region', { name: 'Receive' });
  let overSelection = false;
  if (desk) overSelection = await openGlassReceive(page, desk);
  else await openAction(page, 'Receive');
  const address = receive.getByTestId('passkey-receive-address');
  const bitcoin = receive.locator('button[aria-pressed]', { hasText: /^Bitcoin/ });
  await expect(address.or(bitcoin).first()).toBeVisible({ timeout: 30_000 });
  if ((await bitcoin.count()) > 0 && (await bitcoin.first().getAttribute('aria-pressed')) !== 'true') {
    await bitcoin.first().click();
  }
  await expect(address).toHaveAttribute('aria-label', /^(bc1q|bcrt1q)/, { timeout: 30_000 });
  const text = (await address.getAttribute('aria-label')) ?? '';
  await receive.getByRole('button', { name: 'Back' }).click();
  await expectDeskAgain(page, 'Receive', overSelection);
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
    async ({ runWallet, request }) => {
      test.skip(!featureSwitch('walletFiatAmount'), 'walletFiatAmount is off in this environment: no refusal');
      const { page } = runWallet;
      const desk = featureSwitch('walletGlassDesign') ? await newWalletDesk(page, request) : undefined;
      const destination = await ownAddress(page, desk);
      if (desk) return expectNothingToSend(page, desk, destination);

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
