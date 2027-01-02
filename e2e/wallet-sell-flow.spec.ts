import { expect, test, type Page } from './visual/fixtures';
import {
  counterChecks,
  fitsEverywhere,
  layoutOf,
  reachableWhenScrolling,
  settle,
  type TradeFitOptions,
} from './helpers/trade-fit';
import {
  BTC_REGTEST,
  enterWalletSell,
  navigateInApp,
  openWalletSell,
  SELL_ACCOUNTS,
  SELL_PAYABLE,
  sellQuote,
  switchSellFlowOff,
  type SellScenario,
  type WalletSellOptions,
} from './helpers/wallet-sell-fixtures';
import { fulfillJson, SEND_DESTINATION } from './helpers/passkey-wallet';

/**
 * The DFX Web Wallet's own sale on /wallet/sell (switch walletSellFlow): the amount, the review and the confirmation.
 * Every screen fits the display in every state, also with the fee details and the account menu open: nothing scrolls,
 * nothing sticks out, no amount is cut off. The one exception (owner decision of 2026-12-21): where even the compact
 * step does not fit, at any size and orientation, the content area scrolls; the document never scrolls, and the title
 * bar and the primary action stay in sight (e2e/helpers/trade-fit.ts, measured as the bank purchase is). The DFX API is
 * answered by the synthetic fixtures of helpers/wallet-sell-fixtures.ts, wallet-api by the fixture wallet of
 * helpers/passkey-wallet.ts.
 *
 * Counter-checks: with WALLET_SELL_FIT_OFF=1 every screen is held at its loosest step (densification switched off),
 * and the fit check must then fail for the states that only fit dense; with WALLET_SELL_TOP_OFF=1 the space above the
 * title bar is taken away, and the check that the title bar keeps its margin must fail. A run without either variable
 * is the gate.
 */

// Every test opens its own page with its own routes, so the tests of this file spread over the workers and the CI
// shards (as e2e/wallet-buy-flow.spec.ts).
test.describe.configure({ mode: 'parallel' });

const FIT: TradeFitOptions = {
  // The sizes of e2e/wallet-buy-flow.spec.ts: these never scroll.
  sizes: [
    { width: 320, height: 568 },
    { width: 360, height: 640 },
    { width: 375, height: 667 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
    { width: 667, height: 375 },
    { width: 844, height: 390 },
    { width: 768, height: 1024 },
    { width: 1280, height: 720 },
    { width: 1440, height: 900 },
  ],
  // Windows so low that the compact step may not fit: everything fits, or the content area scrolls.
  mayScrollSizes: [
    { width: 568, height: 320 },
    { width: 640, height: 320 },
    { width: 740, height: 320 },
    { width: 667, height: 250 },
    { width: 568, height: 300 },
    { width: 400, height: 321 },
    { width: 360, height: 330 },
    { width: 430, height: 360 },
    { width: 480, height: 360 },
    { width: 568, height: 321 },
    { width: 640, height: 360 },
  ],
  fitOff: 'WALLET_SELL_FIT_OFF',
  topOff: 'WALLET_SELL_TOP_OFF',
};

const fits = (page: Page, state: string) => fitsEverywhere(page, state, FIT);

// Every screenshot with the pointer at rest in the top-left corner, never on the control it just clicked (its hover
// state would show).
async function shot(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot(name);
}

async function openForm(page: Page, scenario: SellScenario, options: WalletSellOptions = {}): Promise<void> {
  await counterChecks(page, FIT);
  await page.setViewportSize({ width: 390, height: 844 });
  await openWalletSell(page, scenario, options);
}

async function quoted(page: Page): Promise<void> {
  // An amount of the offer: neither the "0" of no amount nor the empty placeholder of one that loads.
  await expect(page.getByTestId('wallet-sell-received')).toHaveText(/[1-9]/, { timeout: 30_000 });
  await expect(page.getByTestId('wallet-sell-primary')).toBeEnabled();
}

// A payment that was prepared again; the fixture wallet prepares every payment with the same fee.
const PREPARED_AGAIN = /^This payment had to be prepared again\. .*Network fee: 282 sats$/;

const amountField = (page: Page) => page.getByRole('textbox', { name: 'You sell' });

async function openReview(page: Page): Promise<void> {
  await amountField(page).fill(SELL_PAYABLE);
  await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
  await quoted(page);
  await page.getByTestId('wallet-sell-primary').click();
  await expect(page.getByTestId('wallet-sell-review')).toBeVisible();
}

// The open account menu lies whole inside the window, also where it turns upwards or is limited to its room.
async function menuInside(page: Page): Promise<void> {
  for (const size of [...FIT.sizes, ...FIT.mayScrollSizes]) {
    await page.setViewportSize(size);
    await settle(page);
    const box = await page.getByRole('listbox', { name: 'Payout account' }).boundingBox();
    expect.soft(box, `account menu at ${size.width}x${size.height}`).not.toBeNull();
    if (!box) continue;
    expect.soft(box.y, `account menu top at ${size.width}x${size.height}`).toBeGreaterThanOrEqual(-1);
    expect
      .soft(box.y + box.height, `account menu bottom at ${size.width}x${size.height}`)
      .toBeLessThanOrEqual(size.height + 1);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
}

// The IBAN of the row "Payout to" is never cut off: it shows whole, whole at the small size, or short with the dots
// in its middle (ibanFit of wallet-sell-flow.tsx). Asked before the first image of a state, without a change of the
// window: the row decides its fit again once the IBAN's own font is loaded, not only when its size changes.
async function ibanNotCut(page: Page, state: string): Promise<void> {
  const cut = () =>
    page.getByTestId('wallet-sell-iban').evaluate((element) => {
      const iban = element as HTMLElement;
      return iban.scrollWidth > iban.clientWidth + 1
        ? `${iban.dataset.fit}: ${iban.scrollWidth}px in ${iban.clientWidth}px`
        : null;
    });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect.poll(cut, { message: `${state}: the IBAN of the payout row`, timeout: 5_000 }).toBeNull();
}

// The text of the line under the amount to sell ("Available 0.0015 BTC") and the round arrow between the two cards do
// not overlap on any size of the fit check: the boxes of the text itself (a range over the line's content), not of the
// paragraph, against the box of the arrow.
async function amountLineClear(page: Page, state: string): Promise<void> {
  for (const size of FIT.sizes) {
    await page.setViewportSize(size);
    await settle(page);
    const overlap = await page.evaluate(() => {
      const line = document.querySelector('[data-testid="wallet-sell-limit"]');
      const arrow = document.querySelector('[data-testid="wallet-sell-form"] .wtk-arrow');
      if (!line || !arrow) return 'line or arrow missing';
      const range = document.createRange();
      range.selectNodeContents(line);
      const a = arrow.getBoundingClientRect();
      for (const r of Array.from(range.getClientRects())) {
        const x = Math.min(r.right, a.right) - Math.max(r.left, a.left);
        const y = Math.min(r.bottom, a.bottom) - Math.max(r.top, a.top);
        if (x > 0.5 && y > 0.5) return `text ${Math.round(x)}x${Math.round(y)}px under the arrow`;
      }
      return null;
    });
    expect.soft(overlap, `${state}: amount line and arrow at ${size.width}x${size.height}`).toBeNull();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
}

// In a window 320px high the open account menu takes only the room of its side and scrolls inside itself (the kit's
// menuPlacement): every option, "Add bank account" included, can be scrolled to, lies then inside the menu and the
// window, and takes a press.
const MENU_SCROLL_SIZES = [
  { width: 568, height: 320 },
  { width: 640, height: 320 },
  { width: 740, height: 320 },
];

async function menuOptionsReachable(page: Page): Promise<void> {
  for (const size of MENU_SCROLL_SIZES) {
    await page.setViewportSize(size);
    await settle(page);
    const menu = page.getByRole('listbox', { name: 'Payout account' });
    const options = menu.getByRole('option');
    const count = await options.count();
    const names: string[] = [];
    for (let index = 0; index < count; index++) {
      const option = options.nth(index);
      const name = (await option.innerText()).replace(/\s+/g, ' ').trim();
      names.push(name);
      await option.scrollIntoViewIfNeeded();
      const box = await option.boundingBox();
      const frame = await menu.boundingBox();
      const where = `option "${name}" at ${size.width}x${size.height}`;
      expect.soft(box && frame, where).not.toBeNull();
      if (!box || !frame) continue;
      expect.soft(box.y, `${where}: top in the menu`).toBeGreaterThanOrEqual(frame.y - 1);
      expect.soft(box.y + box.height, `${where}: bottom in the menu`).toBeLessThanOrEqual(frame.y + frame.height + 1);
      expect.soft(box.y, `${where}: top in the window`).toBeGreaterThanOrEqual(-1);
      expect.soft(box.y + box.height, `${where}: bottom in the window`).toBeLessThanOrEqual(size.height + 1);
      await option.click({ trial: true, timeout: 5_000 });
    }
    expect
      .soft(
        names.some((name) => name.includes('Add bank account')),
        `options at ${size.width}x${size.height}`,
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
}

test.describe('wallet sell flow: every step fits the screen without scrolling', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  // Every state is measured on twenty-one sizes, some cases several states: more than the default minute.
  test.describe.configure({ timeout: 300_000 });

  test('step 1 with an offer: the details closed and open, in EUR, and the account menu', async ({ page }) => {
    await openForm(page, 'ok');
    await quoted(page);
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('1 BTC = 86 420.50 CHF');
    await expect(page.getByTestId('wallet-sell-limit')).toHaveText('Available 0.0015 BTC');
    await ibanNotCut(page, 'form at 390x844');
    await shot(page, 'wallet-sell-form-390.png');
    await fits(page, 'form');
    await amountLineClear(page, 'form');
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    await ibanNotCut(page, 'form at 320x568');
    await shot(page, 'wallet-sell-form-320.png');
    await page.setViewportSize({ width: 390, height: 844 });

    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await expect(page.getByTestId('wallet-trade-fees')).toBeVisible();
    await shot(page, 'wallet-sell-form-fees-390.png');
    await fits(page, 'form with fees');
    await amountLineClear(page, 'form with fees');
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    await shot(page, 'wallet-sell-form-fees-320.png');
    await page.setViewportSize({ width: 844, height: 390 });
    await settle(page);
    await ibanNotCut(page, 'form at 844x390');
    await shot(page, 'wallet-sell-form-fees-844x390.png');
    await page.setViewportSize({ width: 390, height: 844 });

    await page.getByRole('button', { name: 'EUR', exact: true }).click();
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('1 BTC = 92 150.00 EUR', { timeout: 30_000 });
    await fits(page, 'form in EUR with fees');

    await page.getByRole('button', { name: /Payout to/ }).click();
    await expect(page.getByRole('listbox', { name: 'Payout account' })).toBeVisible();
    await shot(page, 'wallet-sell-account-menu-390.png');
    await fits(page, 'form with the account menu');
    await menuInside(page);
    await menuOptionsReachable(page);
  });

  test('step 1 while the offer loads', async ({ page }) => {
    await openForm(page, 'loading');
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
    await expect(page.getByTestId('wallet-sell-primary')).toBeDisabled();
    await shot(page, 'wallet-sell-loading-390.png');
    await fits(page, 'loading');
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await fits(page, 'loading with details');
  });

  // The form stands in its final place from the first moment: nothing moves when the DFX session, the lists, the
  // balance and the offer arrive, on any size.
  test('step 1 keeps its place from the DFX sign-in to the offer', async ({ page }) => {
    let signIn: () => void = () => undefined;
    let quote: () => void = () => undefined;
    const hold = {
      signIn: new Promise<void>((resolve) => (signIn = resolve)),
      quote: new Promise<void>((resolve) => (quote = resolve)),
    };
    await counterChecks(page, FIT);
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletSell(page, 'ok', { hold });
    const pending = page.getByTestId('passkey-trade-pending-fit');
    await expect(pending.getByRole('status')).toHaveText('Connecting to your DFX account…');
    await expect(pending.getByRole('button', { name: 'Continue to review' })).toBeDisabled();
    await shot(page, 'wallet-sell-signin-pending-390.png');
    const waiting = await layoutOf(page, FIT.sizes);
    expect(waiting['390x844'].length).toBeGreaterThan(8);
    signIn();
    await expect(page.getByTestId('wallet-sell-form')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
    expect(await layoutOf(page, FIT.sizes)).toEqual(waiting);
    quote();
    await quoted(page);
    expect(await layoutOf(page, FIT.sizes)).toEqual(waiting);
  });

  test('step 1 below the minimum and above the balance', async ({ page }) => {
    await openForm(page, 'min');
    await expect(page.locator('#wallet-sell-amount-note')).toHaveText('At least 0.0001 BTC', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-sell-limit')).toHaveText('Available 0.0015 BTC');
    await page.getByTestId('wallet-sell-primary').click();
    await expect(amountField(page)).toBeFocused();
    // No amount is light grey, so its 0 never reads like a quoted one.
    await expect(page.getByTestId('wallet-sell-received')).toHaveText('0');
    await expect(page.getByTestId('wallet-sell-received')).toHaveCSS('color', 'rgb(214, 219, 226)');
    await shot(page, 'wallet-sell-min-390.png');
    await fits(page, 'minimum');

    await amountField(page).fill('0.002');
    await expect(page.locator('#wallet-sell-amount-note')).toHaveText("You don't have that much available");
    // No offer is asked for above the balance: the rate line says so, never that one loads.
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Enter another amount');
    await page.getByTestId('wallet-sell-primary').click();
    await expect(amountField(page)).toBeFocused();
    await shot(page, 'wallet-sell-over-390.png');
    await fits(page, 'above the balance');
  });

  test('step 1 when the identity must be verified first: a notice without a way out', async ({ page }) => {
    await openForm(page, 'kyc', { kycLevel: 10 });
    const notice = page.getByTestId('wallet-sell-kyc');
    await expect(notice).toContainText('Verify identity', { timeout: 30_000 });
    await expect(notice).toContainText('This sale needs a verified account.');
    await expect(notice.getByRole('button')).toHaveCount(0);
    await expect(notice.getByRole('link')).toHaveCount(0);
    await expect(page.getByTestId('wallet-sell-primary')).toBeDisabled();
    await shot(page, 'wallet-sell-kyc-390.png');
    await fits(page, 'kyc');
  });

  // The quote's own code decides the notice, not the KYC level: a verified account above its limit reads the limit.
  test('step 1 above the trading limit of a verified account', async ({ page }) => {
    await openForm(page, 'limit');
    const notice = page.getByTestId('wallet-sell-kyc');
    await expect(notice).toContainText('This sale is above your trading limit.', { timeout: 30_000 });
    await expect(notice).not.toContainText('Verify identity');
    await expect(notice.getByRole('button')).toHaveCount(0);
    await expect(page.getByTestId('wallet-sell-primary')).toBeDisabled();
    await shot(page, 'wallet-sell-limit-390.png');
    await fits(page, 'limit');
  });

  test('step 1 when DFX cannot be reached', async ({ page }) => {
    await openForm(page, 'dfx');
    await expect(page.getByTestId('wallet-sell-error')).toContainText('DFX could not be reached', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-sell-primary')).toHaveText('Try again');
    await shot(page, 'wallet-sell-dfx-390.png');
    await fits(page, 'dfx');
  });

  test('step 1 when DFX refuses the sale', async ({ page }) => {
    await openForm(page, 'refused');
    await expect(page.getByTestId('wallet-sell-error')).toContainText('Asset not sellable', { timeout: 30_000 });
    await shot(page, 'wallet-sell-refused-390.png');
    await fits(page, 'refused');
  });

  test('step 1 without a bank account, and the dialog that adds one', async ({ page }) => {
    await openForm(page, 'noAccount');
    await expect(page.getByTestId('wallet-sell-no-account')).toContainText('No bank account yet', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-sell-primary')).toBeDisabled();
    await shot(page, 'wallet-sell-no-account-390.png');
    await fits(page, 'no account');

    await page.getByTestId('wallet-sell-no-account').getByRole('button', { name: 'Add bank account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add bank account' });
    await expect(dialog.getByText('IBAN', { exact: true })).toBeVisible();
    // The form of the app has the button and the field names of the wallet.
    const add = dialog.getByRole('button', { name: 'Add bank account' });
    await expect(add).toHaveCSS('text-transform', 'none');
    await expect(add).toHaveCSS('min-height', '52px');
    await expect(add).toHaveCSS('background-color', 'rgb(227, 227, 233)');
    await expect(dialog.locator('label.text-start').first()).toHaveCSS('padding-left', '0px');
    await shot(page, 'wallet-sell-add-account-390.png');
    await page.setViewportSize({ width: 1280, height: 720 });
    await settle(page);
    await shot(page, 'wallet-sell-add-account-1280.png');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('the lists of the form do not load', async ({ page }) => {
    await openForm(page, 'listsFailed');
    await expect(page.getByTestId('wallet-sell-lists-error')).toBeVisible();
    await shot(page, 'wallet-sell-lists-failed-390.png');
    await fits(page, 'lists failed');
  });

  // The sign-in states of the fitted page stand in its screen: the content on top, Try again as the main button.
  test('the DFX sign-in of the page failed', async ({ page }) => {
    await openForm(page, 'signinFailed');
    const failed = page.getByTestId('passkey-trade-dfx');
    await expect(failed).toHaveClass(/wtk-fit/);
    await expect(failed.getByRole('button', { name: 'Try again' })).toBeEnabled();
    await shot(page, 'wallet-sell-signin-failed-390.png');
    await fits(page, 'sign-in failed');
  });

  test('a chain DFX sells nothing on', async ({ page }) => {
    await openForm(page, 'unavailable');
    await expect(page.getByTestId('wallet-trade-unavailable')).toHaveText(
      'Selling from this wallet is not available yet.',
    );
    await shot(page, 'wallet-sell-unavailable-390.png');
  });

  test('step 2, the payment and the confirmation', async ({ page }) => {
    await openForm(page, 'ok');
    await openReview(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Check the sale' })).toBeVisible();
    await expect(page.getByTestId('wallet-sell-summary')).toContainText('0.0005 BTC');
    await expect(page.getByTestId('wallet-sell-network')).toContainText('Set when sending');
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toHaveCount(1);
    // A verified account: the DFX API asks for no screening notice.
    await expect(page.getByTestId('wallet-sell-sanction')).toHaveCount(0);
    await shot(page, 'wallet-sell-review-390.png');
    await fits(page, 'review');
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    await shot(page, 'wallet-sell-review-320.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await settle(page);

    await page.getByTestId('wallet-sell-confirm').click();
    await expect(page.getByTestId('wallet-sell-done')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('wallet-sell-done-title')).toHaveText('Bitcoin sent to DFX', {
      timeout: 30_000,
    });
    await expect(page.getByText('Waiting for the Bitcoin network', { exact: true })).toBeVisible();
    await shot(page, 'wallet-sell-done-390.png');
    await fits(page, 'done');
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    await shot(page, 'wallet-sell-done-320.png');
  });

  // The network refused the last attempt to send the payment. An attempt before it may have reached the network without
  // an answer (`broadcastAt` null is no proof), so it can still be confirmed and no page promises a payout or offers a
  // new sale. The wallet's own sale, the app's sell form in the wallet page (the confirmation /sell and /sell/info show
  // as well) and a sale into the fiat balance.
  const OPEN = { status: 'rejected', broadcastAt: null };

  test('the confirmation of a sale whose outcome is open', async ({ page }) => {
    await openForm(page, 'ok', { sentRow: OPEN });
    await openReview(page);
    await page.getByTestId('wallet-sell-confirm').click();
    await expect(page.getByTestId('wallet-sell-done-title')).toHaveText('Sale sent, outcome open', { timeout: 60_000 });
    await expect(page.getByText('Payout in preparation')).toHaveCount(0);
    await shot(page, 'wallet-sell-not-final-390.png');
    await fits(page, 'done with an open outcome');
  });

  test("the app's sell form after a sale whose outcome is open", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletSell(page, 'ok', { sentRow: OPEN, appForm: true });
    const sell = page.getByRole('region', { name: 'Sell' });
    await sell.getByRole('spinbutton').first().fill(SELL_PAYABLE);
    await sell.getByRole('button', { name: 'Complete transaction in your wallet' }).click({ timeout: 30_000 });
    await expect(sell.getByTestId('sell-not-final')).toContainText('Sale sent, outcome open', { timeout: 60_000 });
    await shot(page, 'wallet-sell-app-form-not-final-390.png');
  });

  test('a sale into the fiat balance whose outcome is open', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletSell(page, 'ok', { sentRow: OPEN });
    await page.evaluate(() => {
      window.history.pushState({}, '', '/wallet/fiat-balance?action=sell&currency=CHF');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.getByLabel('Asset', { exact: true }).selectOption(String(BTC_REGTEST.id));
    await page.getByLabel('Amount of the asset').fill(SELL_PAYABLE);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('button', { name: 'Pay from wallet' }).click();
    await expect(page.getByTestId('fiat-sell-not-final')).toContainText('Sale sent, outcome open', { timeout: 60_000 });
    await shot(page, 'wallet-sell-fiat-balance-not-final-390.png');
  });

  // The notice of the name screening follows the capability the DFX API names for the account of this session.
  test('step 2 with the screening notice of an account the DFX API asks it for', async ({ page }) => {
    await openForm(page, 'ok', { kycLevel: 10 });
    await openReview(page);
    await expect(page.getByTestId('wallet-sell-sanction')).toBeVisible();
    await shot(page, 'wallet-sell-review-screening-390.png');
    await fits(page, 'review with the screening notice');
  });

  test('step 2 when wallet-api refuses the payment', async ({ page }) => {
    await openForm(page, 'ok', { desk: { submit: 'refused' } });
    await openReview(page);
    await page.getByTestId('wallet-sell-confirm').click();
    await expect(page.getByTestId('wallet-sell-send-error')).toBeVisible({ timeout: 60_000 });
    await shot(page, 'wallet-sell-send-error-390.png');
    await fits(page, 'send error');
  });

  // The DFX API pays out less at the confirmation than the confirmed offer: nothing is paid, and the review shows the
  // new offer for a new confirmation.
  test('step 2 when the offer changed at the confirmation', async ({ page }) => {
    await openForm(page, 'ok');
    await openReview(page);
    const summary = page.getByTestId('wallet-sell-summary');
    await expect(summary).toContainText('42.17');
    // Registered last, so it answers before the offer of the sale's own routes: the price fell to CHF 85,940.
    await page.route(/\/v1\/sell\/paymentInfos/, (route) =>
      fulfillJson(route, sellQuote(Number(SELL_PAYABLE), 'CHF', { id: 816 }, 85940)),
    );
    await page.getByTestId('wallet-sell-confirm').click();
    await expect(page.getByTestId('wallet-sell-send-error')).toHaveText(
      'The offer for this sale changed. Nothing was sent. Check it and confirm again.',
      { timeout: 60_000 },
    );
    await expect(summary).toContainText('41.93');
    await expect(page.getByTestId('wallet-sell-confirm')).toBeEnabled();
    await shot(page, 'wallet-sell-quote-changed-390.png');
    await fits(page, 'offer changed');
  });

  // wallet-api answers that the confirmed payment can no longer be sent (410 PrepareExpired): it is prepared again, and
  // the review shows its network fee for a new confirmation. When that one ends as well, the sale stays on the review.
  test('step 2 when the payment of the sale can no longer be sent', async ({ page }) => {
    await openForm(page, 'ok', { desk: { submit: 'expired' } });
    await openReview(page);
    await page.getByTestId('wallet-sell-confirm').click();
    await expect(page.getByTestId('wallet-sell-send-error')).toHaveText(PREPARED_AGAIN, { timeout: 60_000 });
    await expect(page.getByTestId('wallet-sell-network')).toContainText('282 sats');
    await expect(page.getByTestId('wallet-sell-confirm')).toBeEnabled();
    await shot(page, 'wallet-sell-prepared-again-390.png');
    await fits(page, 'payment prepared again');

    await page.getByTestId('wallet-sell-confirm').click();
    await expect(page.getByTestId('wallet-sell-send-error')).toHaveText(
      'The payment for this sale had to be stopped. Nothing was sent. Check the sale and confirm it again.',
      { timeout: 60_000 },
    );
    await expect(page.getByTestId('wallet-sell-confirm')).toBeEnabled();
    await shot(page, 'wallet-sell-prepare-ended-390.png');
    await fits(page, 'payment ended');
  });

  test('a payment wallet-api lets wait is kept with Try again', async ({ page }) => {
    await openForm(page, 'ok', { desk: { submit: 'retryable' } });
    await openReview(page);
    await page.getByTestId('wallet-sell-confirm').click();
    await expect(page.getByTestId('sell-kept-payment')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('sell-kept-order')).toContainText('0.0005 BTC');
    await shot(page, 'wallet-sell-kept-390.png');
    await fits(page, 'kept');
  });
});

// The same changed offer on the other three pages the wallet pays a sale from: the app's sell form, /sell/info and the
// sale into a fiat balance. Each shows the new offer with its notice, ready for a new confirmation, and wallet-api is
// never asked for a payment. These pages are not the wallet's own sale, so the fit check does not hold for them.
test.describe('the offer of a sale changed on the other sale pages', () => {
  test.use({ viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: 'reduce' } });

  const NOTICE = 'The offer for this sale changed. Nothing was sent. Check it and confirm again.';

  // Registered last, so it answers before the sale's own routes. Returns the switch to the price of CHF 85,940.
  async function answerQuotes(page: Page, path: RegExp, overrides: Record<string, unknown> = {}): Promise<() => void> {
    let changed = false;
    await page.route(path, (route) =>
      fulfillJson(
        route,
        changed
          ? sellQuote(Number(SELL_PAYABLE), 'CHF', { id: 816, ...overrides }, 85940)
          : sellQuote(Number(SELL_PAYABLE), 'CHF', overrides),
      ),
    );
    return () => {
      changed = true;
    };
  }

  function preparedPayments(page: Page): string[] {
    const prepared: string[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/bitcoin/BitcoinRegtest/prepare')) prepared.push(request.url());
    });
    return prepared;
  }

  test('the sell form of the app', async ({ page }) => {
    await switchSellFlowOff(page);
    const unexpected = await enterWalletSell(page, 'ok');
    const lowerPrice = await answerQuotes(page, /\/v1\/sell\/paymentInfos/);
    const prepared = preparedPayments(page);
    const sell = page.getByRole('region', { name: 'Sell' });
    const amount = sell.getByRole('spinbutton').first();
    await expect(amount).toBeVisible({ timeout: 30_000 });
    await amount.fill(SELL_PAYABLE);
    const confirm = sell.getByRole('button', { name: 'Complete transaction in your wallet' });
    await expect(confirm).toBeEnabled({ timeout: 30_000 });

    lowerPrice();
    await confirm.click();
    const notice = sell.getByTestId('sell-quote-changed');
    await expect(notice).toHaveText(NOTICE, { timeout: 30_000 });
    await expect(confirm).toBeEnabled();
    await notice.scrollIntoViewIfNeeded();
    await shot(page, 'wallet-sell-quote-changed-app-form-390.png');
    expect(prepared).toEqual([]);
    expect(unexpected).toEqual([]);
  });

  test('/sell/info', async ({ page }) => {
    const link = `&asset-in=BTC&asset-out=CHF&amount-in=${SELL_PAYABLE}&bank-account=${SELL_ACCOUNTS[0].iban}`;
    const unexpected = await openWalletSell(page, 'ok', { desk: { search: link } });
    // The page counts down the 15 minutes of an offer and asks for a new one at their end, so this one is of now.
    const lowerPrice = await answerQuotes(page, /\/v1\/sell\/paymentInfos/, { timestamp: new Date().toISOString() });
    // The page asks every few seconds whether the sale arrived; it did not.
    await page.route(/\/v1\/transaction\//, (route) =>
      fulfillJson(route, { statusCode: 404, message: 'Transaction not found' }, 404),
    );
    const prepared = preparedPayments(page);
    await navigateInApp(page, '/sell/info');
    await expect(page.getByText('42.17 CHF')).toBeVisible({ timeout: 30_000 });
    // The countdown starts a second after the offer; until then a loading sign stands in its place.
    await expect(page.getByText(/is fixed for/)).toBeVisible();
    const confirm = page.getByRole('button', { name: 'Complete transaction in your wallet' });
    await expect(confirm).toBeEnabled();

    lowerPrice();
    await confirm.click();
    await expect(page.getByTestId('sell-info-payment-error')).toHaveText(NOTICE, { timeout: 30_000 });
    await expect(page.getByText('41.93 CHF')).toBeVisible();
    await expect(confirm).toBeEnabled();
    await page.mouse.move(0, 0);
    // The line with the running countdown differs in every run.
    await expect(page).toHaveScreenshot('wallet-sell-quote-changed-sell-info-390.png', {
      fullPage: true,
      mask: [page.getByText(/is fixed for/)],
    });
    expect(prepared).toEqual([]);
    expect(unexpected).toEqual([]);
  });

  test('the sale into a fiat balance', async ({ page }) => {
    // The page needs the DFX sign-in of the wallet, which its sell page makes.
    const unexpected = await openWalletSell(page, 'ok');
    // A sale into a balance names no payout account.
    const lowerPrice = await answerQuotes(page, /\/v1\/fiatBalance\/sell/, { beneficiary: undefined });
    const prepared = preparedPayments(page);
    await navigateInApp(page, '/wallet/fiat-balance?action=sell&currency=CHF');
    await page.getByLabel('Asset', { exact: true }).selectOption(String(BTC_REGTEST.id));
    await page.getByLabel('Amount of the asset').fill(SELL_PAYABLE);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    const details = page.getByTestId('fiat-sell-details');
    await expect(details).toContainText('42.17', { timeout: 30_000 });

    lowerPrice();
    const pay = page.getByRole('button', { name: 'Pay from wallet' });
    await pay.click();
    await expect(page.getByText(NOTICE)).toBeVisible({ timeout: 30_000 });
    await expect(details).toContainText('41.93');
    await expect(pay).toBeEnabled();
    await page.mouse.move(0, 0);
    await expect(page).toHaveScreenshot('wallet-sell-quote-changed-fiat-balance-390.png', { fullPage: true });
    expect(prepared).toEqual([]);
    expect(unexpected).toEqual([]);
  });
});

// A payment that could no longer be sent and was prepared again, on the same three pages: each shows its network fee and
// waits for a new confirmation. And /sell/info loaded again while the outcome of its payment is unknown.
test.describe('the payment of a sale on the other sale pages', () => {
  test.use({ viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: 'reduce' } });

  const LINK = `&asset-in=BTC&asset-out=CHF&amount-in=${SELL_PAYABLE}&bank-account=${SELL_ACCOUNTS[0].iban}`;

  // /sell/info counts down the 15 minutes of an offer, so its offer is of now; the sale has not arrived.
  async function openSellInfo(page: Page, submit: 'expired' | 'other-txid'): Promise<void> {
    await openWalletSell(page, 'ok', { desk: { submit, search: LINK } });
    await page.route(/\/v1\/sell\/paymentInfos/, (route) =>
      fulfillJson(route, sellQuote(Number(SELL_PAYABLE), 'CHF', { timestamp: new Date().toISOString() })),
    );
    await page.route(/\/v1\/transaction\//, (route) =>
      fulfillJson(route, { statusCode: 404, message: 'Transaction not found' }, 404),
    );
    await navigateInApp(page, '/sell/info');
    await expect(page.getByText(/is fixed for/)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
  }

  test('prepared again in the sell form of the app', async ({ page }) => {
    await openWalletSell(page, 'ok', { desk: { submit: 'expired' }, appForm: true });
    const sell = page.getByRole('region', { name: 'Sell' });
    await sell.getByRole('spinbutton').first().fill(SELL_PAYABLE);
    const confirm = sell.getByRole('button', { name: 'Complete transaction in your wallet' });
    await confirm.click({ timeout: 30_000 });
    const notice = sell.getByText(PREPARED_AGAIN);
    await expect(notice).toBeVisible({ timeout: 60_000 });
    await expect(confirm).toBeEnabled();
    await notice.scrollIntoViewIfNeeded();
    await shot(page, 'wallet-sell-prepared-again-app-form-390.png');
  });

  test('prepared again on /sell/info', async ({ page }) => {
    await openSellInfo(page, 'expired');
    await expect(page.getByTestId('sell-info-payment-error')).toHaveText(PREPARED_AGAIN, { timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Complete transaction in your wallet' })).toBeEnabled();
    await page.mouse.move(0, 0);
    // The line with the running countdown differs in every run.
    await expect(page).toHaveScreenshot('wallet-sell-prepared-again-sell-info-390.png', {
      fullPage: true,
      mask: [page.getByText(/is fixed for/)],
    });
  });

  test('prepared again in the sale into a fiat balance', async ({ page }) => {
    await openWalletSell(page, 'ok', { desk: { submit: 'expired' } });
    await navigateInApp(page, '/wallet/fiat-balance?action=sell&currency=CHF');
    await page.getByLabel('Asset', { exact: true }).selectOption(String(BTC_REGTEST.id));
    await page.getByLabel('Amount of the asset').fill(SELL_PAYABLE);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    const pay = page.getByRole('button', { name: 'Pay from wallet' });
    await pay.click();
    await expect(page.getByTestId('fiat-sell-prepared-again')).toHaveText(PREPARED_AGAIN, { timeout: 60_000 });
    await expect(pay).toBeEnabled();
    await page.mouse.move(0, 0);
    await expect(page).toHaveScreenshot('wallet-sell-prepared-again-fiat-balance-390.png', { fullPage: true });
  });

  test('/sell/info loaded again while the outcome of its payment is unknown', async ({ page }) => {
    await openSellInfo(page, 'other-txid');
    await expect(page.getByTestId('sell-info-payment-error')).toBeVisible({ timeout: 60_000 });
    await page.goto(`/sell/info?lang=en${LINK}`);
    const open = page.getByTestId('sell-info-open-payment');
    await expect(open).toContainText('0.0005 BTC', { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Check again' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Complete transaction in your wallet' })).toHaveCount(0);
    await expect(page.getByText(SEND_DESTINATION)).toHaveCount(0);
    await page.mouse.move(0, 0);
    await expect(page).toHaveScreenshot('wallet-sell-open-payment-sell-info-390.png', { fullPage: true });
  });
});

test.describe('wallet sell flow: where even the compact step does not fit, the content area scrolls', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test.describe.configure({ timeout: 180_000 });

  // 667x250, 568x300 and, in one column, 400x300 and 360x300: the content area itself scrolls, nothing else does,
  // nothing is cut off, and the primary action is reachable and takes a press.
  test('the content area scrolls instead of cutting anything off', async ({ page }) => {
    const narrow = [
      { width: 360, height: 300 },
      { width: 400, height: 300 },
    ];
    // The state at 667x250 and at both narrow sizes.
    const lowWindows = async (state: string, scrolled: string[]) => {
      if (await reachableWhenScrolling(page, state)) scrolled.push(state);
      for (const size of narrow) {
        if (await reachableWhenScrolling(page, `${state} ${size.width}x${size.height}`, size)) {
          scrolled.push(`${state} ${size.width}`);
        }
      }
    };
    await openForm(page, 'ok');
    await quoted(page);
    const scrolled: string[] = [];
    await lowWindows('form', scrolled);
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await lowWindows('form with fees', scrolled);
    if (await reachableWhenScrolling(page, 'form with fees', { width: 568, height: 300 }))
      scrolled.push('fees 568x300');
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await openReview(page);
    await lowWindows('review', scrolled);
    await page.getByTestId('wallet-sell-confirm').click();
    await expect(page.getByTestId('wallet-sell-done')).toBeVisible({ timeout: 60_000 });
    await lowWindows('done', scrolled);
    // At least one of these states really needs the scrolling content area, so the case proves it, not only fits.
    expect(scrolled.length, `states that scrolled: ${scrolled.join(', ')}`).toBeGreaterThan(0);
  });
});

// The steps of a sale on the desktop, and on both sizes with the glass effect off (Settings, "Glass effect"). The
// phone pictures with the effect on are those of the cases above.
for (const effect of ['on', 'off'] as const) {
  test.describe(`wallet sell flow: every step with the glass effect ${effect}`, () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } });
    test.describe.configure({ timeout: 120_000 });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('dfx.wallet.glass', value), effect);
    });

    async function shots(page: Page, step: string): Promise<void> {
      if (effect === 'off') {
        await expect(page.locator('#app-root')).toHaveClass(/dfx-wallet-opaque/);
        await shot(page, `wallet-sell-${step}-off-390.png`);
      }
      await page.setViewportSize({ width: 1280, height: 720 });
      await settle(page);
      await shot(page, `wallet-sell-${step}${effect === 'off' ? '-off' : ''}-1280.png`);
      await page.setViewportSize({ width: 390, height: 844 });
      await settle(page);
    }

    test('the amount, the payout accounts, the review and the confirmation', async ({ page }) => {
      await openForm(page, 'ok');
      await quoted(page);
      await ibanNotCut(page, 'form');
      await shots(page, 'form');
      await page.getByRole('button', { name: /Payout to/ }).click();
      await expect(page.getByRole('listbox', { name: 'Payout account' })).toBeVisible();
      await shots(page, 'account-menu');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('listbox', { name: 'Payout account' })).toHaveCount(0);
      await openReview(page);
      await shots(page, 'review');
      await page.getByTestId('wallet-sell-confirm').click();
      await expect(page.getByTestId('wallet-sell-done-title')).toHaveText('Bitcoin sent to DFX', {
        timeout: 60_000,
      });
      await shots(page, 'done');
    });

    test('while the offer loads', async ({ page }) => {
      await openForm(page, 'loading');
      await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
      await shots(page, 'loading');
    });

    test('below the minimum', async ({ page }) => {
      await openForm(page, 'min');
      await expect(page.locator('#wallet-sell-amount-note')).toHaveText('At least 0.0001 BTC', { timeout: 30_000 });
      await shots(page, 'min');
    });

    test('without a bank account', async ({ page }) => {
      await openForm(page, 'noAccount');
      await expect(page.getByTestId('wallet-sell-no-account')).toContainText('No bank account yet', {
        timeout: 30_000,
      });
      await shots(page, 'no-account');
    });

    test('when wallet-api refuses the payment', async ({ page }) => {
      await openForm(page, 'ok', { desk: { submit: 'refused' } });
      await openReview(page);
      await page.getByTestId('wallet-sell-confirm').click();
      await expect(page.getByTestId('wallet-sell-send-error')).toBeVisible({ timeout: 60_000 });
      await shots(page, 'send-error');
    });
  });
}
