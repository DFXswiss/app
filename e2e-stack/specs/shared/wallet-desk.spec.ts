/**
 * The desk of the run's open DFX Web Wallet (fixture `runWallet`, fixtures/environment.ts), against the environment's
 * own services: what a new customer's wallet shows on /wallet - its settings, its two actions and its total balance,
 * which is zero in the display currency once wallet-api has computed it, its history, which is empty, and the EUR and
 * CHF cash balances where wallet-api offers them. A total that still reads 'Syncing…' or 'Not available yet' after
 * 30 s fails the test; only a desk that says it shows no total (no network on Mainnet, a test chain) skips it.
 *
 * The wallet is the one the run created through the screens (a new customer: no balance, no bank account, no KYC);
 * every test starts and ends on its desk and only reads what the desk loads (GET /v1/wallet/*). Nothing is sent and
 * nothing is stored by these tests. The cash balances are shown only while GET /v1/wallet/config of the environment's
 * wallet-api offers them (the desk then has the section Cash balances); without it that test is skipped with the reason.
 * Their actions (deposit, buy, sell, pay out) are not pressed: each signs in to DFX and opens the order page of
 * /wallet/fiat-balance, whose deposit details are no read the lists take (docs/test-environments.md, "The DFX Web
 * Wallet on dev").
 *
 * Not covered: a balance above zero, a history entry and its page /wallet/tx/:txid (a new wallet on Bitcoin mainnet holds nothing
 * and has no transaction), the portfolio chart over time (a new wallet has no points), pull to refresh (a touch gesture).
 *
 * A shared test (docs/test-environments.md, "Shared and ci-only spec files"); its line of
 * e2e-stack/test-environments.json says where it runs. Owns no route: /wallet belongs to the ci-only passkey specs.
 * What the tests plant: nothing.
 */

import { expect, test } from '../fixtures/environment';

/** How long the total may take to leave its waiting states: the desk has loaded its data long before. */
const TOTAL_MS = 30_000;

/** What the card shows instead of an amount (passkey-wallet-card.tsx). */
const UNSETTLED = /Syncing…|Not available yet/;

test.describe('DFX Web Wallet: the desk', () => {
  test(
    'the open wallet shows its settings, its two actions and its total balance',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Desk' },
        { type: 'topic-label', description: 'Open wallet shows its balance and actions' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
      // With the glass design (switch walletGlassDesign) the two actions also name the bank business they lead to.
      const actions = page.getByRole('navigation', { name: 'Actions' });
      await expect(actions.getByRole('button', { name: /^Receive( or buy)?$/ })).toBeEnabled();
      await expect(actions.getByRole('button', { name: /^Send( or sell)?$/ })).toBeEnabled();
      // The total is the button of the card (passkey-wallet-card.tsx): 'Total balance', then the amount in the display
      // currency, or 'Syncing…' while wallet-api has not computed it (portfolio state syncing) and 'Not available yet'
      // while the desk has no total. A new wallet holds nothing, so its total is zero.
      const total = page.getByRole('button', { name: /^Total balance\b/ });
      await expect(total).toBeVisible({ timeout: 30_000 });
      const settled = await expect(total)
        .not.toHaveText(UNSETTLED, { timeout: TOTAL_MS })
        .then(
          () => true,
          () => false,
        );
      if (!settled) {
        // The two states of the desk in which the card never shows a total, each said on the page: Mainnet without a
        // network offered by wallet-api, and a hosted build on a test chain (passkey-desk.tsx, balanceShown).
        test.skip(
          (await page.getByTestId('passkey-no-network').count()) > 0,
          "this environment's wallet-api offers no network on Mainnet, so the desk shows no total",
        );
        test.skip(
          (await page.getByTestId('passkey-mainnet-unavailable').count()) > 0,
          'this build runs on a test chain under Mainnet, so the desk shows no total',
        );
        const shown = (await total.innerText()).replace(/\s+/g, ' ').trim();
        throw new Error(
          /Syncing…/.test(shown)
            ? `The total balance still reads 'Syncing…' after ${TOTAL_MS} ms: wallet-api has not computed the balance of the new wallet (portfolio state syncing).`
            : `The total balance still reads 'Not available yet' after ${TOTAL_MS} ms: the desk got no total from wallet-api (shown: "${shown}").`,
        );
      }
      // The amount with two decimals and the symbol of the display currency (CHF, € or $): zero for the new wallet.
      await expect(total).toHaveText(/^\s*Total balance\s+0[.,]00\s+(CHF|€|\$)/);
    },
  );

  test(
    'the history of a new wallet says that it has no transactions yet',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Desk' },
        { type: 'topic-label', description: 'History of a new wallet is empty' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
      await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('No transactions yet.')).toBeVisible({ timeout: 30_000 });
    },
  );

  test(
    'the cash balances show EUR and CHF with their actions where wallet-api offers them',
    {
      annotation: [
        { type: 'topic-group', description: 'Wallet / Desk' },
        { type: 'topic-label', description: 'Cash balances show EUR and CHF' },
      ],
    },
    async ({ runWallet }) => {
      const { page } = runWallet;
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
