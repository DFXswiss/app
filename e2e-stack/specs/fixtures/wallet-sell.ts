import { expect, test, type Locator, type Page } from '@playwright/test';
import { runSwitchSet, testSwitch } from './feature-switches';
import { glassOn, walletPage } from './passkey-wallet';
import { switchOn } from './password-wallet';
import { blockCount, mineBlocks, payTo } from './regtest';
import { waitForChainTip, waitForConfirmedCoin } from './wallet-api';

/**
 * The passkey wallet's own bank sale on /wallet/sell (switch walletSellFlow) against the real DFX API and wallet-api of
 * the stack, shared by every case that sells through it (passkey-wallet.spec.ts,
 * passkey-transaction-confirmation.spec.ts).
 */

/**
 * Whether the harness builds show the wallet's own two steps of the bank sale. A case that depends on a switch reads it
 * from the switch set of the run (CONTRIBUTING.md; fixtures/feature-switches.ts, testSwitch, through switchOn, which
 * records each on the case): the tile opens /wallet/sell only with walletTradePages on, and /wallet/sell shows the two
 * steps only with walletSellFlow on. Both are read, so the case records both positions.
 */
export function walletSellFlowOn(): boolean {
  const pages = switchOn('walletTradePages');
  const flow = switchOn('walletSellFlow');
  return pages && flow;
}

/** The reason of a case of the wallet's own sale that the switch set of the run leaves without it. */
export const WALLET_SELL_FLOW_OFF = 'walletTradePages or walletSellFlow is off in the switch set of the run';

/**
 * The runtime switch-off of walletSellFlow (`window.__dfxWalletSellFlowOff`, walletSellFlowOn of
 * src/components/home/wallet/passkey-sell-switch.ts, which only a development build and a build of the test switch set
 * read) for every page of the case, set before the app starts: /wallet/sell then frames the app's sell form, as a build
 * with the switch off has it. It can only switch off, never on.
 */
export async function sellFlowOff(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __dfxWalletSellFlowOff?: boolean }).__dfxWalletSellFlowOff = true;
  });
}

/**
 * The two positions of walletSellFlow a case of /wallet/sell can run in: 'own' is the wallet's own sale, 'form' the
 * app's sell form in the page, as a build with the switch off has it.
 */
export const SALE_FLOWS = ['own', 'form'] as const;
export type SaleFlow = (typeof SALE_FLOWS)[number];

/**
 * The positions the switch set of the run gives a case of /wallet/sell. With the wallet's own sale on (walletTradePages
 * and walletSellFlow) a build of the test switch set runs both, 'form' by the runtime switch-off (sellFlowOff); another
 * build reads no switch-off and runs 'own' alone. With it off, 'form' alone is the position of the set. Call it where
 * the cases are declared, so no case has to skip.
 */
export function saleFlows(): readonly SaleFlow[] {
  if (!(testSwitch('walletTradePages') && testSwitch('walletSellFlow'))) return ['form'];
  return runSwitchSet() === 'test' ? SALE_FLOWS : ['own'];
}

/** What the title of a case adds for its position. */
export const SALE_FLOW_TITLES: Record<SaleFlow, string> = {
  own: " (the wallet's own sale)",
  form: ' (switch walletSellFlow off)',
};

/**
 * Puts the case into its position before the app starts and records the positions of the set (walletSellFlowOn). 'own'
 * needs the wallet's own sale in the set: saleFlows declares it only then, and a case declared for every position
 * (SALE_FLOWS) skips it otherwise. 'form' is the position of a set without the own sale; with it, the case switches the
 * sale off at runtime (sellFlowOff) and records that beside the position as the annotation `runtime-switch-off`.
 */
export async function pickSaleFlow(page: Page, flow: SaleFlow): Promise<void> {
  const own = walletSellFlowOn();
  if (flow === 'own') {
    test.skip(!own, WALLET_SELL_FLOW_OFF);
    return;
  }
  if (!own) return;
  await sellFlowOff(page);
  test.info().annotations.push({ type: 'runtime-switch-off', description: 'walletSellFlow=off' });
}

/**
 * Pays `sats` to the wallet's `address` in a block and waits until wallet-api holds the coin. /wallet/sell reads the
 * balance once, when it opens: opened before the coin is stored, it stays at the old balance and asks for no quote.
 */
export async function payForSale(address: string, sats: number): Promise<void> {
  const txid = await payTo(address, sats);
  await mineBlocks(1);
  await waitForChainTip(await blockCount());
  await waitForConfirmedCoin(address, txid);
}

/**
 * From step 1 of the wallet's own sale, once the exact quote of its amount is there ("Continue to review" opens only
 * then), to its review. Answers the review page.
 */
export async function reviewSale(page: Page): Promise<Locator> {
  const form = walletPage(page, 'Sell');
  await expect(form.getByTestId('wallet-sell-primary')).toBeEnabled({ timeout: 60_000 });
  await form.getByRole('button', { name: 'Continue to review' }).click();
  const review = walletPage(page, 'Check the sale');
  await expect(review.getByTestId('wallet-sell-review')).toBeVisible({ timeout: 30_000 });
  return review;
}

/**
 * The state below the amount of a paid sale (`done`, wallet-sell-done): the payout is in preparation. In the glass design
 * a sale wallet-api broadcast, «Bitcoin sent to DFX», waits for the Bitcoin network instead.
 */
export async function expectSaleOnItsWay(done: Locator): Promise<void> {
  const preparing = done.getByText('Payout in preparation', { exact: true });
  if (!glassOn()) return expect(preparing).toBeVisible();
  // The state of the payment moves on while the page shows it, so the title and the state are read together.
  await expect(async () => {
    const sent = (await done.getByTestId('wallet-sell-done-title').innerText()).trim() === 'Bitcoin sent to DFX';
    const state = sent ? done.getByText('Waiting for the Bitcoin network', { exact: true }) : preparing;
    await expect(state).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}
