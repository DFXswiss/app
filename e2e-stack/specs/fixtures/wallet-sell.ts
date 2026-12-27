import { expect, test, type Locator, type Page } from '@playwright/test';
import { appSwitch, RUNTIME_SWITCH_OFF_ANNOTATION, runSwitchSet } from './feature-switches';
import { walletPage } from './passkey-wallet';
import { switchOn } from './password-wallet';

/**
 * The passkey wallet's own bank sale on /wallet/sell (switch walletSellFlow) against the real DFX API and wallet-api of
 * the stack, shared by every case that sells through it (passkey-wallet.spec.ts,
 * passkey-transaction-confirmation.spec.ts).
 */

/**
 * Whether the harness builds show the wallet's own two steps of the bank sale. A case that depends on a switch reads it
 * from the switch set of the run (CONTRIBUTING.md; fixtures/feature-switches.ts, followSwitch, through switchOn, which
 * records each on the case): the tile opens /wallet/sell only with walletTradePages on, and /wallet/sell shows the two
 * steps only with walletSellFlow on. Both are read, so the case records both positions. While it answers false, a case
 * of the wallet's own sale proves the off position with expectNoWalletSellFlow instead of skipping.
 */
export function walletSellFlowOn(): boolean {
  const pages = switchOn('walletTradePages');
  const flow = switchOn('walletSellFlow');
  return pages && flow;
}

/**
 * The off position of the wallet's own bank sale (walletSellFlowOn false) for a case of its two steps, from the desk of
 * an open wallet: To bank of Send leads to the app's sell form, in the wallet's page /wallet/sell while
 * walletTradePages is on and as the hand-off to the app's /sell while it is off, and nothing of the two steps shows.
 */
export async function expectNoWalletSellFlow(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await walletPage(page, 'Send').getByRole('button', { name: 'To bank', exact: true }).click({ timeout: 30_000 });
  // The positions walletSellFlowOn followed and recorded already.
  if (appSwitch('walletTradePages')) {
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    await expect(walletPage(page, 'Sell').getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 60_000 });
  } else {
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 60_000 }).toBe('/sell');
  }
  await expect(page.getByTestId('wallet-sell-form')).toHaveCount(0);
  await expect(page.getByTestId('wallet-sell-primary')).toHaveCount(0);
  await expect(page.getByTestId('wallet-sell-review')).toHaveCount(0);
}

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
 * The runs of a case of /wallet/sell, as passkeyOnOpenRuns of fixtures/feature-switches.ts gives them for
 * walletPasskeyOnOpen: while the switch set of the run has the wallet's own sale (walletTradePages and walletSellFlow
 * on) and its build reads the runtime switch-off (the test switch set), both positions; while the set has it on in a
 * build that reads no override (prd.json), 'own' alone; while the set has it off, 'form' alone, the position of the
 * set. Call it where the cases are declared.
 */
export function saleFlows(): readonly SaleFlow[] {
  if (!(appSwitch('walletTradePages') && appSwitch('walletSellFlow'))) return ['form'];
  return runSwitchSet() === 'test' ? SALE_FLOWS : ['own'];
}

/** What the title of a case adds for its position. */
export const SALE_FLOW_TITLES: Record<SaleFlow, string> = {
  own: " (the wallet's own sale)",
  form: ' (switch walletSellFlow off)',
};

/**
 * Puts the case into its position before the app starts and records the positions of the set (walletSellFlowOn).
 * 'own' needs the wallet's own sale in the set (saleFlows declares it only then). 'form' is the position of a set that
 * holds the sale off; while the set holds it on, the case switches it off at runtime (sellFlowOff, which only a build
 * of the test switch set reads) and records that as `walletSellFlow=off` of type RUNTIME_SWITCH_OFF_ANNOTATION.
 */
export async function pickSaleFlow(page: Page, flow: SaleFlow): Promise<void> {
  const own = walletSellFlowOn();
  if (flow === 'own') {
    if (!own) {
      throw new Error('The run "own" of walletSellFlow needs the wallet\'s own sale in the switch set (saleFlows)');
    }
    return;
  }
  // Without the wallet's own page (walletTradePages off) the sale hands off to /sell in either position of the switch.
  if (!appSwitch('walletSellFlow') || !appSwitch('walletTradePages')) return;
  if (runSwitchSet() !== 'test') {
    throw new Error('The run "form" of walletSellFlow switched off at runtime needs the test switch set (saleFlows)');
  }
  await sellFlowOff(page);
  test.info().annotations.push({ type: RUNTIME_SWITCH_OFF_ANNOTATION, description: 'walletSellFlow=off' });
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
