/**
 * The desk of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the environment's
 * own services: what a new customer's wallet shows on /wallet - its settings, its two actions and its total, its
 * history, which is empty, and the EUR and CHF cash balances where wallet-api offers them.
 *
 * The total: the first test only reads that the card shows one of its states (an amount, 'Syncing…' or 'Not available
 * yet'). That the new wallet's total is zero is checked in wallet-z-total.spec.ts, whose name sorts after every other
 * file of the run's wallet, so a failure there takes no other check of the run's wallet with it.
 *
 * The wallet is the one the run created through the screens (a new customer: no balance, no bank account, no KYC);
 * every test starts and ends on its desk and only reads what the desk loads (GET /v1/wallet/*). Nothing is sent and
 * nothing is stored by these tests. The cash balances are shown only while GET /v1/wallet/config of the environment's
 * wallet-api offers them (the desk then has the section Cash balances); without it that test is skipped with the reason.
 * Their actions (deposit, buy, sell, pay out) are not pressed: each signs in to DFX and opens the order page of
 * /wallet/fiat-balance, whose deposit details are no read the lists take (docs/test-environments.md, "The DFX Web
 * Wallet on dev").
 *
 * In the glass design (switch walletGlassDesign) a wallet that is known to be empty opens on its welcome view instead:
 * no actions, no total, no history and no cash balances, but the two ways to start, Buy Bitcoin where a bank purchase is
 * offered and Transfer to your wallet. The first test checks that view; the tests of the history and of the cash balances
 * check that it does not name them, and end there. Where the environment's wallet-api syncs no Bitcoin chain, nobody
 * knows that the wallet is empty: the app then shows its normal desk, and the tests demand that one, with its actions,
 * total, history and cash balances (newWalletDesk, fixtures/run-wallet-desk.ts).
 *
 * Not covered: a balance above zero, a history entry and its page /wallet/tx/:txid (a new wallet on Bitcoin mainnet holds nothing
 * and has no transaction), the portfolio chart over time (a new wallet has no points), pull to refresh (a touch gesture).
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route: /wallet belongs to the ci-only passkey specs.
 * What the tests plant: nothing.
 */

import { expect, featureSwitch, test } from '../fixtures/environment';
import { deskAction, newWalletDesk, welcomeStart } from '../fixtures/run-wallet-desk';

/** The states of the total on the card: an amount with two decimals and the display currency, or a waiting state. */
const TOTAL_STATE = /^\s*Total balance\s+(\d[\d'’ ,.]*[.,]\s*\d{2}\s*(CHF|€|\$)|Syncing…|Not available yet)/;

test.describe('DFX Web Wallet: the desk', () => {
  test(
    'a new wallet shows its settings with the actions and the total, in the glass design with the welcome view',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Desk' },
        { type: 'topic-label', description: 'New wallet shows its actions and total or the welcome view' },
      ],
    },
    async ({ runWallet, request }) => {
      const { page } = runWallet;
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
      if (featureSwitch('walletGlassDesign') && (await newWalletDesk(page, request)) === 'welcome') {
        await expect(page.getByTestId('passkey-welcome')).toContainText('Your wallet is ready');
        await expect(welcomeStart(page, 'Transfer to your wallet')).toBeEnabled();
        await expect(page.getByRole('button', { name: /^Total balance\b/ })).toHaveCount(0);
        return;
      }
      await expect(deskAction(page, 'Receive')).toBeEnabled();
      await expect(deskAction(page, 'Send')).toBeEnabled();
      // The total is the button of the card (passkey-wallet-card.tsx): 'Total balance', then the amount in the display
      // currency, 'Syncing…' while wallet-api computes it, or 'Not available yet' while the desk has none. Only the state
      // is read here; that the new wallet's total is zero is checked last (wallet-z-total.spec.ts).
      const total = page.getByRole('button', { name: /^Total balance\b/ });
      await expect(total).toBeVisible({ timeout: 30_000 });
      await expect(total).toHaveText(TOTAL_STATE);
    },
  );

  test(
    'the history of a new wallet is empty, in the glass design the welcome view shows none',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Desk' },
        { type: 'topic-label', description: 'New wallet shows no transactions' },
      ],
    },
    async ({ runWallet, request }) => {
      const { page } = runWallet;
      if (featureSwitch('walletGlassDesign') && (await newWalletDesk(page, request)) === 'welcome') {
        await expect(page.getByRole('heading', { name: 'History', exact: true })).toHaveCount(0);
        return;
      }
      await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible({ timeout: 30_000 });
      // The glass design folds the history behind its heading.
      if (featureSwitch('walletGlassDesign')) {
        await page
          .getByRole('region', { name: 'History' })
          .getByRole('button', { name: 'History', exact: true })
          .click({ timeout: 30_000 });
      }
      await expect(page.getByText('No transactions yet.')).toBeVisible({ timeout: 30_000 });
    },
  );

  test(
    'the cash balances of a new wallet show EUR and CHF, in the glass design the welcome view shows none',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Desk' },
        { type: 'topic-label', description: 'New wallet shows EUR and CHF or the welcome view' },
      ],
    },
    async ({ runWallet, request }) => {
      const { page } = runWallet;
      if (featureSwitch('walletGlassDesign') && (await newWalletDesk(page, request)) === 'welcome') {
        await expect(page.getByRole('region', { name: 'Cash balances' })).toHaveCount(0);
        return;
      }
      // The section follows wallet-api's answer (features.fiatBalances of GET /v1/wallet/config), read on the desk the
      // config already loaded: Total balance shows once the desk has its data.
      await expect(page.getByText('Total balance').first()).toBeVisible({ timeout: 30_000 });
      const section = page.getByRole('region', { name: 'Cash balances' });
      test.skip((await section.count()) === 0, "this environment's wallet-api offers no cash balances");

      await expect(section.getByText('Loading balances…')).toHaveCount(0, { timeout: 30_000 });
      for (const currency of ['EUR', 'CHF']) {
        const row = section.getByRole('listitem', { name: currency, exact: true });
        await expect(row).toBeVisible();
        await expect(row.getByRole('button')).toHaveCount(4);
      }
    },
  );
});
