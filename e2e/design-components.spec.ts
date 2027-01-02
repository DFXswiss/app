import { expect, test, type Locator, type Page } from './visual/fixtures';

// The page of the handbook with every shared component of DESIGN.md in all its states, light and dark. The gallery
// (src/components/design/gallery.tsx) has no route: a development build shows it in place of the app when the window
// carries the name below, and a production build does not contain it.

test.describe.configure({ mode: 'parallel' });

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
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
  'setting',
];
// What takes the focus: a control and not the label around it, and in a radio group only the chosen one.
const CONTROLS = ':is(button, a, input:not([type="radio"]:not(:checked)))';

async function openGallery(page: Page, theme: 'light' | 'dark', viewport = DESKTOP): Promise<void> {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => Object.assign(window, { __dfxDesignGallery: true }));
  await page.goto('/');
  await expect(page.getByTestId('design-page')).toBeVisible();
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

    // The result of a copy goes after two seconds; here the time stands still.
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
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
