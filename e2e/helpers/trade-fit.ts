import { expect, type Page } from '@playwright/test';

/**
 * The fit check of the passkey wallet's own trade pages (/wallet/buy, /wallet/sell), as e2e/wallet-buy-flow.spec.ts has
 * it (its measure, settle, fit loop and the check below a window 320px high, taken over unchanged so that both flows
 * are measured alike; the buy spec can import them from here): every screen fits the window in every state without
 * scrolling, nothing sticks out of it and no amount or whole text (`data-fit-whole`) is cut off. Only below a window
 * 320px high held across the content area may scroll, never cut anything off, and the primary action stays reachable.
 *
 * Two counter-checks, each switched on by an environment variable of the spec: `fitOff` holds every screen at its
 * loosest step (the densification switched off), `topOff` takes the space above the title bar away. A run without
 * either is the gate.
 */
export interface TradeFitOptions {
  sizes: { width: number; height: number }[];
  // The environment variables of the two counter-checks.
  fitOff: string;
  topOff: string;
}

export interface Fit {
  fits: boolean;
  problems: string[];
  density: string;
}

// Whether the screen fits the window: the page and every scroll container scroll by nothing, every shown element lies
// inside the window, and every amount shows whole. `menuScrolls`: an open menu of the kit (.wtk-menu) may scroll
// itself, as the kit limits it to the room of its side (menuPlacement of trade-parts.tsx); only for a state with an open
// menu, whose options the spec then proves reachable.
export async function measure(page: Page, menuScrolls = false): Promise<Fit> {
  return page.evaluate((menuScrolls) => {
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
      if (menuScrolls && element.matches('.wtk-menu')) return;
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
  }, menuScrolls);
}

// Waits until the screen fitted itself to the new size (FitScreen refits on every change of its size).
export async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50)))),
  );
}

// Below a window 320px high held across the content area may scroll instead of cutting anything off. Checks that the
// page itself does not scroll, that only the content area itself does (and nothing else has scrolled), that nothing sticks out sideways or is cut off, and
// that the primary action can be scrolled to and pressed.
// Returns whether the content area scrolled.
export async function reachableBelow320(
  page: Page,
  state: string,
  size = { width: 667, height: 250 },
): Promise<boolean> {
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

// Runs the fit check of the current screen on every size and fails, softly, with every size that does not fit, so a
// case goes on to its further states and a run names every state and size that does not fit. Ends at 390x844.
export async function fitsEverywhere(
  page: Page,
  state: string,
  options: TradeFitOptions,
  menuScrolls = false,
): Promise<void> {
  const failures: string[] = [];
  for (const size of options.sizes) {
    await page.setViewportSize(size);
    await settle(page);
    // The screen refits in the frame after the change of size; a busy runner may need a few frames for it.
    let fit = await measure(page, menuScrolls);
    for (let attempt = 0; !fit.fits && attempt < 20; attempt++) {
      await page.waitForTimeout(100);
      fit = await measure(page, menuScrolls);
    }
    if (!fit.fits)
      failures.push(`${state} ${size.width}x${size.height} (density ${fit.density}): ${fit.problems.join('; ')}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  expect
    .soft(failures, `${state}: ${failures.length} of ${options.sizes.length} sizes overflow; it must fit every size`)
    .toEqual([]);
}
