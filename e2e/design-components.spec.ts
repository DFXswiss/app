import { expect, test, type Locator, type Page } from './visual/fixtures';

// The page of the handbook with every shared component of DESIGN.md in all its states, light and dark. The gallery
// (src/components/design/gallery.tsx) has no route: a development build shows it in place of the app when the window
// carries the name below, and a production build does not contain it.

test.describe.configure({ mode: 'parallel' });

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const NARROW = { width: 320, height: 700 };
const PARTS = [
  'page',
  'card',
  'buttons',
  'fields',
  'select',
  'segmented',
  'toggles',
  'rows',
  'overflow',
  'unfolding',
  'notices',
  'loading',
  'filters',
  'tabs',
  'table',
];
// What takes the focus: a control and not the label around it, and in a radio group only the chosen one.
const CONTROLS = ':is(button, a, input:not([type="radio"]:not(:checked)))';

// The time of the page stands still from here on. What depends on it, as the line of a load that takes long, then looks
// the same however slow the machine is, and a test moves the time itself.
async function openGallery(page: Page, theme: 'light' | 'dark', viewport = DESKTOP): Promise<void> {
  await page.setViewportSize(viewport);
  await page.clock.install();
  await page.addInitScript(() => Object.assign(window, { __dfxDesignGallery: true }));
  await page.goto('/');
  await expect(page.getByTestId('design-page')).toBeVisible();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), theme === 'dark');
  await page.evaluate(() => document.fonts.ready);
}

// Sets states on elements, as the developer tools do. They last as long as the session that set them, which the page
// ends.
async function force(page: Page, states: { selector: string; state: string }[]): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send('DOM.enable');
  await session.send('CSS.enable');
  const { root } = await session.send('DOM.getDocument');
  for (const { selector, state } of states) {
    const { nodeIds } = await session.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
    expect(nodeIds.length).toBeGreaterThan(0);
    for (const nodeId of nodeIds) {
      await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: state.split(' ') });
    }
  }
}

// Hover, press and focus on every specimen that names them. A table row that is pointed at has its icon button pointed
// at too.
const forceStates = (page: Page): Promise<void> =>
  force(
    page,
    ['hover', 'hover active', 'focus focus-visible'].map((state) => ({
      state,
      selector: `[data-force="${state}"] ${state.startsWith('focus') ? CONTROLS : ':is(button, a, input, label, tr)'}`,
    })),
  );

// Whether a copy works depends on the browser and its rights, so the test says it.
const clipboard = (page: Page, works: boolean): Promise<void> =>
  page.evaluate((ok) => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => (ok ? Promise.resolve() : Promise.reject(new Error('refused'))) },
    });
    document.execCommand = () => ok;
  }, works);

// What a style sheet can change of the sheet: its layer, its place, its surface and every part of its header.
const lookOf = (sheet: Locator): Promise<string[]> =>
  sheet.evaluate((surface) => {
    const place = surface.parentElement as HTMLElement;
    const header = surface.firstElementChild as HTMLElement;
    return [place.parentElement as HTMLElement, place, surface, header, ...header.querySelectorAll('*')].map(
      (element) => {
        const style = getComputedStyle(element);
        return `${element.tagName}: ${Array.from(style, (name) => `${name}: ${style.getPropertyValue(name)}`).join('; ')}`;
      },
    );
  });

for (const theme of ['light', 'dark'] as const) {
  test(`every component, ${theme}`, async ({ page }) => {
    await openGallery(page, theme);
    await forceStates(page);
    for (const part of PARTS) {
      await expect(page.getByTestId(`design-${part}`)).toHaveScreenshot(`${part}-${theme}.png`);
    }
    // A load that takes long says so after ten seconds.
    const loading = page.getByTestId('design-loading');
    await expect(loading.getByText('This is taking longer than usual.')).toHaveCount(0);
    await page.clock.runFor(10_000);
    await expect(loading.getByText('This is taking longer than usual.')).toHaveCount(2);
    await expect(loading).toHaveScreenshot(`loading-slow-${theme}.png`);
  });

  test(`what opens over the page, ${theme}`, async ({ page }) => {
    await openGallery(page, theme);

    await page.getByRole('combobox', { name: 'Country' }).first().click();
    await expect(page.getByRole('listbox', { name: 'Country' })).toBeFocused();
    await page.getByRole('option', { name: 'Liechtenstein' }).scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot(`select-one-open-${theme}.png`);
    await page.keyboard.press('Escape');

    await page.getByRole('combobox', { name: 'Countries' }).click();
    await expect(page.getByRole('combobox', { name: 'Search' })).toBeFocused();
    await page.getByRole('button', { name: 'Add another country' }).scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot(`select-open-${theme}.png`);
    await force(page, [{ selector: '[role="option"]:nth-child(3)', state: 'hover active' }]);
    await expect(page).toHaveScreenshot(`select-pressed-${theme}.png`);
    await page.getByRole('combobox', { name: 'Search' }).fill('Atlantis');
    await expect(page.getByText('No results')).toBeVisible();
    await expect(page).toHaveScreenshot(`select-empty-${theme}.png`);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /^Actions for/ }).click();
    await expect(page.getByRole('menuitem', { name: 'Open' })).toBeFocused();
    await expect(page).toHaveScreenshot(`overflow-open-${theme}.png`);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Delete the address', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await expect(page).toHaveScreenshot(`sheet-${theme}.png`);
    // `Modal` gives it classes of the old look, which a page within the shell look would style.
    const sheet = page.getByRole('dialog', { name: 'Delete the address?' });
    await expect.poll(() => sheet.evaluate((surface) => surface.getAnimations({ subtree: true }).length)).toBe(0);
    const look = await lookOf(sheet);
    await page.locator('.ds-gallery').evaluate((root) => {
      root.classList.add('dfx-wallet-shell');
      root.setAttribute('data-dfx-wallet', 'standalone');
    });
    await expect(page.locator('.ds-gallery')).toHaveClass(/dfx-wallet-shell/);
    await expect.poll(() => sheet.evaluate((surface) => surface.getAnimations({ subtree: true }).length)).toBe(0);
    expect(await lookOf(sheet)).toEqual(look);
    await page.locator('.ds-gallery').evaluate((root) => {
      root.classList.remove('dfx-wallet-shell');
      root.removeAttribute('data-dfx-wallet');
    });
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Delete the address, while it runs' }).click();
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
    await expect(page).toHaveScreenshot(`sheet-busy-${theme}.png`);
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`what a press changes in a card, ${theme}`, async ({ page }) => {
    await openGallery(page, theme);

    const unfolding = page.getByTestId('design-unfolding');
    await unfolding.getByRole('button', { name: 'Show all' }).first().click();
    await expect(unfolding.getByText('Ethereum')).toBeVisible();
    await unfolding.getByRole('combobox', { name: 'Account' }).click();
    // The menu lies over the edge of the row that unfolds, and is not cut there.
    const last = unfolding.getByRole('option', { name: /^Second account/ });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.mouse.move(0, 0);
    await expect(unfolding).toHaveScreenshot(`unfolding-open-${theme}.png`);
    await page.keyboard.press('Escape');

    // The result of a copy goes after two seconds of the time that stands still.
    const rows = page.getByTestId('design-rows');
    await clipboard(page, true);
    await rows.getByRole('button', { name: 'Copy IBAN' }).click();
    await expect(rows.getByText('Copied', { exact: true })).toBeAttached();
    await clipboard(page, false);
    await rows.getByRole('button', { name: 'Copy reference' }).click();
    await expect(rows.getByText('Not copied')).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(rows).toHaveScreenshot(`rows-copied-${theme}.png`);
  });
}

test('on a phone', async ({ page }) => {
  await openGallery(page, 'light', PHONE);
  // Only a table scrolls sideways, never the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(PHONE.width);

  await forceStates(page);
  await page.getByRole('button', { name: 'Filters (1)' }).click();
  // A phone has no pointer that stays on a button and shows its hover.
  await page.mouse.move(0, 0);
  for (const part of ['page', 'rows', 'filters', 'table']) {
    await expect(page.getByTestId(`design-${part}`)).toHaveScreenshot(`${part}-phone.png`);
  }
  await page.getByRole('button', { name: 'Delete the address', exact: true }).click();
  await page.mouse.move(0, 0);
  await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await expect(page).toHaveScreenshot('sheet-phone.png');
});

test('the main action of a phone stays at the bottom edge, on a short page and on a long one', async ({ page }) => {
  await openGallery(page, 'light', PHONE);
  const frames = page.locator('.ds-gallery-phone');
  await expect(frames).toHaveCount(3);
  for (const [index, scrolls] of [false, false, true].entries()) {
    // The space below the action, and above it to the last card, at the start of the page and at its end.
    const found = await frames.nth(index).evaluate((frame) => {
      const edge = (selector: string, side: 'top' | 'bottom') => {
        const all = frame.querySelectorAll(selector);
        return Math.round(all[all.length - 1].getBoundingClientRect()[side]);
      };
      const measure = () => ({
        below: Math.round(frame.getBoundingClientRect().bottom) - 1 - edge('.ds-page-action', 'bottom'),
        above: edge('.ds-page-action', 'top') - edge('.ds-card', 'bottom'),
      });
      const start = measure();
      frame.scrollTop = frame.scrollHeight;
      return { start, end: measure(), scrolls: frame.scrollHeight > frame.clientHeight };
    });
    expect(found.scrolls).toBe(scrolls);
    expect([found.start.below, found.end.below]).toEqual([16, 16]);
    // 28px between sections and 12px between what stands in a page: nothing ends up behind the action.
    expect(found.end.above).toBeGreaterThanOrEqual(40);
  }
});

test('on the narrowest phone', async ({ page }) => {
  // The long amount steps down when its line gets narrow. An error of that opens the overlay, which fails the test.
  await openGallery(page, 'light', { ...NARROW, width: 600 });
  const sizeOfLong = () =>
    page.getByText('1,234,567,890.12', { exact: true }).evaluate((amount) => getComputedStyle(amount).fontSize);
  expect(await sizeOfLong()).toBe('36px');
  await page.setViewportSize(NARROW);
  await expect.poll(sizeOfLong).toBe('20px');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(NARROW.width);

  // An amount stands in one line and within it; the long one in the size of a title.
  const amounts = await page.locator('.ds-amount').evaluateAll((all) =>
    all.map((amount) => ({
      text: amount.textContent,
      lines: Math.round(amount.getBoundingClientRect().height / parseFloat(getComputedStyle(amount).lineHeight)),
      fits: amount.scrollWidth <= amount.clientWidth,
      size: getComputedStyle(amount).fontSize,
    })),
  );
  expect(amounts).toContainEqual({ text: '1,000.00', lines: 1, fits: true, size: '36px' });
  expect(amounts).toContainEqual({ text: '1,234,567,890.12', lines: 1, fits: true, size: '20px' });
  expect(amounts.filter(({ lines, fits }) => lines !== 1 || !fits)).toEqual([]);

  // Every name of a line of tabs keeps its width, and the line scrolls.
  const tabs = page.locator('.ds-tabs');
  const names = tabs.locator('.ds-tab');
  expect(await names.evaluateAll((all) => all.filter((tab) => tab.scrollWidth > tab.clientWidth).length)).toBe(0);
  expect(await tabs.last().evaluate((line) => line.scrollWidth > line.clientWidth)).toBe(true);
  await expect(page.getByTestId('design-card')).toHaveScreenshot('card-narrow.png');
  await expect(page.getByTestId('design-tabs')).toHaveScreenshot('tabs-narrow.png');
});

test('everything to press is at least 44px wide and high, also with a short name', async ({ page }) => {
  await openGallery(page, 'light');
  const size = (locator: Locator) =>
    locator.evaluateAll((all) =>
      all
        .map((element) => ({ name: element.textContent, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
        .map(({ name, box }) => `${name}: ${box.width} x ${box.height}`),
    );
  await expect(page.getByRole('button', { name: 'OK', exact: true })).toBeVisible();
  const pressed = '.ds-button, .ds-icon-button, .ds-row:is(a, button, label), .ds-tab, .ds-segment, .ds-table-sort';
  expect(await size(page.locator(`${pressed}, .ds-table-link, .ds-table-select, .ds-check-area`))).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) {
  test(`with more contrast and with the colours of the system, ${theme}`, async ({ page }) => {
    await openGallery(page, theme);
    await forceStates(page);
    const parts = ['buttons', 'fields', 'segmented', 'toggles', 'rows', 'table'];
    await page.emulateMedia({ contrast: 'more' });
    for (const part of parts) {
      await expect(page.getByTestId(`design-${part}`)).toHaveScreenshot(`${part}-contrast-${theme}.png`);
    }
    // The colours of the system are dark where the system is.
    await page.emulateMedia({ contrast: null, forcedColors: 'active', colorScheme: theme });
    for (const part of parts) {
      await expect(page.getByTestId(`design-${part}`)).toHaveScreenshot(`${part}-forced-colors-${theme}.png`);
    }
    // Not the select with a search: these colours also force the blinking caret, which a picture otherwise hides.
    await page.getByRole('combobox', { name: 'Country' }).first().click();
    await expect(page.getByRole('listbox', { name: 'Country' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.getByRole('option', { name: 'Liechtenstein' }).scrollIntoViewIfNeeded();
    await expect(page).toHaveScreenshot(`select-one-open-forced-colors-${theme}.png`);
  });
}
