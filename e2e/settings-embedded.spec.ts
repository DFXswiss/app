import {
  dangerZone,
  eachShot,
  installSettingsApi,
  openSettings,
  settingsUrl,
  type Device,
  type SettingsApi,
} from './helpers/settings-page';
import { expect, test, type FrameLocator, type Locator, type Page } from './visual/fixtures';

/**
 * Handbook baselines: the settings page (/settings) where it does not have the design of the standalone app
 * (DESIGN.md, "Where this design applies"): inside a frame, without a border, with `headless`, for an embedding site
 * with a return address and for the brand RealUnit. These pictures stay as they are while the page is rebuilt for the
 * standalone app.
 *
 * The session and every answer are synthetic (helpers/settings-page.ts).
 */

test.describe.configure({ mode: 'parallel' });

const SIZES: Record<Device, { width: number; height: number }> = {
  phone: { width: 390, height: 2000 },
  desktop: { width: 1280, height: 1700 },
};

/** The app in a frame of another page, as an embedding site shows it. */
async function openFramed(page: Page, device: Device, dark = false): Promise<{ api: SettingsApi; app: FrameLocator }> {
  const api = await installSettingsApi(page);
  await page.addInitScript((value) => localStorage.setItem('dfx.srv.darkMode', String(value)), dark);
  await page.setViewportSize(SIZES[device]);
  await page.goto('/?lang=en');
  await page.setContent(
    `<style>html,body{margin:0}</style><iframe title="embedded app" src="http://localhost:3001${settingsUrl()}" ` +
      `style="display:block;width:100%;height:${SIZES[device].height}px;border:0"></iframe>`,
  );
  const app = page.frameLocator('iframe[title="embedded app"]');
  await expect(dangerZone(app)).toBeVisible({ timeout: 30_000 });
  await expect(app.getByRole('checkbox')).toBeVisible();
  return { api, app };
}

/** An entry of the menu of a list row, which its three-dots button opens. */
async function openRowMenu(app: FrameLocator, title: string): Promise<(name: string) => Locator> {
  // a tag such as "ACTIVE" may follow the title
  await app
    .getByText(new RegExp(`^${title}`))
    .first()
    .locator('xpath=following::button[1]')
    .click();
  return (name) => app.getByRole('button', { name, exact: true });
}

async function shootFrame(page: Page, api: SettingsApi, app: FrameLocator, file: string): Promise<void> {
  await app
    .locator('img')
    .evaluateAll((images) => Promise.all(images.map((image) => (image as HTMLImageElement).decode())));
  await app.locator('html').evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(page.locator('iframe[title="embedded app"]')).toHaveScreenshot(file);
  // the shared fixture looks for the error overlay of the dev server only in top documents
  await expect(app.locator('#webpack-dev-server-client-overlay')).toHaveCount(0);
  expect(api.unexpected, 'calls the fixtures do not know').toEqual([]);
}

for (const device of ['phone', 'desktop'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`in a frame, ${device}, ${theme}`, async ({ page }) => {
      const { api, app } = await openFramed(page, device, theme === 'dark');
      await dangerZone(app).click();
      await expect(app.getByRole('link', { name: 'Open settings in their own tab' })).toBeVisible();
      await expect(app.getByRole('button', { name: 'Delete account' })).toHaveCount(0);
      await shootFrame(page, api, app, `frame-${device}-${theme}.png`);
    });
  }

  test(`in a frame, the menu of an address, ${device}`, async ({ page }) => {
    const { api, app } = await openFramed(page, device);
    const entry = await openRowMenu(app, 'Savings');
    await expect(entry('Rename')).toBeVisible();
    await expect(entry('Delete')).toHaveCount(0);
    await shootFrame(page, api, app, `frame-address-menu-${device}.png`);
  });

  test(`in a frame, adding a bank account, ${device}`, async ({ page }) => {
    const { api, app } = await openFramed(page, device);
    await app.getByRole('heading', { name: 'Your Bank Accounts' }).getByRole('button').click();
    await expect(app.getByPlaceholder('XX XXXX XXXX XXXX XXXX X')).toBeVisible();
    await shootFrame(page, api, app, `frame-add-bank-account-${device}.png`);
  });
}

const RENDERINGS = [
  { name: 'borderless', params: '&borderless=true' },
  { name: 'headless', params: '&headless=true' },
  { name: 'return-address', params: `&redirect-uri=${encodeURIComponent('dfxtaro://settings')}` },
  { name: 'realunit', params: '&wallet=RealUnit' },
];

for (const { name, params } of RENDERINGS) {
  test(`a page of its own, ${name}`, async ({ page }) => {
    const api = await openSettings(page, { params });
    await dangerZone(page).click();
    await expect(page.getByRole('button', { name: 'Delete account' })).toBeVisible();
    await eachShot(page, name, { themes: ['light'] }, (file) => expect(page).toHaveScreenshot(file));
    expect(api.unexpected, 'calls the fixtures do not know').toEqual([]);
  });
}
