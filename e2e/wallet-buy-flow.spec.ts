import { expect, test, type Page } from './visual/fixtures';
import { openWalletBuy, type BuyScenario } from './helpers/wallet-buy-fixtures';

/**
 * The passkey wallet's own bank purchase on /wallet/buy (switch walletBuyFlow): the amount, the bank transfer and the
 * confirmation. Every screen fits the display in every state, also with the fee details open: nothing scrolls, nothing
 * sticks out, no amount is cut off. The DFX API is answered by the synthetic fixtures of helpers/wallet-buy-fixtures.ts.
 *
 * The fit check runs every state on every size below. Counter-check: with WALLET_BUY_FIT_OFF=1 the spec holds the
 * screen at its loosest density step (the densification switched off), and the fit check must then fail for the states
 * that only fit dense (the count is in the pull request that added this spec). With WALLET_BUY_TOP_OFF=1 the space above
the title bar is taken away, and the check that the title bar keeps its margin must fail. A run without either variable
is the gate.
 */

const SIZES: { width: number; height: number }[] = [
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
];

interface Fit {
  fits: boolean;
  problems: string[];
  density: string;
}

// Whether the screen fits the window: the page and every scroll container scroll by nothing, every shown element lies
// inside the window, and every amount shows whole.
async function measure(page: Page): Promise<Fit> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const page = document.scrollingElement as Element;
    const { innerHeight: height, innerWidth: width } = window;
    if (page.scrollHeight > height + 1) problems.push(`page scrollHeight ${page.scrollHeight} > ${height}`);
    if (page.scrollWidth > width + 1) problems.push(`page scrollWidth ${page.scrollWidth} > ${width}`);
    const name = (element: Element) =>
      `${element.tagName.toLowerCase()}.${String(element.getAttribute('class') ?? '').split(' ')[0]}${
        element.getAttribute('data-testid') ? `#${element.getAttribute('data-testid')}` : ''
      }`;
    // No element of the page scrolls (the app's own scroll containers included).
    document.querySelectorAll('*').forEach((element) => {
      const style = window.getComputedStyle(element);
      const scrolls = /(auto|scroll)/.test(style.overflowY) || /(auto|scroll)/.test(style.overflowX);
      if (
        scrolls &&
        (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1)
      ) {
        problems.push(`${name(element)} scrolls`);
      }
    });
    // Every shown element of the page lies inside the window.
    document.querySelectorAll('main *').forEach((element) => {
      if (element.closest('.wtk-menu')) return;
      const box = element.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) return;
      if (window.getComputedStyle(element).visibility === 'hidden') return;
      if (box.bottom > height + 1 || box.right > width + 1 || box.top < -1 || box.left < -1) {
        const edges = [box.left, box.top, box.right, box.bottom].map(Math.round).join(',');
        problems.push(`${name(element)} outside (${edges})`);
      }
    });
    document.querySelectorAll('[data-fit-text]').forEach((element) => {
      const text = element as HTMLElement;
      const value = text instanceof HTMLInputElement ? text.value : (text.textContent ?? '');
      if (value && text.scrollWidth > text.clientWidth + 1) problems.push(`${name(element)} cut off`);
    });
    // An IBAN shows on one line at 12px or more; broken, then only between its groups of four, with at least two
    // groups on the last line.
    document.querySelectorAll('.wtk-iban').forEach((element) => {
      const size = parseFloat(window.getComputedStyle(element).fontSize);
      if (size < 12) problems.push(`iban at ${size}px`);
      const groups = Array.from(element.querySelectorAll('.wtk-iban-group'));
      if (groups.some((group) => group.getClientRects().length !== 1)) problems.push('iban group broken');
      const tops = groups.map((group) => Math.round(group.getBoundingClientRect().top));
      const last = Math.max(...tops);
      if (new Set(tops).size > 1 && tops.filter((top) => top === last).length < 2) problems.push('iban lone group');
    });
    const root = document.querySelector('.wtk-fit') as HTMLElement | null;
    const density = root?.dataset.density ?? '-';
    // The title bar keeps its distance from the top (no notch in the test): clamp(8px, 2.6dvh, 28px), 4px on the
    // densest step, and its height clamp(44px, 6.5dvh, 60px).
    const bar = document.querySelector('main.passkey-fit-main > section > div:first-child');
    if (bar) {
      const box = bar.getBoundingClientRect();
      const margin = density === '3' ? 4 : Math.min(28, Math.max(8, 0.026 * height));
      if (box.top < margin - 1) problems.push(`title bar at ${Math.round(box.top)}px, below its margin ${margin}px`);
      if (box.height < Math.min(60, Math.max(44, 0.065 * height)) - 1) problems.push(`title bar ${box.height}px high`);
    }
    return { fits: problems.length === 0, problems: problems.slice(0, 5), density };
  });
}

// Waits until the screen fitted itself to the new size (FitScreen refits on every change of its size).
async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50)))),
  );
}

// Moves the pointer off the control it just clicked, to the top-left corner of the page. Otherwise the pointer rests on
// that control (the primary action after a click), and the screenshot shows its hover state (as wallet-cancel.spec.ts).
async function restPointer(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
}

// Every screenshot of this spec, taken with the pointer at rest.
async function shot(page: Page, name: string): Promise<void> {
  await restPointer(page);
  await expect(page).toHaveScreenshot(name);
}

// Counter-check only: keeps every screen at its loosest density step, so a test run shows what the densification
// carries. A MutationObserver puts the step back to 0 after every fit.
async function holdLoosest(page: Page): Promise<void> {
  // Second counter-check (WALLET_BUY_TOP_OFF=1): the space above the title bar taken away.
  if (process.env.WALLET_BUY_TOP_OFF === '1') {
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = 'main.passkey-fit-main { padding-top: 0 !important; }';
        document.head.appendChild(style);
      });
    });
  }
  if (process.env.WALLET_BUY_FIT_OFF !== '1') return;
  await page.addInitScript(() => {
    new MutationObserver((records) => {
      for (const record of records) {
        const element = record.target as HTMLElement;
        if (element.classList?.contains('wtk-fit') && element.dataset.density !== '0') element.dataset.density = '0';
      }
    }).observe(document, { attributes: true, attributeFilter: ['data-density'], subtree: true });
  });
}

// Runs the fit check of the current screen on every size and fails with every size that does not fit.
async function fitsEverywhere(page: Page, state: string): Promise<void> {
  const failures: string[] = [];
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await settle(page);
    // The screen refits in the frame after the change of size; a busy runner may need a few frames for it.
    let fit = await measure(page);
    for (let attempt = 0; !fit.fits && attempt < 20; attempt++) {
      await page.waitForTimeout(100);
      fit = await measure(page);
    }
    if (!fit.fits)
      failures.push(`${state} ${size.width}x${size.height} (density ${fit.density}): ${fit.problems.join('; ')}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  if (failures.length)
    console.log(`::notice title=wallet buy fit::${failures.length} of ${SIZES.length} sizes overflow in ${state}`);
  // Soft: a case goes on to its further states, so a run names every state and size that does not fit.
  expect.soft(failures, `${state} must fit every size`).toEqual([]);
}

async function openForm(page: Page, scenario: BuyScenario, kycLevel?: number): Promise<void> {
  await holdLoosest(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openWalletBuy(page, scenario, { kycLevel });
}

async function quoted(page: Page): Promise<void> {
  await expect(page.getByTestId('wallet-buy-received')).not.toHaveText('0', { timeout: 30_000 });
  await expect(page.getByTestId('wallet-buy-primary')).toBeEnabled();
}

async function openTransfer(page: Page): Promise<void> {
  await quoted(page);
  await page.getByTestId('wallet-buy-primary').click();
  await expect(page.getByTestId('wallet-buy-transfer')).toBeVisible();
  await expect(page.getByTestId('wallet-buy-remittance')).toBeVisible();
}

test.describe('wallet buy flow: every step fits the screen without scrolling', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  // Every state is measured on ten sizes, some cases two or three states: more than the default minute.
  test.describe.configure({ timeout: 240_000 });

  test('step 1 with an offer, the details closed and open', async ({ page }) => {
    await openForm(page, 'ok');
    await quoted(page);
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('1 BTC = 86 420.50 CHF');
    await shot(page, 'wallet-buy-form-390.png');
    await fitsEverywhere(page, 'form');

    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await expect(page.getByTestId('wallet-trade-fees')).toBeVisible();
    await shot(page, 'wallet-buy-form-fees-390.png');
    await fitsEverywhere(page, 'form with fees');
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    await shot(page, 'wallet-buy-form-fees-320.png');

    await page.getByRole('button', { name: 'EUR', exact: true }).click();
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('1 BTC = 92 150.00 EUR', { timeout: 30_000 });
    await fitsEverywhere(page, 'form in EUR with fees');
  });

  test('step 1 while the offer loads', async ({ page }) => {
    await openForm(page, 'loading');
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    await shot(page, 'wallet-buy-loading-390.png');
    await fitsEverywhere(page, 'loading');
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await fitsEverywhere(page, 'loading with details');
  });

  test('step 1 below the minimum', async ({ page }) => {
    await openForm(page, 'min');
    await expect(page.getByTestId('wallet-buy-limit')).toHaveText('Minimum amount: 10.00 CHF', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    await shot(page, 'wallet-buy-min-390.png');
    await fitsEverywhere(page, 'minimum');
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await fitsEverywhere(page, 'minimum with fees');
  });

  test('step 1 when the identity must be verified first', async ({ page }) => {
    // An account that has not completed its verification (KYC level 10).
    await openForm(page, 'kyc', 10);
    await expect(page.getByTestId('wallet-buy-kyc')).toContainText('Verify identity', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-buy-primary')).toHaveText('Verify identity');
    await expect(page.getByTestId('wallet-buy-received')).not.toHaveText('0');
    await shot(page, 'wallet-buy-kyc-390.png');
    await fitsEverywhere(page, 'kyc');
  });

  test('step 1 when DFX cannot be reached', async ({ page }) => {
    await openForm(page, 'dfx');
    await expect(page.getByTestId('wallet-buy-error')).toContainText('DFX could not be reached', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-buy-primary')).toHaveText('Try again');
    await shot(page, 'wallet-buy-dfx-390.png');
    await fitsEverywhere(page, 'dfx');
  });

  test('step 2 as details and as QR code, then the confirmation', async ({ page }) => {
    await openForm(page, 'ok');
    await openTransfer(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Transfer' })).toBeVisible();
    await expect(page.getByTestId('wallet-buy-summary')).toContainText('100.00 CHF');
    await shot(page, 'wallet-buy-transfer-390.png');
    await fitsEverywhere(page, 'transfer');
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    await shot(page, 'wallet-buy-transfer-320.png');
    await page.setViewportSize({ width: 390, height: 844 });

    await page.getByRole('button', { name: 'QR Code' }).click();
    await expect(page.getByTestId('wallet-buy-qr')).toBeVisible();
    await shot(page, 'wallet-buy-transfer-qr-390.png');
    await fitsEverywhere(page, 'transfer as QR code');

    const confirmed = page.waitForRequest(
      (request) => request.method() === 'PUT' && /\/v1\/buy\/paymentInfos\/4711\/confirm$/.test(request.url()),
    );
    await page.getByTestId('wallet-buy-transferred').click();
    await confirmed;
    await expect(page.getByText('Purchase confirmed')).toBeVisible();
    await shot(page, 'wallet-buy-done-390.png');
    await fitsEverywhere(page, 'done');
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    await shot(page, 'wallet-buy-done-320.png');
  });

  test('step 2 of a provisionally approved account and an unverified one', async ({ page }) => {
    await holdLoosest(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletBuy(page, 'provisional', { kycLevel: 20 });
    await openTransfer(page);
    await expect(page.getByTestId('wallet-buy-provisional')).toBeVisible();
    await expect(page.getByTestId('wallet-buy-sanction')).toBeVisible();
    await expect(page.getByTestId('wallet-buy-transferred')).toHaveCount(0);
    await shot(page, 'wallet-buy-transfer-provisional-390.png');
    await fitsEverywhere(page, 'transfer provisional and unverified');
  });
});
