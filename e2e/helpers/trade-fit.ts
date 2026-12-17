import { expect, type Page } from '@playwright/test';

/**
 * The fit check of the passkey wallet's own trade pages (/wallet/buy, /wallet/sell): every screen fits the window in
 * every state, without scrolling, nothing sticks out of it and no amount is cut off. A screen with the compact step
 * (FitScreen `compact`) may only let its content area scroll on a phone held across lower than 320px
 * (`data-scroll`), and even then nothing is cut off.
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

// Whether the screen fits the window (see the header).
export async function measure(page: Page): Promise<Fit> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const scrolling = document.scrollingElement as Element;
    const { innerHeight: height, innerWidth: width } = window;
    const root = document.querySelector('.wtk-fit') as HTMLElement | null;
    const body = root?.dataset.scroll === 'true' ? (root.querySelector('.wtk-body') as HTMLElement | null) : null;
    if (body && !(width > height && height < 320)) problems.push('the content area scrolls on a screen that may not');
    if (scrolling.scrollHeight > height + 1) problems.push(`page scrollHeight ${scrolling.scrollHeight} > ${height}`);
    if (scrolling.scrollWidth > width + 1) problems.push(`page scrollWidth ${scrolling.scrollWidth} > ${width}`);
    const name = (element: Element) =>
      `${element.tagName.toLowerCase()}.${String(element.getAttribute('class') ?? '').split(' ')[0]}${
        element.getAttribute('data-testid') ? `#${element.getAttribute('data-testid')}` : ''
      }`;
    // No element of the page scrolls (the app's own scroll containers included), but the allowed content area.
    document.querySelectorAll('*').forEach((element) => {
      if (element === body) return;
      const style = window.getComputedStyle(element);
      const scrolls = /(auto|scroll)/.test(style.overflowY) || /(auto|scroll)/.test(style.overflowX);
      if (
        scrolls &&
        (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1)
      ) {
        problems.push(`${name(element)} scrolls`);
      }
    });
    // Every shown element of the page lies inside the window (inside the content area where it scrolls).
    const frame = body?.getBoundingClientRect();
    document.querySelectorAll('main *').forEach((element) => {
      if (element.closest('.wtk-menu')) return;
      const box = element.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) return;
      if (window.getComputedStyle(element).visibility === 'hidden') return;
      const inBody = body !== null && body.contains(element) && element !== body;
      const bottom = inBody ? body.scrollHeight + (frame as DOMRect).top : height;
      if (
        box.bottom > bottom + 1 ||
        box.right > width + 1 ||
        box.top < -1 - (inBody ? body.scrollTop : 0) ||
        box.left < -1
      ) {
        const edges = [box.left, box.top, box.right, box.bottom].map(Math.round).join(',');
        problems.push(`${name(element)} outside (${edges})`);
      }
    });
    // Every amount, and every text that must show whole (data-fit-whole), shows whole.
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
    const density = `${root?.dataset.density ?? '-'}${root?.dataset.compact ? '+compact' : ''}${body ? '+scroll' : ''}`;
    // The title bar keeps its distance from the top (no notch in the test): clamp(8px, 2.6dvh, 28px), 4px on the
    // densest step, and its height clamp(44px, 6.5dvh, 60px).
    const bar = document.querySelector('main.passkey-fit-main > section > div:first-child');
    if (bar) {
      const box = bar.getBoundingClientRect();
      const margin = root?.dataset.density === '3' ? 4 : Math.min(28, Math.max(8, 0.026 * height));
      if (box.top < margin - 1) problems.push(`title bar at ${Math.round(box.top)}px, below its margin ${margin}px`);
      if (box.height < Math.min(60, Math.max(44, 0.065 * height)) - 1) problems.push(`title bar ${box.height}px high`);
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
        if (!element.classList?.contains('wtk-fit')) continue;
        if (element.dataset.density !== '0') element.dataset.density = '0';
        if (element.dataset.compact) delete element.dataset.compact;
        if (element.dataset.scroll) delete element.dataset.scroll;
      }
    }).observe(document, {
      attributes: true,
      attributeFilter: ['data-density', 'data-compact', 'data-scroll'],
      subtree: true,
    });
  });
}

// Runs the fit check of the current screen on every size and fails, softly, with every size that does not fit, so a
// case goes on to its further states and a run names every state and size that does not fit. Ends at 390×844.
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
    if (!fit.fits) failures.push(`${state} ${size.width}x${size.height} (${fit.density}): ${fit.problems.join('; ')}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  expect.soft(failures, `${state} must fit every size`).toEqual([]);
}
