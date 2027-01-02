import { expect, test, type Page } from './visual/fixtures';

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

// Sets hover, press and focus on every specimen that names them, as the developer tools do.
async function forceStates(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send('DOM.enable');
  await session.send('CSS.enable');
  const { root } = await session.send('DOM.getDocument');
  for (const state of ['hover', 'hover active', 'focus focus-visible']) {
    const inside = state.startsWith('focus') ? CONTROLS : ':is(button, a, input, label)';
    const selector = `[data-force="${state}"] ${inside}`;
    const { nodeIds } = await session.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
    expect(nodeIds.length).toBeGreaterThan(0);
    for (const nodeId of nodeIds) {
      await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: state.split(' ') });
    }
  }
}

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

    await page.getByRole('combobox', { name: 'Countries' }).click();
    await expect(page.getByRole('combobox', { name: 'Search' })).toBeFocused();
    await expect(page).toHaveScreenshot(`select-open-${theme}.png`);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /^Actions for/ }).click();
    await expect(page.getByRole('menuitem', { name: 'Open' })).toBeFocused();
    await expect(page).toHaveScreenshot(`overflow-open-${theme}.png`);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Delete the address', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await expect(page).toHaveScreenshot(`sheet-${theme}.png`);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Delete the address, while it runs' }).click();
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
    await expect(page).toHaveScreenshot(`sheet-busy-${theme}.png`);
  });
}

test('on a phone', async ({ page }) => {
  await openGallery(page, 'light', PHONE);
  // Only a table scrolls sideways, never the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(PHONE.width);

  await page.getByRole('button', { name: 'Filters (1)' }).click();
  for (const part of ['page', 'rows', 'filters', 'table']) {
    await expect(page.getByTestId(`design-${part}`)).toHaveScreenshot(`${part}-phone.png`);
  }
  await page.getByRole('button', { name: 'Delete the address', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await expect(page).toHaveScreenshot('sheet-phone.png');
});

test('with more contrast and with the colours of the system', async ({ page }) => {
  await openGallery(page, 'light');
  await forceStates(page);
  const parts = ['buttons', 'fields', 'segmented', 'toggles', 'rows', 'table'];
  await page.emulateMedia({ contrast: 'more' });
  for (const part of parts) {
    await expect(page.getByTestId(`design-${part}`)).toHaveScreenshot(`${part}-contrast.png`);
  }
  await page.emulateMedia({ contrast: null, forcedColors: 'active' });
  for (const part of parts) {
    await expect(page.getByTestId(`design-${part}`)).toHaveScreenshot(`${part}-forced-colors.png`);
  }
});
