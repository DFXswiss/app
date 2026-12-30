import { expect, type Page } from '@playwright/test';

/**
 * The fit check of a trade page of the DFX Web Wallet that stands in the trade kit's FitScreen, as
 * e2e/wallet-buy-flow.spec.ts measures the bank purchase (its measure, settle, scroll check and fit loop, the same
 * rules, so both flows are measured alike): every screen fits the window in every state without scrolling, nothing
 * sticks out of it and no amount or whole text (`data-fit-whole`) is cut off. The one exception (owner decision of
 * 2026-12-21): where even the compact step does not fit, at any size and orientation, the content area scrolls; the
 * limit is measured, not a fixed height. The document never scrolls, and the title bar and the primary action stay in
 * sight.
 *
 * Two counter-checks, each switched on by an environment variable the spec names: `fitOff` holds every screen at its
 * loosest step (the densification switched off), `topOff` takes the space above the title bar away. A run without
 * either is the gate.
 */
export interface Size {
  width: number;
  height: number;
}

export interface TradeFitOptions {
  // The sizes that never scroll.
  sizes: Size[];
  // Windows so low that the compact step may not fit: everything fits, or the content area scrolls.
  mayScrollSizes: Size[];
  // The environment variables of the two counter-checks.
  fitOff: string;
  topOff: string;
}

interface Fit {
  fits: boolean;
  problems: string[];
  density: string;
}

// Whether the screen fits the window: the page and every scroll container scroll by nothing, every shown element lies
// inside the window, and every amount and whole text shows whole.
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
    // No element of the page scrolls (the app's own scroll containers included). An open menu of the kit is limited
    // to its room and scrolls inside itself (menuPlacement).
    document.querySelectorAll('*').forEach((element) => {
      if (element.closest('.wtk-menu')) return;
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
    document.querySelectorAll('[data-fit-text], [data-fit-whole]').forEach((element) => {
      const text = element as HTMLElement;
      const value = text instanceof HTMLInputElement ? text.value : (text.textContent ?? '');
      if (value && text.scrollWidth > text.clientWidth + 1) problems.push(`${name(element)} cut off`);
    });
    // An IBAN shows at 12px or more.
    document.querySelectorAll('.wtk-iban, .wsf-account-iban').forEach((element) => {
      const size = parseFloat(window.getComputedStyle(element).fontSize);
      if (size < 12) problems.push(`iban at ${size}px`);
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
export async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50)))),
  );
}

// The parts of a trade page whose place a waiting state must keep: their left, top and bottom edge. Their right edge
// follows what stands beside them in the row (the switch of the IBAN, which waits with the bank details).
const LAYOUT_PARTS = [
  ...['.wtk-card', '.wtk-card-label', '.wtk-amount-row', '.wtk-seg', '.wtk-arrow', '.wtk-ratebox'],
  ...['.wsf-amount-line', '.wsf-account', '.wtk-summary', '.wtk-list-row', '.wtk-list-row dt', '.wtk-qr-square'],
  ...['.wtk-notice', '.wtk-primary'],
];

// Where every part of the page stands on each size, in whole pixels: compared between a waiting state and the state
// that follows, it says whether anything moved when the values arrived (no layout shift).
export async function layoutOf(page: Page, sizes: Size[]): Promise<Record<string, string[]>> {
  const boxes: Record<string, string[]> = {};
  for (const size of sizes) {
    await page.setViewportSize(size);
    await settle(page);
    boxes[`${size.width}x${size.height}`] = await page.evaluate(
      (parts) =>
        parts.flatMap((part) =>
          Array.from(document.querySelectorAll(`.wtk-fit ${part}`)).map((element) => {
            const { left, top, bottom } = element.getBoundingClientRect();
            return `${part} ${[left, top, bottom].map(Math.round).join(',')}`;
          }),
        ),
      LAYOUT_PARTS,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  return boxes;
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
      if (element === body || element.closest('.wtk-menu')) return;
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
    document.querySelectorAll('[data-fit-text], [data-fit-whole]').forEach((element) => {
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
      // An open menu of the kit may lie over the action: it closes on a press outside and is no cover of the screen.
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!hit || (hit !== action && !action.contains(hit) && !hit.closest('.wtk-menu'))) {
        found.push(`${where}: primary action covered`);
      }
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
export async function reachableWhenScrolling(
  page: Page,
  state: string,
  size: Size = { width: 667, height: 250 },
): Promise<boolean> {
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

// The two counter-checks, before the page loads (see the header).
export async function counterChecks(page: Page, options: TradeFitOptions): Promise<void> {
  if (process.env[options.topOff] === '1') {
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = 'main.passkey-fit-main { padding-top: 0 !important; }';
        document.head.appendChild(style);
      });
    });
  }
  if (process.env[options.fitOff] !== '1') return;
  await page.addInitScript(() => {
    new MutationObserver((records) => {
      for (const record of records) {
        const element = record.target as HTMLElement;
        if (element.classList?.contains('wtk-fit') && element.dataset.density !== '0') element.dataset.density = '0';
      }
    }).observe(document, { attributes: true, attributeFilter: ['data-density'], subtree: true });
  });
}

// Runs the fit check of the current screen on every size of `sizes` and the scroll check on every size of
// `mayScrollSizes`, and fails, softly, with every size that does not hold, so a case goes on to its further states and
// a run names every state and size that fails (the counter-checks read that number). Ends at 390x844.
export async function fitsEverywhere(page: Page, state: string, options: TradeFitOptions): Promise<void> {
  const failures: string[] = [];
  for (const size of options.sizes) {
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
  for (const size of options.mayScrollSizes) {
    await page.setViewportSize(size);
    await settle(page);
    let problems = await scrollProblems(page);
    for (let attempt = 0; problems.length > 0 && attempt < 20; attempt++) {
      await page.waitForTimeout(100);
      problems = await scrollProblems(page);
    }
    if (problems.length > 0) failures.push(`${state} ${size.width}x${size.height} (scroll): ${problems.join('; ')}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  const count = options.sizes.length + options.mayScrollSizes.length;
  expect.soft(failures, `${state}: ${failures.length} of ${count} sizes fail; it must hold on every size`).toEqual([]);
}
