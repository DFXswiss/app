/**
 * The sale of the DFX Web Wallet for a new customer, end to end against the environment's own services: a fresh
 * passkey wallet is created on a virtual passkey device (fixture `virtualPasskey`, fixtures/environment.ts), the sale
 * opens from it, and its form shows what a customer without a balance and without a bank account gets: the asset of
 * the wallet's network, the balance line, the notice of the missing bank account and a Continue that stays disabled.
 *
 * It goes no further on purpose. The sale sells Bitcoin on Mainnet, where a new wallet holds nothing and no test coins
 * exist, so no offer is asked for and nothing is sent; the test adds no bank account, so the run stores no payout
 * data. What it does store on every run is the wallet itself and its DFX account (owner decision of 2026-12-27 for
 * dev; docs/test-environments.md, "The passkey wallet on dev").
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"): where it runs is the line of this file in
 * e2e-stack/test-environments.json. The switches walletTradePages and walletSellFlow are read from the switch set of
 * the environment the run tests (fixtures/environment.ts, featureSwitch): without both the wallet has no sale of its
 * own, and the test is skipped before it creates a wallet - no sale was checked, so it does not pass.
 *
 * A passkey belongs to its relying party, so the wallet opens at the address whose passkeys the wallet-api of the run
 * takes (runEnvironment().passkeyAppUrl): the app itself on dev, http://localhost:3001 in the test stack (compose.yml,
 * PASSKEY_ORIGIN; global.setup.ts forwards it to the stack's app), where the wallet's network is the stack's Bitcoin
 * regtest and the new wallet holds nothing either. Owns no route: /wallet and its pages belong to the ci-only passkey
 * specs, which walk the sale itself with a balance and a bank account.
 *
 * What the test plants: nothing. No database, no test data; the wallet is created through the screens.
 */

import { expect, featureSwitch, runEnvironment, test } from '../fixtures/environment';

test.describe('Passkey wallet: the sale for a new customer', () => {
  test(
    'a fresh passkey wallet opens the sale form, which asks for a bank account and sells nothing without a balance',
    {
      annotation: [
        { type: 'topic-group', description: 'Sell / Passkey wallet' },
        { type: 'topic-label', description: 'New passkey wallet: the sale form opens' },
      ],
    },
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    async ({ page, virtualPasskey }) => {
      // The wallet's own sale needs both switches: walletTradePages opens /wallet/sell from "To bank", walletSellFlow
      // shows the two steps there (fixtures/wallet-sell.ts, walletSellFlowOn). Without them the environment has no
      // sale to check: the test is skipped, before a wallet is created, and never passes as a sale check.
      const tradePages = featureSwitch('walletTradePages');
      const sellFlow = featureSwitch('walletSellFlow');
      test.skip(!tradePages || !sellFlow, 'walletTradePages or walletSellFlow is off in this environment: no sale');
      test.setTimeout(150_000);

      const app = runEnvironment().passkeyAppUrl;
      await page.goto(`${app}/wallet?lang=en`);

      // /wallet asks for the passkey by itself; a device without a passkey of this site has none, so the choice shows.
      await expect(page.getByText('Do you already have a DFX Web Wallet?')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Create a new wallet' }).click();
      await page.getByLabel('Wallet name').fill('Live check');
      await page.getByRole('button', { name: 'Create wallet' }).click();

      // The open wallet: its settings and its two actions.
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 60_000 });
      const actions = page.getByRole('navigation', { name: 'Actions' });
      // With the glass design (switch walletGlassDesign) the two actions also name the bank business they lead to.
      const send = actions.getByRole('button', { name: /^Send( or sell)?$/ });
      await expect(actions.getByRole('button', { name: /^Receive( or buy)?$/ })).toBeVisible();
      await expect(send).toBeVisible();

      // Into the sale as a customer goes: Send, then "To bank" of the Send page or, with the glass design, "Sell" of the
      // choice Send opens; either signs the wallet in at DFX and opens /wallet/sell.
      await send.click();
      const choice = page.getByRole('dialog', { name: 'Send', exact: true });
      const toBank = page.getByRole('button', { name: 'To bank', exact: true });
      await expect(choice.or(toBank).first()).toBeVisible({ timeout: 30_000 });
      if (await choice.isVisible()) await choice.getByRole('button', { name: /^Sell / }).click();
      else await toBank.click();
      await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
      const form = page.getByTestId('wallet-sell-form');
      await expect(form).toBeVisible({ timeout: 60_000 });
      await expect(form.getByRole('textbox', { name: 'You sell' })).toBeVisible();
      await expect(form.getByTestId('wallet-sell-spend')).toContainText('BTC');

      // A new customer has no bank account: the notice with its way to add one, and no payout row.
      await expect(page.getByTestId('wallet-sell-no-account')).toContainText('No bank account yet');
      await expect(page.getByTestId('wallet-sell-iban')).toHaveCount(0);

      // An amount the new wallet does not hold: the balance line says so and nothing can be sold.
      await form.getByRole('textbox', { name: 'You sell' }).fill('0.001');
      await expect(page.getByTestId('wallet-sell-limit')).toHaveText('More than your balance of 0 BTC');
      await expect(page.getByTestId('wallet-sell-primary')).toBeDisabled();

      // The wallet keeps asking for news while it is open: the page leaves it, so no request is running at the end.
      await page.goto(`${app}/version.json`);
    },
  );
});
