import { expect, test, type Page } from './visual/fixtures';
import { layoutOf } from './helpers/trade-fit';
import { CHF_WITHOUT_PERSONAL_IBAN, openWalletBuy, type BuyScenario } from './helpers/wallet-buy-fixtures';

/**
 * The passkey wallet's own bank purchase on /wallet/buy (switch walletBuyFlow): the amount, the bank transfer and the
 * confirmation. Every screen fits the display in every state, also with the fee details open: nothing scrolls, nothing
 * sticks out, no amount is cut off. The one exception (owner decision of 2026-12-21): where even the compact step does
 * not fit, at any size and orientation, the content area scrolls; the limit is measured, not a fixed height. The
 * document never scrolls, and the title bar and the primary action stay in sight. The ten sizes of SIZES never scroll,
 * with one exception (owner decision of 2026-12-23): step 2 with the unknown result of an earlier attempt next to the
 * message of a paused buy may scroll its content area on the sizes of PAUSED_UNKNOWN_MAY_SCROLL_SIZES, under the same
 * rules as the emergency scroll. The DFX API is answered by the synthetic fixtures of helpers/wallet-buy-fixtures.ts.
 *
 * The fit check runs every state on every size of SIZES, and the scroll check on every size of MAY_SCROLL_SIZES.
 * Counter-check: with WALLET_BUY_FIT_OFF=1 the spec holds the
 * screen at its loosest density step (the densification switched off), and the fit check must then fail for the states
 * that only fit dense (the count is in the pull request that added this spec). With WALLET_BUY_TOP_OFF=1 the space above
the title bar is taken away, and the check that the title bar keeps its margin must fail. A run without either variable
is the gate.
 *
 * The last group shows the page with the switch off (`window.__dfxWalletBuyFlowOff`): the app's buy form in the wallet's
 * page, with the same fixtures.
 */

// Every test opens its own page with its own routes, so the tests of this file spread over the workers and the
// CI shards instead of running one after another in one worker (a render shard timed out on them).
test.describe.configure({ mode: 'parallel' });

// The deadline of a quote request (QUOTE_TIMEOUT_MS of src/components/home/wallet-buy/wallet-buy-quote.hook.ts).
const QUOTE_TIMEOUT_MS = 30_000;
// How far past the deadline the clock jumps.
const DEADLINE_MARGIN_MS = 1_000;
// How far ahead of the page's time read by the test the clock is paused (pauseAt refuses a time in the past). The two
// round trips to the browser between that read and the pause take far less on any machine, and the page's limits of
// 10 s (the personal IBAN rows, the session's user) start at the earliest with their requests: the open state shows
// within the 5 s of the check before the pause, so this jump stays well below the rest of either limit.
const PAUSE_LEAD_MS = 500;

// What the transfer says beside its QR code.
const SCAN_INSTRUCTION = 'Scan the code with your banking app. Check the remittance info, it is important!';

// The sizes that never scroll (one state excepted on three of them: PAUSED_UNKNOWN_MAY_SCROLL_SIZES, 2026-12-23).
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

// Windows so low that the compact step may not fit: everything fits, or the content area scrolls (the emergency
// scroll), never the document, and the title bar and the primary action stay in sight and every element is reachable.
const MAY_SCROLL_SIZES: { width: number; height: number }[] = [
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
];

// Owner decision of 2026-12-23: the one state that may scroll on sizes of SIZES. Step 2 with the unknown result of an
// earlier attempt next to the message of a paused buy (two notices) does not fit these three sizes even on the compact
// step; there its content area may scroll under the rules of the emergency scroll (only the content area, only on the
// compact step, never the document, the title bar and the primary action in sight, every element reachable). Every
// size here is one of SIZES; on the other sizes of SIZES this state, like every other state, never scrolls.
const PAUSED_UNKNOWN_MAY_SCROLL_SIZES: { width: number; height: number }[] = [
  { width: 320, height: 568 },
  { width: 667, height: 375 },
  { width: 844, height: 390 },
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
    // The title bar keeps its distance from the top (no notch in the test): 2.6dvh between 8px and 12px, 4px on the
    // two densest steps, and the 44px of its back button (the glass design, wallet-glass.css).
    const bar = document.querySelector('main.passkey-fit-main > section > div:first-child');
    if (bar) {
      const box = bar.getBoundingClientRect();
      const margin = density === '3' || density === '4' ? 4 : Math.min(12, Math.max(8, 0.026 * height));
      if (box.top < margin - 1) problems.push(`title bar at ${Math.round(box.top)}px, below its margin ${margin}px`);
      if (box.height < 43) problems.push(`title bar ${box.height}px high`);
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

// The screen comes to rest: within two seconds, the control named `button` keeps the same box over ten frames in a
// row, and in those frames the screen neither changes its density step nor its scrolling. A layout that keeps refitting
// (an observer that answers the fit's own changes) never reaches it, and a click on the control would wait for ever.
async function expectRest(page: Page, state: string, button: string): Promise<void> {
  const rest = await page.evaluate(async (label) => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const root = document.querySelector('.wtk-fit') as HTMLElement | null;
    const control = Array.from(document.querySelectorAll('button')).find(
      (element) => element.getAttribute('aria-label') === label || element.textContent?.trim() === label,
    );
    if (!root || !control) return { rested: false, changes: -1, frames: 0 };
    let changes = 0;
    const watcher = new MutationObserver((records) => (changes += records.length));
    watcher.observe(root, { attributes: true, attributeFilter: ['data-density', 'data-scroll'] });
    const key = () => {
      const box = control.getBoundingClientRect();
      return `${box.x},${box.y},${box.width},${box.height}`;
    };
    let last = key();
    let calm = 0;
    let frames = 0;
    let changesAtCalm = changes;
    const end = performance.now() + 2000;
    while (calm < 10 && performance.now() < end) {
      await frame();
      frames += 1;
      const now = key();
      if (now === last && changes === changesAtCalm) calm += 1;
      else {
        calm = 0;
        last = now;
        changesAtCalm = changes;
      }
    }
    watcher.disconnect();
    return { rested: calm >= 10, changes, frames };
  }, button);
  const message = `${state}: the screen comes to rest (${rest.changes} density or scroll changes in ${rest.frames} frames)`;
  expect(rest.rested, message).toBe(true);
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

// The page's time stands still (Playwright's clock paused with pauseAt): the page moves on only by the clock's own
// small steps, so no deadline of the page passes while the sizes are measured. Each step lets the frames of a refit run.
const FROZEN_STEP_MS = 20;

async function settleFrozen(page: Page): Promise<void> {
  for (let step = 0; step < 4; step++) await page.clock.runFor(FROZEN_STEP_MS);
}

// Runs the fit check of the current screen on every size of SIZES and the scroll check on every size of
// MAY_SCROLL_SIZES, and fails with every size that does not hold. `mayScroll` names sizes of SIZES on which this one
// state may scroll (PAUSED_UNKNOWN_MAY_SCROLL_SIZES only): there the scroll check runs instead of the fit check.
// `frozen`: the page's clock is paused (settleFrozen), and `frozen.each` checks the state itself on every size.
async function fitsEverywhere(
  page: Page,
  state: string,
  mayScroll: { width: number; height: number }[] = [],
  frozen?: { each: (size: { width: number; height: number }) => Promise<void> },
): Promise<void> {
  const rest = (): Promise<void> => (frozen ? settleFrozen(page) : settle(page));
  const pause = async (): Promise<void> => {
    await page.waitForTimeout(100);
    if (frozen) await page.clock.runFor(FROZEN_STEP_MS);
  };
  const failures: string[] = [];
  const inSizes = (size: { width: number; height: number }) =>
    SIZES.some((own) => own.width === size.width && own.height === size.height);
  const unknown = mayScroll.filter((size) => !inSizes(size));
  if (unknown.length > 0) throw new Error(`${state}: sizes that may scroll must be sizes of SIZES`);
  const scrollAllowed = (size: { width: number; height: number }) =>
    mayScroll.some((allowed) => allowed.width === size.width && allowed.height === size.height);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await rest();
    await frozen?.each(size);
    if (scrollAllowed(size)) {
      let problems = await scrollProblems(page);
      for (let attempt = 0; problems.length > 0 && attempt < 20; attempt++) {
        await pause();
        problems = await scrollProblems(page);
      }
      if (problems.length > 0) failures.push(`${state} ${size.width}x${size.height} (scroll): ${problems.join('; ')}`);
      continue;
    }
    // The screen refits in the frame after the change of size; a busy runner may need a few frames for it.
    let fit = await measure(page);
    for (let attempt = 0; !fit.fits && attempt < 20; attempt++) {
      await pause();
      fit = await measure(page);
    }
    if (!fit.fits)
      failures.push(`${state} ${size.width}x${size.height} (density ${fit.density}): ${fit.problems.join('; ')}`);
  }
  for (const size of MAY_SCROLL_SIZES) {
    await page.setViewportSize(size);
    await rest();
    await frozen?.each(size);
    let problems = await scrollProblems(page);
    for (let attempt = 0; problems.length > 0 && attempt < 20; attempt++) {
      await pause();
      problems = await scrollProblems(page);
    }
    if (problems.length > 0) failures.push(`${state} ${size.width}x${size.height} (scroll): ${problems.join('; ')}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await rest();
  // Soft: a case goes on to its further states, so a run names every state and size that does not fit, and the
  // message counts them (the counter-checks read that number).
  const count = SIZES.length + MAY_SCROLL_SIZES.length;
  expect.soft(failures, `${state}: ${failures.length} of ${count} sizes fail; it must hold on every size`).toEqual([]);
}

// Where even the compact step does not fit (any size, measured), the content area may scroll instead of cutting
// anything off. Checks that the document itself does not scroll, that only the content area does (and only on the
// compact step), that the title bar and the primary action stay whole in sight and uncovered, at the top of the content
// area and scrolled to its end, that scrolled to its end every element is reached, and that nothing sticks out sideways
// or is cut off. Leaves the content area at its top.
async function scrollProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const page = document.scrollingElement as Element;
    const { innerHeight: height, innerWidth: width } = window;
    const name = (element: Element) =>
      `${element.tagName.toLowerCase()}.${String(element.getAttribute('class') ?? '').split(' ')[0]}`;
    const root = document.querySelector('.wtk-fit') as HTMLElement | null;
    const body = document.querySelector('.wtk-body') as HTMLElement | null;
    if (!root || !body) return ['no screen'];
    body.scrollTop = 0;
    // The document never scrolls.
    const documentScrolls = () => {
      if (page.scrollHeight > height + 1) found.push(`page scrollHeight ${page.scrollHeight} > ${height}`);
      if (page.scrollWidth > width + 1) found.push(`page scrollWidth ${page.scrollWidth} > ${width}`);
      if (page.scrollTop > 0) found.push(`page scrolled by ${page.scrollTop}`);
    };
    documentScrolls();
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
        found.push(`${name(element)} scrolls`);
    });
    // Nothing reaches beyond the content area sideways or above it; below it, the content area scrolls.
    const area = body.getBoundingClientRect();
    body.querySelectorAll('*').forEach((element) => {
      if (element.closest('.wtk-menu')) return;
      const box = element.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) return;
      if (box.right > Math.min(area.right, width) + 1 || box.left < area.left - 1 || box.top < area.top - 1)
        found.push(`${name(element)} sticks out`);
      // Without scrolling, nothing may reach below the window either.
      if (!root.dataset.scroll && box.bottom > height + 1) found.push(`${name(element)} below the window`);
    });
    document.querySelectorAll('[data-fit-text]').forEach((element) => {
      const text = element as HTMLElement;
      const value = text instanceof HTMLInputElement ? text.value : (text.textContent ?? '');
      if (value && text.scrollWidth > text.clientWidth + 1) found.push(`${name(text)} cut off`);
    });
    // The title bar and the primary action (where the screen has one) whole in the window and not covered.
    const inSight = (where: string) => {
      const bar = document.querySelector('main.passkey-fit-main > section > div:first-child');
      const barBox = bar?.getBoundingClientRect();
      if (!barBox || barBox.height === 0) found.push(`${where}: no title bar`);
      else if (barBox.top < -1 || barBox.bottom > height + 1) found.push(`${where}: title bar out of sight`);
      const action = document.querySelector('.wtk-actions .wtk-primary');
      if (!action) return;
      const box = action.getBoundingClientRect();
      const shown = body.getBoundingClientRect();
      if (box.top < Math.max(0, shown.top) - 1 || box.bottom > Math.min(height, shown.bottom) + 1) {
        found.push(`${where}: primary action out of sight (${Math.round(box.top)}-${Math.round(box.bottom)})`);
        return;
      }
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!hit || (hit !== action && !action.contains(hit))) found.push(`${where}: primary action covered`);
    };
    inSight('at the top');
    if (root.dataset.scroll) {
      body.scrollTop = body.scrollHeight;
      inSight('scrolled to the end');
      documentScrolls();
      // Scrolled to its end, the content area has brought every element into reach: none ends below it.
      const end = body.getBoundingClientRect();
      body.querySelectorAll('*').forEach((element) => {
        if (element.closest('.wtk-menu')) return;
        const box = element.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) return;
        if (box.bottom > Math.min(end.bottom, height) + 1) found.push(`${name(element)} out of reach`);
      });
      body.scrollTop = 0;
    }
    return found.slice(0, 5);
  });
}

// One state on one size of the emergency scroll: the checks of scrollProblems, and the primary action, scrolled into
// view inside the content area if needed, takes a press. Returns whether the content area scrolled.
async function reachableWhenScrolling(page: Page, state: string, size = { width: 667, height: 250 }): Promise<boolean> {
  await page.setViewportSize(size);
  await settle(page);
  const scrolled = await page.evaluate(
    () => (document.querySelector('.wtk-fit') as HTMLElement | null)?.dataset.scroll === 'true',
  );
  const problems = await scrollProblems(page);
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
  await expect(page.getByTestId('wallet-buy-received')).toHaveText(RECEIVED, { timeout: 30_000 });
  await expect(page.getByTestId('wallet-buy-primary')).toBeEnabled();
}

// An amount of the offer: neither the "0" of no amount nor the empty placeholder of one that loads.
const RECEIVED = /[1-9]/;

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

  // The choice of the provider is still open (the account's personal IBAN rows have not answered, and Bank Frick may
  // yet apply): the offer shows its price and rate, Continue to transfer stays off (wallet-buy-flow.tsx, `payable`).
  // The rows' own limit of 10 s (and that of the session's user) would settle the choice: Playwright's clock stops the
  // page's time once the open state shows, so neither limit passes while the shot is taken and the sizes are measured,
  // and every size checks that the choice is still open.
  test('step 1 with an offer while the choice of the provider is open', async ({ page }) => {
    await page.clock.install();
    await openForm(page, 'provider-pending');
    await expect(page.getByTestId('wallet-buy-received')).toHaveText(RECEIVED, { timeout: 5_000 });
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + PAUSE_LEAD_MS);
    const open = async (): Promise<void> => {
      await expect(page.getByTestId('wallet-buy-received')).toHaveText(RECEIVED);
      await expect(page.getByTestId('wallet-trade-rate')).toHaveText('1 BTC = 86 420.50 CHF');
      await expect(page.getByTestId('wallet-buy-primary')).toHaveText('Continue to transfer');
      await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    };
    await open();
    await shot(page, 'wallet-buy-provider-pending-390.png');
    await fitsEverywhere(page, 'form while the choice of the provider is open', [], { each: open });
    // Still open after every size: the page's time stood still.
    await open();
  });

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
    await page.setViewportSize({ width: 390, height: 844 });
    await settle(page);
    await shot(page, 'wallet-buy-form-eur-fees-390.png');
    await fitsEverywhere(page, 'form in EUR with fees');
  });

  test('step 1 while the offer loads', async ({ page }) => {
    await openForm(page, 'loading');
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    await shot(page, 'wallet-buy-loading-390.png');
    await fitsEverywhere(page, 'loading');
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await shot(page, 'wallet-buy-loading-details-390.png');
    await fitsEverywhere(page, 'loading with details');
    // The checks ran on the waiting state, before the quote deadline ended it (the next case drives the deadline).
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
  });

  // Each quote request has a deadline (QUOTE_TIMEOUT_MS of wallet-buy-quote.hook.ts): without an answer the page says
  // DFX could not be reached and offers to try again. Playwright's clock moves the page past it at once. The deadline
  // is set when the request starts, after the typing settled (QUOTE_DEBOUNCE_MS), while "Loading offer" shows already:
  // the clock jumps only once the request is sent (the hook sets the deadline just before it sends), never before.
  test('step 1 says DFX could not be reached when the offer gets no answer in time', async ({ page }) => {
    await page.clock.install();
    const sent = page.waitForRequest(
      (request) => request.method() === 'PUT' && new URL(request.url()).pathname === '/v1/buy/paymentInfos',
      { timeout: 60_000 },
    );
    await openForm(page, 'loading');
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
    await sent;
    await page.clock.fastForward(QUOTE_TIMEOUT_MS + DEADLINE_MARGIN_MS);
    await expect(page.getByTestId('wallet-buy-error')).toContainText('DFX could not be reached');
    await expect(page.getByTestId('wallet-buy-primary')).toHaveText('Try again');
    await expect(page.getByTestId('wallet-buy-primary')).toBeEnabled();
  });

  test('step 1 below the minimum', async ({ page }) => {
    // 5 CHF, below the minimum of 10 CHF.
    await openForm(page, 'min');
    await page.getByRole('textbox', { name: 'You spend' }).fill('5');
    await expect(page.locator('#wallet-buy-amount-note')).toHaveText('At least 10.00 CHF', { timeout: 30_000 });
    await page.getByTestId('wallet-buy-primary').click();
    await expect(page.getByRole('textbox', { name: 'You spend' })).toBeFocused();
    await shot(page, 'wallet-buy-min-390.png');
    await fitsEverywhere(page, 'minimum');
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await shot(page, 'wallet-buy-min-fees-390.png');
    await fitsEverywhere(page, 'minimum with fees');
  });

  // TradingNotAllowed of a complete account: the app's own verification sentence without a button, never the limit text.
  test('step 1 when trading is not allowed for the account', async ({ page }) => {
    await openForm(page, 'trading');
    const notice = page.getByTestId('wallet-buy-kyc');
    await expect(notice).toContainText('This transaction is only possible with a verified account.', {
      timeout: 30_000,
    });
    await expect(notice.getByRole('button')).toHaveCount(0);
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    await shot(page, 'wallet-buy-trading-390.png');
    await fitsEverywhere(page, 'trading not allowed');
  });

  // The DFX sign-in of /wallet/buy, waiting and failed, in the fitted screen of the buy.
  test('the DFX sign-in of the page while it waits', async ({ page }) => {
    await holdLoosest(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletBuy(page, 'signin-wait', { form: false });
    // The form with placeholders, what it waits for as its status, the main button busy.
    const pending = page.getByTestId('passkey-trade-pending-fit');
    await expect(pending).toBeVisible({ timeout: 30_000 });
    await expect(pending.getByRole('status')).toHaveText('Connecting to your DFX account…');
    await expect(pending.getByRole('button', { name: 'Continue to transfer' })).toBeDisabled();
    await shot(page, 'wallet-buy-signin-pending-390.png');
    await fitsEverywhere(page, 'DFX sign-in waiting');
  });

  // The form stands in its final place from the first moment: nothing moves when the DFX session, the catalogue and
  // the offer arrive, on any size.
  test('step 1 keeps its place from the DFX sign-in to the offer', async ({ page }) => {
    let signIn: () => void = () => undefined;
    let quote: () => void = () => undefined;
    const hold = {
      signIn: new Promise<void>((resolve) => (signIn = resolve)),
      quote: new Promise<void>((resolve) => (quote = resolve)),
    };
    await holdLoosest(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletBuy(page, 'ok', { form: false, hold });
    await expect(page.getByTestId('passkey-trade-pending-fit')).toBeVisible({ timeout: 30_000 });
    const waiting = await layoutOf(page, SIZES);
    expect(waiting['390x844'].length).toBeGreaterThan(8);
    signIn();
    await expect(page.getByTestId('wallet-buy-form')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
    expect(await layoutOf(page, SIZES)).toEqual(waiting);
    quote();
    await quoted(page);
    expect(await layoutOf(page, SIZES)).toEqual(waiting);
  });

  test('the DFX sign-in of the page when it fails', async ({ page }) => {
    await holdLoosest(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletBuy(page, 'signin-failed', { form: false });
    const failed = page.getByTestId('passkey-trade-dfx');
    await expect(failed).toContainText('DFX could not be reached', { timeout: 30_000 });
    await expect(failed.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(page, 'wallet-buy-signin-failed-390.png');
    await fitsEverywhere(page, 'DFX sign-in failed');
  });

  // The wallet's config read failed (passkey-desk.tsx, configFailedView): on the fitted bank purchase it stands in the
  // buy's FitScreen like the sign-in states, the sentence on top and Try again as the main button at the bottom. The
  // frame is the message: no toast of the desk with the error stands over it.
  test('the page when the config read of the wallet failed', async ({ page }) => {
    await holdLoosest(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletBuy(page, 'config-failed', { form: false });
    const failed = page.getByTestId('passkey-config-failed');
    await expect(failed).toContainText('This wallet could not be loaded. Please try again.', { timeout: 30_000 });
    // The FitScreen of the buy itself, with Try again as its main button among its actions.
    await expect(failed).toHaveClass(/wtk-fit/);
    await expect(failed.locator('.wtk-actions .wtk-primary')).toHaveText('Try again');
    await expect(failed.locator('.wtk-actions .wtk-primary')).toBeEnabled();
    await expect(
      page.getByRole('status').filter({ hasText: 'Something went wrong. Your bitcoin is safe. Please try again.' }),
    ).toHaveCount(0);
    await shot(page, 'wallet-buy-config-failed-390.png');
    await fitsEverywhere(page, 'config read failed');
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
    await expect(page.getByTestId('wallet-buy-received')).toHaveText(RECEIVED);
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('1 BTC = 86 420.50 CHF');
    await shot(page, 'wallet-buy-kyc-390.png');
    await fitsEverywhere(page, 'kyc');
  });

  test('step 1 above the maximum', async ({ page }) => {
    // 60 000 CHF, above the maximum of 50 000 CHF.
    await openForm(page, 'max');
    await page.getByRole('textbox', { name: 'You spend' }).fill('60000');
    await expect(page.locator('#wallet-buy-amount-note')).toHaveText('At most 50 000.00 CHF', { timeout: 30_000 });
    await page.getByTestId('wallet-buy-primary').click();
    await expect(page.getByRole('textbox', { name: 'You spend' })).toBeFocused();
    await shot(page, 'wallet-buy-max-390.png');
    await fitsEverywhere(page, 'maximum');
  });

  test('step 1 with an amount the buy does not take', async ({ page }) => {
    await openForm(page, 'ok');
    await quoted(page);
    await page.getByRole('textbox', { name: 'You spend' }).fill('1,000.50');
    await expect(page.locator('#wallet-buy-amount-note')).toHaveText('Digits only, for example 1000.50');
    await page.getByTestId('wallet-buy-primary').click();
    await expect(page.getByRole('textbox', { name: 'You spend' })).toBeFocused();
    await shot(page, 'wallet-buy-invalid-390.png');
    await fitsEverywhere(page, 'invalid amount');
  });

  test('step 1 when the DFX login expired', async ({ page }) => {
    // A refused DFX login (401) ends the session of the app: the wallet locks and asks for the passkey again, before
    // the buy could say anything (the buy's own notice stays for a refusal the app lets through).
    // The session may end before the form ever shows, since the desk shows its loading view until the config answers
    // (develop #2322): the case opens the page without waiting for the form.
    await holdLoosest(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletBuy(page, 'expired', { form: false });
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
    await expect(page.getByTestId('wallet-buy-instruction')).toContainText(SCAN_INSTRUCTION);
    await shot(page, 'wallet-buy-transfer-qr-390.png');
    await fitsEverywhere(page, 'transfer as QR code');

    const confirmed = page.waitForRequest(
      (request) => request.method() === 'PUT' && /\/v1\/buy\/paymentInfos\/4711\/confirm$/.test(request.url()),
    );
    await page.getByTestId('wallet-buy-transferred').click();
    await confirmed;
    await expect(page.getByRole('heading', { level: 2, name: 'Transfer on its way', exact: true })).toBeVisible();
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
    await expect(page.getByTestId('wallet-buy-instruction')).toContainText(SCAN_INSTRUCTION);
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
    // Back from the other sizes, the screen comes to rest.
    await expectRest(page, 'transfer with personal IBAN after the sizes', 'Show legacy Yapeal IBAN');

    // The legacy Yapeal IBAN: a new quote for that provider, checked before it shows.
    await page.getByRole('button', { name: 'Show legacy Yapeal IBAN' }).click();
    await expect(page.getByTestId('wallet-buy-iban')).toContainText('CH00 0000 0000 0000 0000 1', { timeout: 30_000 });
    await expect(page.getByTestId('wallet-buy-bank')).toHaveCount(0);
    await expect(page.getByTestId('wallet-buy-transferred')).toBeEnabled();
    await shot(page, 'wallet-buy-transfer-yapeal-390.png');
    await fitsEverywhere(page, 'transfer with legacy Yapeal IBAN');
  });

  // The collection account the API names next to a personal Bank Frick IBAN (collectionAccount, offered as on the app's
  // buy page): its IBAN, BIC and bank with the same remittance info; a second click leads back.
  test('step 2 with the collection account the API offers', async ({ page }) => {
    await openForm(page, 'collection');
    await openTransfer(page);
    await expect(page.getByTestId('wallet-buy-iban')).toContainText('LI00 0000');
    await page.getByRole('button', { name: 'Show collection IBAN' }).click();
    await expect(page.getByTestId('wallet-buy-iban')).toContainText('CH00 0000 0000 0000 0000 2');
    await expect(page.getByTestId('wallet-buy-bic')).toContainText('XXXXCHZZ');
    await expect(page.getByTestId('wallet-buy-bank')).toContainText('Collection Bank');
    await expect(page.getByTestId('wallet-buy-remittance')).toContainText('8A6F-2C1D-94B7');
    await expect(page.getByRole('button', { name: 'Show legacy Yapeal IBAN' })).toBeVisible();
    await shot(page, 'wallet-buy-transfer-collection-390.png');
    await fitsEverywhere(page, 'transfer with the collection account');
    // Its QR code is the API's payment request of the collection account.
    await page.getByRole('button', { name: 'QR Code' }).click();
    await expect(page.getByTestId('wallet-buy-qr').getByRole('img', { name: 'Swiss QR Bill' })).toBeVisible();
    await page.getByRole('button', { name: 'Details' }).click();
    await page.getByRole('button', { name: 'Show legacy Yapeal IBAN' }).click();
    await expect(page.getByTestId('wallet-buy-iban')).toContainText('CH00 0000 0000 0000 0000 1', { timeout: 30_000 });
  });

  // The API refuses the quote for Bank Frick (400, here with the code KycRequired; any 4xx does): the wallet asks once
  // again without a personal IBAN (owner decision of 2026-12-23), and step 2 shows the collection account the API
  // answers for it (no personal IBAN, with its remittance info) with the general hint that the payment details show
  // the IBAN DFX offers instead.
  test('step 2 after a refused personal IBAN, asked again without one', async ({ page }) => {
    const frickRequests: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === '/v1/buy/paymentInfos') {
        const body = (request.postDataJSON() ?? {}) as { personalIbanProvider?: string };
        frickRequests.push(body.personalIbanProvider ?? 'none');
      }
    });
    await openForm(page, 'personal-refused');
    await openTransfer(page);
    expect(frickRequests).toContain('Frick');
    expect(frickRequests).toContain('none');
    await expect(page.getByTestId('wallet-buy-iban')).toContainText('CH00 0000 0000 0000 0000 0');
    await expect(page.getByTestId('wallet-buy-personal-iban-fallback')).toHaveText(
      'Your personal IBAN cannot be used for this purchase right now - the payment details show the IBAN DFX offers instead.',
    );
    await expect(page.getByTestId('wallet-buy-transferred')).toBeEnabled();
    await shot(page, 'wallet-buy-personal-iban-fallback-390.png');
    await fitsEverywhere(page, 'transfer after a refused personal IBAN');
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

  // Buying is paused (503 TRANSACTIONS_PAUSED): the confirmation fails with the API's message, never an unknown result.
  test('step 2 when the confirmation meets a paused buy', async ({ page }) => {
    await openForm(page, 'confirm-paused');
    await openTransfer(page);
    await page.getByTestId('wallet-buy-transferred').click();
    await expect(page.getByTestId('wallet-buy-confirm-error')).toHaveText(
      'Transactions are temporarily paused. Your account, KYC and support remain available.',
    );
    await expect(page.getByTestId('wallet-buy-unknown')).toHaveCount(0);
    await expect(page.getByTestId('wallet-buy-transferred')).toHaveText('I have transferred');
    await shot(page, 'wallet-buy-confirm-paused-390.png');
    await fitsEverywhere(page, 'confirmation paused');
  });

  // The first confirmation got no answer (the result unknown), Check again meets the pause: the unknown result stays,
  // the pause's message shows with it.
  test('step 2 when Check again meets a paused buy while the result stays unknown', async ({ page }) => {
    await openForm(page, 'confirm-paused-unknown');
    await openTransfer(page);
    await page.getByTestId('wallet-buy-transferred').click();
    await expect(page.getByTestId('wallet-buy-unknown')).toBeVisible({ timeout: 40_000 });
    await page.getByTestId('wallet-buy-transferred').click();
    await expect(page.getByTestId('wallet-buy-confirm-error')).toHaveText(
      'Transactions are temporarily paused. Your account, KYC and support remain available.',
    );
    await expect(page.getByTestId('wallet-buy-unknown')).toBeVisible();
    await expect(page.getByTestId('wallet-buy-transferred')).toHaveText('Check again');
    await shot(page, 'wallet-buy-confirm-paused-unknown-390.png');
    // The one exception to the ten sizes (owner decision of 2026-12-23): see PAUSED_UNKNOWN_MAY_SCROLL_SIZES.
    await fitsEverywhere(page, 'confirmation paused, result unknown', PAUSED_UNKNOWN_MAY_SCROLL_SIZES);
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
    // Right after it shows, without a change of size, the screen comes to rest.
    await expectRest(page, 'transfer with personal IBAN on first show', 'Show legacy Yapeal IBAN');
    const before = await layoutOf(page, SIZES);
    const iban = (await page.getByTestId('wallet-buy-iban').locator('dd').innerText()).trim();
    const bic = (await page.getByTestId('wallet-buy-bic').locator('dd').innerText()).trim();
    const recipient = (await page.getByTestId('wallet-buy-recipient').locator('dd').innerText()).trim();
    await page.getByRole('button', { name: 'Show legacy Yapeal IBAN' }).click();
    await expect(page.getByTestId('wallet-buy-updating')).toBeVisible();
    await expect(page.getByTestId('wallet-buy-transferred')).toBeDisabled();
    // The amount and every label stay in their places; no old bank detail is in the document, nothing can be copied.
    await expect(page.getByTestId('wallet-buy-amount')).toContainText('100.00');
    expect(await page.evaluate(() => document.body.textContent)).toMatch(/IBAN/);
    const text = (await page.evaluate(() => document.documentElement.outerHTML)).replace(/<[^>]*>|\s/g, '');
    for (const gone of [iban, bic, recipient]) {
      expect(gone.length).toBeGreaterThan(3);
      expect(text).not.toContain(gone.replace(/\s/g, ''));
    }
    for (const copy of await page.locator('button.wtk-copy').all()) await expect(copy).toBeDisabled();
    expect(await layoutOf(page, SIZES)).toEqual(before);
    await shot(page, 'wallet-buy-updating-390.png');
    await fitsEverywhere(page, 'updating the bank details');
    // The checks ran on the waiting state, before the quote deadline ended it (the next case drives the deadline).
    await expect(page.getByTestId('wallet-buy-updating')).toBeVisible();
  });

  test('step 2 leads back to the amount when the switched provider does not answer in time', async ({ page }) => {
    await page.clock.install();
    await openForm(page, 'switch-wait');
    await openTransfer(page, false);
    // The clock jumps only once the quote of the switched provider is sent (its deadline starts with it).
    const sent = page.waitForRequest(
      (request) =>
        request.method() === 'PUT' &&
        new URL(request.url()).pathname === '/v1/buy/paymentInfos' &&
        (request.postDataJSON() as { personalIbanProvider?: string } | null)?.personalIbanProvider === 'Yapeal',
      { timeout: 60_000 },
    );
    await page.getByRole('button', { name: 'Show legacy Yapeal IBAN' }).click();
    await expect(page.getByTestId('wallet-buy-updating')).toBeVisible();
    await sent;
    await page.clock.fastForward(QUOTE_TIMEOUT_MS + DEADLINE_MARGIN_MS);
    await expect(page.getByTestId('wallet-buy-form')).toBeVisible();
    await expect(page.getByTestId('wallet-buy-error')).toContainText('DFX could not be reached');
    await expect(page.getByTestId('wallet-buy-primary')).toHaveText('Try again');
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

  // Back from that transfer: step 1 shows the held transfer, its inputs held, the notice and Continue to transfer as
  // the only main action (WalletBuyFlow's `resume`), and Continue opens exactly that transfer again.
  test('step 1 with the held transfer whose result is unknown', async ({ page }) => {
    await openForm(page, 'confirm-hang');
    await openTransfer(page);
    await page.getByTestId('wallet-buy-transferred').click();
    await expect(page.getByTestId('wallet-buy-unknown')).toBeVisible({ timeout: 40_000 });
    await page.getByRole('button', { name: 'Back' }).click();
    const notice = page.getByTestId('wallet-buy-resume');
    await expect(notice).toHaveText(
      'The result of your confirmation is not known yet. Continue to check it on the transfer.',
    );
    await expect(page.getByRole('textbox', { name: 'You spend' })).toBeDisabled();
    await expect(page.getByTestId('wallet-buy-primary')).toHaveText('Continue to transfer');
    await expect(page.getByTestId('wallet-buy-primary')).toBeEnabled();
    await shot(page, 'wallet-buy-resume-390.png');
    await fitsEverywhere(page, 'held transfer with an unknown result');
    await page.getByTestId('wallet-buy-primary').click();
    await expect(page.getByTestId('wallet-buy-transferred')).toHaveText('Check again');
  });

  // No amount: the rate area says to enter one, and the main button names the missing amount beside the label.
  test('step 1 without an amount', async ({ page }) => {
    await openForm(page, 'ok');
    await quoted(page);
    await page.getByRole('textbox', { name: 'You spend' }).fill('');
    await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Enter an amount');
    // No amount is light grey, so its 0 never reads like a quoted one.
    await expect(page.getByTestId('wallet-buy-received')).toHaveText('0');
    await expect(page.getByTestId('wallet-buy-received')).toHaveCSS('color', 'rgb(214, 219, 226)');
    await shot(page, 'wallet-buy-idle-390.png');
    await page.getByTestId('wallet-buy-primary').click();
    await expect(page.locator('#wallet-buy-amount-note')).toBeVisible();
    await expect(page.getByTestId('wallet-buy-form')).toBeVisible();
    await fitsEverywhere(page, 'no amount');
  });

  test('step 1 with a quote whose bank details are incomplete', async ({ page }) => {
    await openForm(page, 'incomplete');
    await expect(page.getByTestId('wallet-buy-incomplete')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('wallet-buy-primary')).toHaveText('New offer');
    await shot(page, 'wallet-buy-incomplete-390.png');
    await fitsEverywhere(page, 'incomplete bank details');
  });

  // The acknowledgement of the personal IBAN (wallet-buy-personal-iban): the automatic Bank Frick request is answered by
  // an account the wallet cannot verify as Bank Frick. It keeps "Continue to transfer" off until the customer goes on
  // without. Bank Frick is asked only for the currencies GET /v1/fiat marks personalIbanAvailable (CHF and EUR in these
  // fixtures), as on the buy page.
  test('step 1 when the answer to the personal IBAN cannot be verified', async ({ page }) => {
    await openForm(page, 'unverified');
    const notice = page.getByTestId('wallet-buy-personal-iban');
    await expect(notice).toContainText('could not be verified for this offer', { timeout: 30_000 });
    await expect(notice.getByRole('button', { name: 'Continue without personal IBAN' })).toBeVisible();
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    await shot(page, 'wallet-buy-personal-iban-unverified-390.png');
    await fitsEverywhere(page, 'personal IBAN answer not verified');
  });

  // The link's selector names Bank Frick (`?personal-iban=Frick`) for the CHF the buy starts with, which GET /v1/fiat
  // marks `personalIbanAvailable: false` (EUR true): no quote asks for a provider, and the notice names the API's list
  // (personalIbanMismatchSentence), with "Continue without personal IBAN"; no transfer.
  test('step 1 when the personal IBAN of the link does not apply to the currency', async ({ page }) => {
    const providers: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === '/v1/buy/paymentInfos') {
        const body = (request.postDataJSON() ?? {}) as { personalIbanProvider?: string };
        providers.push(body.personalIbanProvider ?? 'none');
      }
    });
    await holdLoosest(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletBuy(page, 'ok', { search: '?personal-iban=Frick', fiat: CHF_WITHOUT_PERSONAL_IBAN });
    const notice = page.getByTestId('wallet-buy-personal-iban');
    await expect(notice).toContainText(
      'Your requested personal IBAN is only available for EUR bank transfers, so it was not used for this offer.',
      { timeout: 30_000 },
    );
    await expect(notice).not.toContainText('could not be verified');
    await expect(notice.getByRole('button', { name: 'Continue without personal IBAN' })).toBeVisible();
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    await expect(page.getByTestId('wallet-buy-transfer')).toHaveCount(0);
    expect(providers.length).toBeGreaterThan(0);
    expect(providers.every((provider) => provider === 'none')).toBe(true);
    await shot(page, 'wallet-buy-personal-iban-mismatch-390.png');
    await fitsEverywhere(page, 'personal IBAN of the link not applicable to the currency');
  });

  // The selector of the link names no known provider (`?personal-iban=unknown`, unsupportedSelector of
  // personal-iban-choice.ts): the page asks for no quote and says so, with "Continue without personal IBAN".
  test('step 1 when the personal IBAN provider of the link is not recognized', async ({ page }) => {
    await holdLoosest(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openWalletBuy(page, 'ok', { search: '?personal-iban=unknown' });
    const notice = page.getByTestId('wallet-buy-unrecognized');
    await expect(notice).toContainText('The requested personal IBAN provider is not recognized.', { timeout: 30_000 });
    await expect(notice.getByRole('button', { name: 'Continue without personal IBAN' })).toBeVisible();
    await expect(page.getByTestId('wallet-buy-primary')).toBeDisabled();
    await shot(page, 'wallet-buy-personal-iban-unrecognized-390.png');
    await fitsEverywhere(page, 'personal IBAN provider not recognized');
  });
});

// The sizes of SIZES held across with two columns (wallet-trade-kit.css: at most 500px high, at least 4:3 and 480px
// wide).
const TWO_COLUMNS = SIZES.filter(
  (size) => size.height <= 500 && size.width >= 480 && size.width / size.height >= 4 / 3,
);

test.describe('wallet buy flow: the transfer held across', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test.describe.configure({ timeout: 120_000 });

  // The QR card ends where the primary button ends (the same distance to the window's edge), never at the edge, and its
  // square shows whole with its quiet zone.
  test('the QR card ends with the primary button, not at the window edge', async ({ page }) => {
    await openForm(page, 'ok');
    await openTransfer(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await settle(page);
    await shot(page, 'wallet-buy-transfer-844.png');
    await page.getByRole('button', { name: 'QR Code' }).click();
    await expect(page.getByTestId('wallet-buy-qr')).toBeVisible();
    await settle(page);
    await shot(page, 'wallet-buy-transfer-qr-844.png');
    const failures: string[] = [];
    for (const size of TWO_COLUMNS) {
      await page.setViewportSize(size);
      await settle(page);
      const found = await page.evaluate(() => {
        const card = (document.querySelector('[data-testid="wallet-buy-qr"]') as HTMLElement).getBoundingClientRect();
        const square = (document.querySelector('.wtk-qr-square') as HTMLElement).getBoundingClientRect();
        const button = (document.querySelector('.wtk-actions .wtk-primary') as HTMLElement).getBoundingClientRect();
        const problems: string[] = [];
        const gap = window.innerHeight - card.bottom;
        if (gap < 8) problems.push(`card ends ${Math.round(gap)}px above the window edge`);
        const offset = Math.abs(card.bottom - button.bottom);
        if (offset > 4) problems.push(`card ends ${Math.round(offset)}px off the button's bottom`);
        // The square inside the card, whole, with room around it (its quiet zone inside the code stays).
        if (
          square.top < card.top ||
          square.bottom > card.bottom ||
          square.left < card.left ||
          square.right > card.right
        )
          problems.push('square not inside the card');
        return problems;
      });
      if (found.length > 0) failures.push(`${size.width}x${size.height}: ${found.join('; ')}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    expect
      .soft(failures, `QR card: ${failures.length} of ${TWO_COLUMNS.length} sizes held across end wrong`)
      .toEqual([]);
  });

  // Details: the lines of the recipient stand as a list of their own in the right column; the notice and below it
  // amount, remittance info, IBAN and BIC stay on the left. QR view: the amount stands on the right above the notice;
  // the recipient list never shows there.
  test('the recipient lines and the amount stand on the right', async ({ page }) => {
    await openForm(page, 'ok');
    await openTransfer(page);
    const box = async (testId: string) => page.getByTestId(testId).boundingBox();
    // 480x360 is exactly 4:3, where the rules of a screen held upright end.
    for (const size of [...TWO_COLUMNS, { width: 480, height: 360 }]) {
      await page.setViewportSize(size);
      await settle(page);
      const details = await box('wallet-buy-details');
      const recipient = await box('wallet-buy-recipient-list');
      const notice = await box('wallet-buy-instruction');
      // Two cards of their own: each round at all its corners.
      for (const card of ['wallet-buy-details', 'wallet-buy-recipient-list'])
        await expect.soft(page.getByTestId(card), `${size.width}: ${card}`).toHaveCSS('border-radius', '26px');
      expect
        .soft(details && recipient && recipient.x > details.x + details.width, `${size.width}: recipient on the right`)
        .toBe(true);
      expect
        .soft(
          details && notice && notice.y + notice.height <= details.y + 1 && notice.x < details.x + details.width,
          `${size.width}: notice above the payment`,
        )
        .toBe(true);
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await settle(page);
    await page.getByRole('button', { name: 'QR Code' }).click();
    await expect(page.getByTestId('wallet-buy-recipient-list')).toHaveCount(0);
    for (const size of TWO_COLUMNS) {
      await page.setViewportSize(size);
      await settle(page);
      const qr = await box('wallet-buy-qr');
      // The amount shows on every step of the QR view (it is the only place of it), on the right.
      const summary = await box('wallet-buy-summary');
      const notice = await box('wallet-buy-instruction');
      expect.soft(summary, `${size.width}x${size.height}: the amount shows`).not.toBeNull();
      expect.soft(qr && summary && summary.x > qr.x + qr.width, `${size.width}: amount on the right`).toBe(true);
      expect
        .soft(summary && notice && summary.y + summary.height <= notice.y + 1, `${size.width}: amount above the notice`)
        .toBe(true);
    }
    await page.setViewportSize({ width: 390, height: 844 });
  });

  // The QR view is the only place of the amount besides the offer: on every size, also on the densest steps and where
  // the content area scrolls, the amount with its currency shows in the window.
  test('the QR view shows the amount and its currency on every size', async ({ page }) => {
    await openForm(page, 'ok');
    await openTransfer(page);
    await page.getByRole('button', { name: 'QR Code' }).click();
    await expect(page.getByTestId('wallet-buy-qr')).toBeVisible();
    const missing: string[] = [];
    for (const size of [...SIZES, ...MAY_SCROLL_SIZES]) {
      await page.setViewportSize(size);
      await settle(page);
      const amount = page.getByTestId('wallet-buy-summary').locator('.wtk-summary-amount');
      const text = (await amount.isVisible()) ? ((await amount.textContent()) ?? '') : '';
      const shown = await amount.boundingBox();
      const inWindow = shown !== null && shown.y >= -1 && shown.y + shown.height <= size.height + 1;
      if (!/100\.00\s*CHF/.test(text.replace(/ /g, ' ')) || !inWindow) {
        missing.push(`${size.width}x${size.height}: "${text.trim()}"${inWindow ? '' : ' outside the window'}`);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    expect(missing, `QR view without its amount: ${missing.length} sizes`).toEqual([]);
  });
});

test.describe('wallet buy flow: where even the compact step does not fit, the content area scrolls', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test.describe.configure({ timeout: 240_000 });

  // The sizes of MAY_SCROLL_SIZES and 360x300 and 400x300: where not even the compact step fits, only the content area
  // scrolls, nothing is cut off, the document does not scroll, the title bar and the primary action stay in sight,
  // every element is reached, and the primary action takes a press.
  test('only the content area scrolls, the title bar and the primary action stay in sight', async ({ page }) => {
    await openForm(page, 'ok');
    await quoted(page);
    const scrolled: string[] = [];
    if (await reachableWhenScrolling(page, 'form')) scrolled.push('form');
    for (const size of [...MAY_SCROLL_SIZES, { width: 360, height: 300 }, { width: 400, height: 300 }]) {
      if (await reachableWhenScrolling(page, `form ${size.width}x${size.height}`, size))
        scrolled.push(`form ${size.width}`);
    }
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    if (await reachableWhenScrolling(page, 'form with fees')) scrolled.push('form with fees');
    for (const size of MAY_SCROLL_SIZES) {
      if (await reachableWhenScrolling(page, `form with fees ${size.width}x${size.height}`, size))
        scrolled.push(`fees ${size.width}x${size.height}`);
    }
    await page.getByRole('button', { name: /Exchange rate/ }).click();
    await openTransfer(page);
    if (await reachableWhenScrolling(page, 'transfer')) scrolled.push('transfer');
    // A phone held across narrower than 4:3 (one column, not two) scrolls the same way when it must.
    for (const size of [...MAY_SCROLL_SIZES, { width: 360, height: 300 }, { width: 400, height: 300 }]) {
      if (await reachableWhenScrolling(page, `transfer ${size.width}x${size.height}`, size))
        scrolled.push(`transfer ${size.width}`);
    }
    await page.getByRole('button', { name: 'QR Code' }).click();
    if (await reachableWhenScrolling(page, 'transfer as QR code')) scrolled.push('transfer as QR code');
    for (const size of MAY_SCROLL_SIZES) {
      if (await reachableWhenScrolling(page, `transfer as QR code ${size.width}x${size.height}`, size))
        scrolled.push(`QR ${size.width}x${size.height}`);
    }
    // At least one of these states really needs the scrolling content area, so the case proves it, not only fits.
    expect(scrolled.length, `states that scrolled: ${scrolled.join(', ')}`).toBeGreaterThan(0);
  });
});

// The switch walletBuyFlow (src/config/features/) off: /wallet/buy holds the app's buy form in the wallet's page
// (WalletTrade of wallet-trade.tsx with the buy screen in wallet mode), not the wallet's two steps. The gate builds with
// the switch on, so the case switches it off with `window.__dfxWalletBuyFlowOff`, the runtime switch-off that only a
// development build and a build of the test switch set read (walletBuyFlowOn of src/config/feature-flags.ts). The page
// then is no fitted page: it scrolls like every other wallet page, and nothing of the flow's own code or style sheet
// (wallet-trade-kit) is loaded. The DFX API is answered by the same fixtures as the flow (scenario `ok`).
test.describe('wallet buy page with walletBuyFlow off', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test.describe.configure({ timeout: 120_000 });

  test("the page holds the app's buy form in the wallet's page", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxWalletBuyFlowOff?: boolean }).__dfxWalletBuyFlowOff = true;
    });
    await page.setViewportSize({ width: 390, height: 844 });
    // An account without the capability for a personal IBAN (KYC level 30), as wallet-trade-unavailable.spec.ts has
    // it: the form shows the quote's payment details at once.
    const unexpected = await openWalletBuy(page, 'ok', { form: false, kycLevel: 30 });
    const buy = page.getByRole('region', { name: 'Buy' });
    // The app's form: its amount field with the amount it starts with, and the payment details of the quote.
    await expect(buy.getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 30_000 });
    await expect(buy.getByRole('spinbutton').first()).toHaveValue('300');
    await expect(buy.getByRole('heading', { name: 'Payment Information' })).toBeVisible({ timeout: 30_000 });
    await expect(buy.getByRole('button', { name: 'Click here once you have issued the transfer' })).toBeEnabled({
      timeout: 30_000,
    });
    // The asset's name inside its field is as high as its text: a higher one pushes the text over the field's edge.
    const asset = buy.locator('.h-\\[58px\\] input').last();
    await expect(asset).toHaveValue('BTC');
    expect((await asset.boundingBox())?.height).toBeLessThan(30);
    await shot(page, 'wallet-buy-app-form-390.png');

    // Not the wallet's two steps, and not their fitted page.
    await expect(page.getByTestId('wallet-buy-form')).toHaveCount(0);
    await expect(page.getByTestId('wallet-buy-primary')).toHaveCount(0);
    await expect(page.locator('.wtk-fit')).toHaveCount(0);
    await expect(page.locator('main.passkey-fit-main')).toHaveCount(0);
    // Nothing of the app's form carries a class of wallet-trade-kit.
    await expect(buy.locator('[class*="wtk-"]')).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });

  // The kit is also the kit of the wallet's own sale and of the send pages of the glass design, so the three switches are
  // off. walletGlassDesign has no runtime switch-off: the scripts arrive as built but for its value.
  test.describe('and walletSellFlow and walletGlassDesign off', () => {
    test.use({ serviceWorkers: 'block' });

    test('the page loads nothing of wallet-trade-kit', async ({ page }) => {
      await page.addInitScript(() => {
        Object.assign(window, { __dfxWalletBuyFlowOff: true, __dfxWalletSellFlowOff: true });
      });
      let switched = 0;
      await page.route(/\/static\/js\/.*\.js$/, async (route) => {
        const response = await route.fetch();
        const body = (await response.text()).replace(
          /(\\?"?walletGlassDesign\\?"?:\s*)(?:true|!0)/g,
          (_match, name) => {
            switched += 1;
            return `${name}false`;
          },
        );
        await route.fulfill({ response, body });
      });
      await page.setViewportSize({ width: 390, height: 844 });
      const unexpected = await openWalletBuy(page, 'ok', { form: false, kycLevel: 30 });
      const buy = page.getByRole('region', { name: 'Buy' });
      await expect(buy.getByRole('heading', { name: 'Payment Information' })).toBeVisible({ timeout: 30_000 });
      expect(switched, 'walletGlassDesign was found in the scripts').toBeGreaterThan(0);
      await expect(page.locator('.dfx-wallet-glass')).toHaveCount(0);
      // The style sheet of wallet-trade-kit is not in the document: `--wtk-gap` is a property only it declares.
      const kitStyles = await page.evaluate(() =>
        Array.from(document.styleSheets).some((sheet) => {
          try {
            return Array.from(sheet.cssRules).some((rule) => rule.cssText.includes('--wtk-gap'));
          } catch {
            return false;
          }
        }),
      );
      expect(kitStyles, 'the style sheet of wallet-trade-kit is loaded with walletBuyFlow off').toBe(false);
      expect(unexpected).toEqual([]);
    });
  });
});

// The steps of a purchase on the desktop, and on both sizes with the glass effect off (Settings, "Glass effect"). The
// phone pictures with the effect on are those of the cases above.
for (const effect of ['on', 'off'] as const) {
  test.describe(`wallet buy flow: every step with the glass effect ${effect}`, () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } });
    test.describe.configure({ timeout: 120_000 });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('dfx.wallet.glass', value), effect);
    });

    async function shots(page: Page, step: string): Promise<void> {
      if (effect === 'off') {
        await expect(page.locator('#app-root')).toHaveClass(/dfx-wallet-opaque/);
        await shot(page, `wallet-buy-${step}-off-390.png`);
      }
      await page.setViewportSize({ width: 1280, height: 720 });
      await settle(page);
      await shot(page, `wallet-buy-${step}${effect === 'off' ? '-off' : ''}-1280.png`);
      await page.setViewportSize({ width: 390, height: 844 });
      await settle(page);
    }

    test('the amount, the transfer, its QR code and the confirmation', async ({ page }) => {
      await openForm(page, 'ok');
      await quoted(page);
      await shots(page, 'form');
      await page.getByRole('button', { name: /Exchange rate/ }).click();
      await expect(page.getByTestId('wallet-trade-fees')).toBeVisible();
      await shots(page, 'form-fees');
      await openTransfer(page);
      await shots(page, 'transfer');
      await page.getByRole('button', { name: 'QR Code' }).click();
      await expect(page.getByTestId('wallet-buy-qr').getByRole('img', { name: 'Swiss QR Bill' })).toBeVisible();
      await shots(page, 'transfer-qr');
      await page.getByTestId('wallet-buy-transferred').click();
      await expect(page.getByRole('heading', { level: 2, name: 'Transfer on its way', exact: true })).toBeVisible();
      await shots(page, 'done');
    });

    test('while the offer loads', async ({ page }) => {
      await openForm(page, 'loading');
      await expect(page.getByTestId('wallet-trade-rate')).toHaveText('Loading offer');
      await shots(page, 'loading');
    });

    test('below the minimum', async ({ page }) => {
      await openForm(page, 'min');
      await page.getByRole('textbox', { name: 'You spend' }).fill('5');
      await expect(page.locator('#wallet-buy-amount-note')).toHaveText('At least 10.00 CHF', { timeout: 30_000 });
      await shots(page, 'min');
    });

    test('when the identity must be verified first', async ({ page }) => {
      await openForm(page, 'kyc', 10);
      await expect(page.getByTestId('wallet-buy-kyc')).toContainText('Verify identity', { timeout: 30_000 });
      await expect(page.getByTestId('wallet-buy-received')).toHaveText(RECEIVED);
      await shots(page, 'kyc');
    });

    test('when the confirmation fails', async ({ page }) => {
      await openForm(page, 'confirm-error');
      await openTransfer(page);
      await page.getByTestId('wallet-buy-transferred').click();
      await expect(page.getByTestId('wallet-buy-confirm-error')).toHaveText('Internal server error');
      await shots(page, 'confirm-error');
    });
  });
}
