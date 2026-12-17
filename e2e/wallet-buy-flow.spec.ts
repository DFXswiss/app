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
  { width: 568, height: 320 },
  { width: 640, height: 320 },
  { width: 740, height: 320 },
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
    // two densest steps, and its height clamp(44px, 6.5dvh, 60px).
    const bar = document.querySelector('main.passkey-fit-main > section > div:first-child');
    if (bar) {
      const box = bar.getBoundingClientRect();
      const margin = density === '3' || density === '4' ? 4 : Math.min(28, Math.max(8, 0.026 * height));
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
  // Soft: a case goes on to its further states, so a run names every state and size that does not fit, and the
  // message counts them (the counter-checks read that number).
  expect
    .soft(failures, `${state}: ${failures.length} of ${SIZES.length} sizes overflow; it must fit every size`)
    .toEqual([]);
}

// Below a window 320px high held across the content area may scroll instead of cutting anything off. Checks that the
// page itself does not scroll, that only the content area does, that nothing sticks out sideways or is cut off, and
// that the primary action can be scrolled to and pressed.
// Returns whether the content area scrolled.
async function reachableBelow320(page: Page, state: string, size = { width: 667, height: 250 }): Promise<boolean> {
  await page.setViewportSize(size);
  await settle(page);
  const scrolled = await page.evaluate(
    () => (document.querySelector('.wtk-fit') as HTMLElement | null)?.dataset.scroll === 'true',
  );
  const problems = await page.evaluate(() => {
    const found: string[] = [];
    const page = document.scrollingElement as Element;
    const { innerHeight: height, innerWidth: width } = window;
    if (page.scrollHeight > height + 1) found.push(`page scrollHeight ${page.scrollHeight} > ${height}`);
    if (page.scrollWidth > width + 1) found.push(`page scrollWidth ${page.scrollWidth} > ${width}`);
    const root = document.querySelector('.wtk-fit') as HTMLElement | null;
    const body = document.querySelector('.wtk-body') as HTMLElement | null;
    if (!root || !body) return ['no screen'];
    // The content area scrolls only on the compact step; on any other step it fits as it is.
    if (root.dataset.scroll && root.dataset.density !== '4') found.push(`scrolls on density ${root.dataset.density}`);
    if (!root.dataset.scroll && body.scrollHeight > body.clientHeight + 1) found.push('cut off without scrolling');
    // A scrolling screen scrolls in its content area itself, never through an ancestor that clips.
    if (root.dataset.scroll && !/(auto|scroll)/.test(window.getComputedStyle(body).overflowY)) {
      found.push('the content area does not scroll');
    }
    if (body.scrollWidth > body.clientWidth + 1) found.push('content area scrolls sideways');
    document.querySelectorAll('*').forEach((element) => {
      if (element === body) return;
      const style = window.getComputedStyle(element);
      const scrolls = /(auto|scroll)/.test(style.overflowY) || /(auto|scroll)/.test(style.overflowX);
      if (scrolls && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1))
        found.push(`${element.tagName.toLowerCase()}.${element.className} scrolls`);
    });
    // Nothing reaches beyond the content area sideways or above it; below it, the content area scrolls.
    const area = body.getBoundingClientRect();
    body.querySelectorAll('*').forEach((element) => {
      if (element.closest('.wtk-menu')) return;
      const box = element.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) return;
      if (box.right > Math.min(area.right, width) + 1 || box.left < area.left - 1 || box.top < area.top - 1)
        found.push(`${element.tagName.toLowerCase()}.${element.className} sticks out`);
      // Without scrolling, nothing may reach below the window either.
      if (!root.dataset.scroll && box.bottom > height + 1)
        found.push(`${element.tagName.toLowerCase()}.${element.className} below the window`);
    });
    document.querySelectorAll('[data-fit-text]').forEach((element) => {
      const text = element as HTMLElement;
      const value = text instanceof HTMLInputElement ? text.value : (text.textContent ?? '');
      if (value && text.scrollWidth > text.clientWidth + 1) found.push(`${text.className} cut off`);
    });
    return found;
  });
  expect.soft(problems, `${state} at ${size.width}x${size.height}: ${problems.length} problems`).toEqual([]);
  // The primary action: scrolled into view inside the content area, whole in the window, and it takes a press.
  const action = page.locator('.wtk-actions .wtk-primary').first();
  await action.scrollIntoViewIfNeeded();
  // Only the content area may have scrolled to show it: every other box (the screen, the page around it) stays put.
  const scrolledElsewhere = await page.evaluate(() => {
    const body = document.querySelector('.wtk-body');
    return Array.from(document.querySelectorAll('*'))
      .concat(document.scrollingElement ? [document.scrollingElement] : [])
      .filter((element) => element !== body && (element.scrollTop > 0 || element.scrollLeft > 0))
      .map((element) => `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]}`);
  });
  expect.soft(scrolledElsewhere, `${state}: scrolled outside the content area`).toEqual([]);
  const box = await action.boundingBox();
  expect.soft(box, `${state}: the primary action has a box`).not.toBeNull();
  if (box) {
    expect
      .soft(box.y >= -1 && box.y + box.height <= size.height + 1, `${state}: the primary action shows whole`)
      .toBe(true);
  }
  await action.click({ trial: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  return scrolled;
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

async function openTransfer(page: Page, remittance = true): Promise<void> {
  await quoted(page);
  await page.getByTestId('wallet-buy-primary').click();
  await expect(page.getByTestId('wallet-buy-transfer')).toBeVisible();
  await expect(page.getByTestId('wallet-buy-remittance')).toHaveCount(remittance ? 1 : 0);
  await expect(page.getByTestId('wallet-buy-details')).toBeVisible();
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
    // 5 CHF, below the minimum of 10 CHF.
    await openForm(page, 'min');
    await page.getByRole('textbox', { name: 'You spend' }).fill('5');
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
    // No way into the app's verification from the wallet (owner decision of 2026-12-17): the notice, the button off.
    await expect(page.getByTestId('wallet-buy-kyc').getByRole('button')).toHaveCount(0);
    await expect(page.getByTestId('wallet-buy-primary')).toHaveText('Continue to transfer');
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    // The standard estimate with its rate and fees.
    await expect(page.getByTestId('wallet-buy-received')).not.toHaveText('0');
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('1 BTC = 86 420.50 CHF');
    await shot(page, 'wallet-buy-kyc-390.png');
    await fitsEverywhere(page, 'kyc');
  });

  test('step 1 above the maximum', async ({ page }) => {
    // 60 000 CHF, above the maximum of 50 000 CHF.
    await openForm(page, 'max');
    await page.getByRole('textbox', { name: 'You spend' }).fill('60000');
    await expect(page.getByTestId('wallet-buy-limit')).toHaveText('Maximum amount: 50 000.00 CHF', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    await shot(page, 'wallet-buy-max-390.png');
    await fitsEverywhere(page, 'maximum');
  });

  test('step 1 with an amount the buy does not take', async ({ page }) => {
    await openForm(page, 'ok');
    await quoted(page);
    await page.getByRole('textbox', { name: 'You spend' }).fill('1,000.50');
    await expect(page.getByTestId('wallet-buy-limit')).toHaveText(
      'Enter the amount without sign and thousands separator, with at most two decimals.',
    );
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    await shot(page, 'wallet-buy-invalid-390.png');
    await fitsEverywhere(page, 'invalid amount');
  });

  test('step 1 when the DFX login expired', async ({ page }) => {
    // A refused DFX login (401) ends the session of the app: the wallet locks and asks for the passkey again, before
    // the buy could say anything (the buy's own notice stays for a refusal the app lets through).
    await openForm(page, 'expired');
    await expect(page.getByRole('heading', { name: 'Log in with your passkey' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('wallet-buy-form')).toHaveCount(0);
    await shot(page, 'wallet-buy-expired-390.png');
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
    // CHF: the Swiss QR bill's code is the API's SVG, shown as the image it is.
    await expect(page.getByTestId('wallet-buy-qr').getByRole('img', { name: 'Swiss QR Bill' })).toBeVisible();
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

  test('step 2 in EUR as a GiroCode', async ({ page }) => {
    await openForm(page, 'ok');
    await quoted(page);
    await page.getByRole('button', { name: 'EUR', exact: true }).click();
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('1 BTC = 92 150.00 EUR', { timeout: 30_000 });
    await openTransfer(page);
    await page.getByRole('button', { name: 'QR Code' }).click();
    // EUR: the GiroCode text, drawn by the app as a QR code (no image of the API).
    await expect(page.getByTestId('wallet-buy-qr').locator('svg')).toBeVisible();
    await expect(page.getByTestId('wallet-buy-qr').getByRole('img', { name: 'Swiss QR Bill' })).toHaveCount(0);
    await shot(page, 'wallet-buy-transfer-qr-eur-390.png');
    await fitsEverywhere(page, 'transfer in EUR as QR code');
  });

  test('step 2 with the personal IBAN and its alternatives', async ({ page }) => {
    await openForm(page, 'personal');
    // A personal IBAN needs no remittance info: the transfer shows without it.
    await openTransfer(page, false);
    await expect(page.getByTestId('wallet-buy-bank')).toHaveText(/Bank Frick/);
    await expect(page.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toBeVisible();
    await shot(page, 'wallet-buy-transfer-personal-390.png');
    await fitsEverywhere(page, 'transfer with personal IBAN');

    // The legacy Yapeal IBAN: a new quote for that provider, checked before it shows.
    await page.getByRole('button', { name: 'Show legacy Yapeal IBAN' }).click();
    await expect(page.getByTestId('wallet-buy-iban')).toContainText('CH00 0000 0000 0000 0000 1', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-buy-bank')).toHaveCount(0);
    await expect(page.getByTestId('wallet-buy-transferred')).toBeEnabled();
    await shot(page, 'wallet-buy-transfer-yapeal-390.png');
    await fitsEverywhere(page, 'transfer with legacy Yapeal IBAN');
  });

  test('step 2 when the confirmation fails', async ({ page }) => {
    await openForm(page, 'confirm-error');
    await openTransfer(page);
    await page.getByTestId('wallet-buy-transferred').click();
    await expect(page.getByTestId('wallet-buy-confirm-error')).toHaveText('Internal server error');
    await expect(page.getByTestId('wallet-buy-transferred')).toBeEnabled();
    await shot(page, 'wallet-buy-confirm-error-390.png');
    await fitsEverywhere(page, 'confirmation failed');
  });

  test('a purchase confirmed before', async ({ page }) => {
    await openForm(page, 'earlier');
    await openTransfer(page);
    await page.getByTestId('wallet-buy-transferred').click();
    await expect(page.getByText('Purchase confirmed before')).toBeVisible();
    await expect(page.getByText('Waiting for the payment')).toHaveCount(0);
    await shot(page, 'wallet-buy-done-earlier-390.png');
    await fitsEverywhere(page, 'confirmed before');
  });

  test('an offer that is no longer valid', async ({ page }) => {
    await openForm(page, 'dead');
    await openTransfer(page);
    await page.getByTestId('wallet-buy-transferred').click();
    await expect(page.getByTestId('wallet-buy-dead')).toContainText('do not transfer it again');
    await expect(page.getByTestId('wallet-buy-transferred')).toHaveCount(0);
    await shot(page, 'wallet-buy-dead-390.png');
    await fitsEverywhere(page, 'offer no longer valid');
    await page.getByTestId('wallet-buy-new-offer').click();
    await expect(page.getByTestId('wallet-buy-form')).toBeVisible();
  });
});

test.describe('wallet buy flow: waiting and refused states', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test.describe.configure({ timeout: 240_000 });

  test('the currencies and assets could not be loaded', async ({ page }) => {
    await holdLoosest(page);
    await page.setViewportSize({ width: 390, height: 844 });
    // The asset list does not come: after the page's timeout it says so and offers to try again.
    await openWalletBuy(page, 'catalog', { form: false });
    await expect(page.getByTestId('wallet-buy-catalog-failed')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('wallet-buy-primary')).toHaveText('Try again');
    await shot(page, 'wallet-buy-catalog-failed-390.png');
    await fitsEverywhere(page, 'catalog failed');
  });

  test('step 2 while the switched provider answers', async ({ page }) => {
    // A personal IBAN needs no remittance info.
    await openForm(page, 'switch-wait');
    await openTransfer(page, false);
    await page.getByRole('button', { name: 'Show legacy Yapeal IBAN' }).click();
    await expect(page.getByTestId('wallet-buy-updating')).toBeVisible();
    await expect(page.getByTestId('wallet-buy-transferred')).toBeDisabled();
    await shot(page, 'wallet-buy-updating-390.png');
    await fitsEverywhere(page, 'updating the bank details');
  });

  test('step 2 when the confirmation gets no answer', async ({ page }) => {
    await openForm(page, 'confirm-hang');
    await openTransfer(page);
    await page.getByTestId('wallet-buy-transferred').click();
    // After the deadline of the confirmation the result is unknown; the same quote may be checked again.
    await expect(page.getByTestId('wallet-buy-unknown')).toBeVisible({ timeout: 40_000 });
    await expect(page.getByTestId('wallet-buy-transferred')).toHaveText('Check again');
    await shot(page, 'wallet-buy-unknown-390.png');
    await fitsEverywhere(page, 'result unknown');
  });

  test('step 1 with a quote whose bank details are incomplete', async ({ page }) => {
    await openForm(page, 'incomplete');
    await expect(page.getByTestId('wallet-buy-incomplete')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('wallet-buy-primary')).toHaveText('New offer');
    await shot(page, 'wallet-buy-incomplete-390.png');
    await fitsEverywhere(page, 'incomplete bank details');
  });
});

test.describe('wallet buy flow: below a window 320px high held across', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test.describe.configure({ timeout: 120_000 });

  // 667x250 and 568x300: not even the compact step fits; the content area scrolls, nothing is cut off, and the
  // primary action is reachable and takes a press.
  test('the content area scrolls instead of cutting anything off', async ({ page }) => {
    await openForm(page, 'ok');
    await quoted(page);
    const scrolled: string[] = [];
    if (await reachableBelow320(page, 'form')) scrolled.push('form');
    for (const size of [
      { width: 360, height: 300 },
      { width: 400, height: 300 },
    ]) {
      if (await reachableBelow320(page, `form ${size.width}x${size.height}`, size)) scrolled.push(`form ${size.width}`);
    }
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    if (await reachableBelow320(page, 'form with fees')) scrolled.push('form with fees');
    if (await reachableBelow320(page, 'form with fees', { width: 568, height: 300 })) scrolled.push('fees 568x300');
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await openTransfer(page);
    if (await reachableBelow320(page, 'transfer')) scrolled.push('transfer');
    // A phone held across narrower than 4:3 (one column, not two) scrolls the same way when it must.
    for (const size of [
      { width: 360, height: 300 },
      { width: 400, height: 300 },
    ]) {
      if (await reachableBelow320(page, `transfer ${size.width}x${size.height}`, size))
        scrolled.push(`transfer ${size.width}`);
    }
    await page.getByRole('button', { name: 'QR Code' }).click();
    if (await reachableBelow320(page, 'transfer as QR code')) scrolled.push('transfer as QR code');
    // At least one of these states really needs the scrolling content area, so the case proves it, not only fits.
    expect(scrolled.length, `states that scrolled: ${scrolled.join(', ')}`).toBeGreaterThan(0);
  });
});
