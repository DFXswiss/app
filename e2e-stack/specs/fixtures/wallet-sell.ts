import { expect, test, type Locator, type Page } from '@playwright/test';
import { walletPage } from './passkey-wallet';
import { switchOn } from './password-wallet';

/**
 * The passkey wallet's own bank sale on /wallet/sell (switch walletSellFlow) against the real DFX API and wallet-api of
 * the stack, shared by every case that sells through it (passkey-wallet.spec.ts,
 * passkey-transaction-confirmation.spec.ts).
 */

/**
 * Whether the harness builds show the wallet's own two steps of the bank sale. A case that depends on a switch reads it
 * from the test switch set (CONTRIBUTING.md; fixtures/feature-switches.ts, testSwitch, through switchOn, which records
 * each on the case): the tile opens /wallet/sell only with walletTradePages on, and /wallet/sell shows the two steps only
 * with walletSellFlow on. Both are read, so the case records both positions.
 */
export function walletSellFlowOn(): boolean {
  const pages = switchOn('walletTradePages');
  const flow = switchOn('walletSellFlow');
  return pages && flow;
}

/** The reason of a case of the wallet's own sale that the test switch set leaves without it. */
export const WALLET_SELL_FLOW_OFF = 'walletTradePages or walletSellFlow is off in the test switch set';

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
 * The two positions of walletSellFlow a case of /wallet/sell runs in: 'own' is the wallet's own sale as the test switch
 * set has it, 'form' the app's sell form in the page, as a build with the switch off has it.
 */
export const SALE_FLOWS = ['own', 'form'] as const;
export type SaleFlow = (typeof SALE_FLOWS)[number];

/** What the title of a case adds for its position. */
export const SALE_FLOW_TITLES: Record<SaleFlow, string> = {
  own: " (the wallet's own sale)",
  form: ' (switch walletSellFlow off)',
};

/**
 * Puts the case into its position before the app starts: 'own' skips it while the test switch set leaves the wallet
 * without its own sale, 'form' switches the sale off at runtime (sellFlowOff).
 */
export async function pickSaleFlow(page: Page, flow: SaleFlow): Promise<void> {
  if (flow === 'own') test.skip(!walletSellFlowOn(), WALLET_SELL_FLOW_OFF);
  else await sellFlowOff(page);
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
