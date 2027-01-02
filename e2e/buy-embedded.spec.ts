import {
  asWidget,
  buyUrl,
  confirmButton,
  eachShot,
  HEIGHTS,
  installBuyApi,
  openOffer,
  personalOffer,
  qrCodeTab,
  refused,
  setDevice,
  type BuyApi,
  type BuyOptions,
  type Device,
} from './helpers/buy-page';
import { openWalletBuy } from './helpers/wallet-buy-fixtures';
import { expect, test, type FrameLocator, type Page } from './visual/fixtures';

/**
 * Handbook baselines: the buy page where it does not have the design of the standalone app (DESIGN.md, "Where this
 * design applies"): in a frame, in the widget, without a border, with `headless`, for an embedding site with a return
 * address, for the brand RealUnit, and in the wallet (/wallet/buy) where the switch `walletBuyFlow` is off. These
 * pictures stay as they are while the page is rebuilt for the standalone app.
 *
 * The session and every answer are synthetic (helpers/buy-page.ts, helpers/wallet-buy-fixtures.ts).
 */

test.describe.configure({ mode: 'parallel' });

const DEVICES: Device[] = ['phone', 'desktop'];

/** The app in a frame of another page, as an embedding site shows it. */
async function openFramed(
  page: Page,
  device: Device,
  options: BuyOptions = {},
  dark = false,
): Promise<{ api: BuyApi; app: FrameLocator }> {
  const api = await installBuyApi(page, options);
  await page.addInitScript((value) => localStorage.setItem('dfx.srv.darkMode', String(value)), dark);
  await setDevice(page, device);
  await page.goto('/?lang=en');
  await page.setContent(
    `<style>html,body{margin:0}</style><iframe title="embedded app" src="http://localhost:3001${buyUrl(options)}" ` +
      `style="display:block;width:100%;height:${HEIGHTS.whole[device]}px;border:0"></iframe>`,
  );
  return { api, app: page.frameLocator('iframe[title="embedded app"]') };
}

async function shootFrame(page: Page, api: BuyApi, app: FrameLocator, file: string): Promise<void> {
  await page.mouse.move(0, 0);
  await app
    .locator('img')
    .evaluateAll((images) => Promise.all(images.map((image) => (image as HTMLImageElement).decode())));
  await app.locator('html').evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(page.locator('iframe[title="embedded app"]')).toHaveScreenshot(file);
  // the shared fixture looks for the error overlay of the dev server only in top documents
  await expect(app.locator('#webpack-dev-server-client-overlay')).toHaveCount(0);
  expect(api.unexpected, 'calls the fixtures do not know').toEqual([]);
}

for (const device of DEVICES) {
  for (const theme of ['light', 'dark'] as const) {
    test(`in a frame, ${device}, ${theme}`, async ({ page }) => {
      const { api, app } = await openFramed(page, device, {}, theme === 'dark');
      await expect(confirmButton(app)).toBeEnabled({ timeout: 30_000 });
      await shootFrame(page, api, app, `frame-${device}-${theme}.png`);
    });
  }

  test(`in a frame, the QR code, ${device}`, async ({ page }) => {
    const { api, app } = await openFramed(page, device);
    await expect(confirmButton(app)).toBeEnabled({ timeout: 30_000 });
    await qrCodeTab(app).click();
    await expect(app.getByText('QR-bill', { exact: true })).toBeVisible();
    await shootFrame(page, api, app, `frame-qr-code-${device}.png`);
  });

  test(`in a frame, a personal IBAN, ${device}`, async ({ page }) => {
    const options = { kycLevel: 50, personalIban: true, quote: personalOffer };
    const { api, app } = await openFramed(page, device, options);
    await expect(confirmButton(app)).toBeEnabled({ timeout: 30_000 });
    await expect(app.getByText('Bank Frick', { exact: true })).toBeVisible();
    await shootFrame(page, api, app, `frame-personal-iban-${device}.png`);
  });

  test(`in a frame, a verification first, ${device}`, async ({ page }) => {
    const { api, app } = await openFramed(page, device, { kycLevel: 0, quote: refused('KycRequired') });
    await expect(app.getByRole('button', { name: 'Complete KYC' })).toBeVisible({ timeout: 30_000 });
    await expect(app.getByText('CHF/ETH').first()).toBeVisible();
    await shootFrame(page, api, app, `frame-verification-${device}.png`);
  });

  test(`in a frame, an offer that could not be loaded, ${device}`, async ({ page }) => {
    const { api, app } = await openFramed(page, device, {
      quote: () => ({ status: 500, body: { statusCode: 500, message: 'Synthetic error of the API' } }),
    });
    await expect(app.getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 30_000 });
    await shootFrame(page, api, app, `frame-offer-failed-${device}.png`);
  });

  test(`in a frame, done, ${device}`, async ({ page }) => {
    const { api, app } = await openFramed(page, device);
    await expect(confirmButton(app)).toBeEnabled({ timeout: 30_000 });
    await confirmButton(app).click();
    await expect(app.getByText(/^Nice! You are all set!/)).toBeVisible();
    await shootFrame(page, api, app, `frame-done-${device}.png`);
  });
}

const RENDERINGS = [
  { name: 'borderless', params: '&borderless=true' },
  { name: 'headless', params: '&headless=true' },
  { name: 'return-address', params: `&redirect-uri=${encodeURIComponent('dfxtaro://buy')}` },
  { name: 'realunit', params: '&wallet=RealUnit' },
];

async function shootPage(page: Page, api: BuyApi, name: string): Promise<void> {
  await expect(page.locator('[data-dfx-wallet="standalone"]')).toHaveCount(0);
  await eachShot(page, name, { themes: ['light'] }, (file) => expect(page).toHaveScreenshot(file));
  expect(api.unexpected, 'calls the fixtures do not know').toEqual([]);
}

for (const { name, params } of RENDERINGS) {
  test(`a page of its own, ${name}`, async ({ page }) => {
    const api = await openOffer(page, { params });
    await shootPage(page, api, name);
  });
}

test('the widget', async ({ page }) => {
  const changed = await asWidget(page);
  const api = await openOffer(page);
  expect(changed(), 'marks of the widget in the bundle').toBe(1);
  await shootPage(page, api, 'widget');
});

for (const device of DEVICES) {
  test(`the wallet without its own purchase, ${device}`, async ({ page }) => {
    // as in production: walletBuyFlowOn of src/config/feature-flags.ts
    await page.addInitScript(() => {
      (window as unknown as { __dfxWalletBuyFlowOff?: boolean }).__dfxWalletBuyFlowOff = true;
    });
    await setDevice(page, device);
    const unexpected = await openWalletBuy(page, 'ok', { form: false, kycLevel: 30 });
    await expect(confirmButton(page)).toBeEnabled({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await expect(page).toHaveScreenshot(`wallet-${device}.png`);
    expect(unexpected).toEqual([]);
  });
}
