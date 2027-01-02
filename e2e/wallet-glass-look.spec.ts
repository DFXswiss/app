import jsQR from 'jsqr';
import { expect, test, type Locator, type Page } from './visual/fixtures';
import { darkEdges, expectSystemEdge, outlines } from './helpers/glass-look';
import {
  DESK_CONFIG,
  fulfillJson,
  openDesk,
  openHistory,
  registerThroughGuidance,
  SEND_DESTINATION,
} from './helpers/passkey-wallet';
import {
  TO_REVIEW,
  chooseDeskAction,
  enterSendAddress,
  openCameraFixture,
  openSelection,
  openSendForm,
} from './helpers/passkey-spec';
import { readRepeats } from './helpers/read-repeats';
import { openWalletBuy } from './helpers/wallet-buy-fixtures';
import { openWalletSell, SELL_PAYABLE } from './helpers/wallet-sell-fixtures';
import { goTo, installDfx, WALLET_WALKS, walkBackButtons } from './helpers/wallet-walk';

/**
 * The glass design of the wallet (switch walletGlassDesign, on in test.json, which this gate builds with), measured in
 * the browser: with the effect off no surface has a dark line around it and everything keeps its place, where more
 * contrast is asked for the surfaces are outlined (with a picture of Buy each), the pages of Buy and Sell have the
 * measures of the design, their QR codes can be read, and the sliding selection keeps its times. Every API answer is a
 * fixture. The other pictures of these pages are the baselines of the wallet's own specs.
 */
test.describe.configure({ mode: 'parallel', timeout: 120_000 });
test.use({ viewport: { width: 390, height: 844 } });

const INK = 'rgb(0, 0, 0)';
// Labels and every other secondary text have one gray.
const SECONDARY = 'rgb(86, 98, 120)';
const LABEL = SECONDARY;
const DANGER = 'rgb(146, 51, 78)';
const WHITE = 'rgb(255, 255, 255)';
const GROUND = 'rgb(242, 242, 247)';
const CLEAR = 'rgba(0, 0, 0, 0)';

const effectOff = (page: Page) => page.addInitScript(() => localStorage.setItem('dfx.wallet.glass', 'off'));

// The class the layout sets on the app and the body when the effect is off (layout.tsx).
const showOff = (page: Page, off: boolean) =>
  page.evaluate((next) => {
    for (const element of [document.getElementById('app-root'), document.body]) {
      element?.classList.toggle('dfx-wallet-opaque', next);
    }
  }, off);

// Place, size, corners and text of every element, to compare the two looks.
const layout = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('#app-root *, [role="dialog"] *'))
      .filter((element) => !element.closest('svg, [data-glass-filters]'))
      .map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        const { borderRadius, fontSize, fontWeight, color } = getComputedStyle(element);
        return `${element.tagName} ${[x, y, width, height].map(Math.round).join(' ')} ${borderRadius} ${fontSize} ${fontWeight} ${color}`;
      }),
  );

// The layout once nothing moves any more: the fonts are there (a title gets wider with its own), and a chat has scrolled
// to its last message. One equal reading is not enough: a chat can start to scroll after it.
async function layoutAtRest(page: Page): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  let last = await layout(page);
  let equal = 0;
  await expect(async () => {
    const before = last;
    last = await layout(page);
    equal = last.join('\n') === before.join('\n') ? equal + 1 : 0;
    expect(equal).toBeGreaterThanOrEqual(3);
  }).toPass({ intervals: [100] });
  return last;
}

test.describe('with the glass effect off', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  for (const [name, walk] of Object.entries(WALLET_WALKS)) {
    test(`no surface has a dark edge: ${name}`, async ({ page }) => {
      await effectOff(page);
      await walk(page, async (step) => {
        await expect(page.locator('#app-root')).toHaveClass(/dfx-wallet-opaque/);
        expect.soft(await darkEdges(page), `${step}: surfaces with a dark edge`).toEqual([]);
        const off = await layoutAtRest(page);
        await showOff(page, false);
        expect
          .soft(await layoutAtRest(page), `${step}: the same places, sizes, corners and texts as with it on`)
          .toEqual(off);
        await showOff(page, true);
      });
    });
  }

  test('the focus ring stays', async ({ page }) => {
    await effectOff(page);
    await openDesk(page, 'unlocked', true);
    await registerThroughGuidance(page);
    const settings = page.getByRole('button', { name: 'Settings' });
    await settings.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(settings).toBeFocused();
    await expect(settings).not.toHaveCSS('outline-style', 'none');
    expect(parseFloat(await settings.evaluate((element) => getComputedStyle(element).outlineWidth))).toBeGreaterThan(1);
  });
});

// The ring belongs to the keyboard: a click or a tap on the switch must not draw a line around its row. Each browser has
// its own rule for when a pressed control shows its focus, so both engines are asked. The image of the gate has both.
for (const engine of ['chromium', 'webkit'] as const) {
  test(`a click or a tap on the switch leaves no line around its row in ${engine}`, async ({ playwright, baseURL }) => {
    const browser = await playwright[engine].launch();
    try {
      const context = await browser.newContext({
        baseURL,
        hasTouch: true,
        locale: 'en-US',
        reducedMotion: 'reduce',
        viewport: { width: 390, height: 844 },
      });
      // This browser has not the proxy of the gate: what no fixture answers ends here instead.
      await context.route(
        (url) => url.hostname !== 'localhost',
        (route) => route.abort(),
      );
      // The API of the gate is port 9, which WebKit refuses before a fixture can answer: here it is a port it asks for.
      await context.addInitScript(() => {
        const ask = window.fetch.bind(window);
        window.fetch = (input, init) =>
          ask(typeof input === 'string' ? input.replace('http://127.0.0.1:9/', 'http://127.0.0.1:3999/') : input, init);
      });
      const page = await context.newPage();
      await openDesk(page, 'unlocked', true);
      await registerThroughGuidance(page);
      await page.getByRole('button', { name: 'Settings' }).click();
      await page.getByRole('button', { name: 'Display', exact: true }).click();
      const effect = page.getByRole('group', { name: 'Glass effect' });
      const off = effect.getByRole('button', { name: 'Off' });
      const on = effect.getByRole('button', { name: 'On' });
      await expect(on).toHaveAttribute('aria-pressed', 'true');
      await off.click();
      await expect(off).toHaveAttribute('aria-pressed', 'true');
      await expect(off).toHaveCSS('outline-style', 'none');
      await on.tap();
      await expect(on).toHaveAttribute('aria-pressed', 'true');
      await expect(on).toHaveCSS('outline-style', 'none');
      await off.tap();
      await expect(off).toHaveAttribute('aria-pressed', 'true');
      await expect(off).toHaveCSS('outline-style', 'none');
      // With the keyboard the ring is there.
      await off.blur();
      await page.keyboard.press('Tab');
      await off.focus();
      await expect(off).not.toHaveCSS('outline-style', 'none');
    } finally {
      await browser.close();
    }
  });
}

test.describe('where more contrast is asked for', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  for (const [name, media] of [
    ['more contrast', { contrast: 'more' }],
    ['forced colours', { forcedColors: 'active' }],
  ] as const) {
    test(`the surfaces are outlined with ${name}`, async ({ page }) => {
      await page.emulateMedia(media);
      await openWalletBuy(page, 'ok');
      await expect(page.getByTestId('wallet-buy-primary')).toBeEnabled({ timeout: 30_000 });
      const trade = ['.wtk-card', '.wtk-ratebox', '.wtk-seg', '[data-glass="back"]'];
      expect(await outlines(page, trade)).toEqual(trade.map((selector) => `${selector} 1px solid`));
      // Forced colours take the blue of the main button away, so it has an edge of its own.
      if (name === 'forced colours') await expectSystemEdge(page.getByTestId('wallet-buy-primary'));
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`wallet-glass-${name.replace(' ', '-')}-buy.png`);
      await page.getByTestId('wallet-buy-primary').click();
      const transfer = ['.wtk-list', '.wtk-list.wtk-recipient'];
      await expect(page.getByTestId('wallet-buy-recipient-list')).toBeVisible();
      expect(await outlines(page, transfer)).toEqual(transfer.map((selector) => `${selector} 1px solid`));
      await page.getByRole('button', { name: 'QR Code' }).click();
      await expect(page.locator('.wtk-qr-square')).toBeVisible();
      expect(await outlines(page, ['.wtk-qr-square'])).toEqual(['.wtk-qr-square 1px solid']);
      await page.getByRole('button', { name: 'Back' }).click();
      await expect(page.getByTestId('wallet-buy-primary')).toBeVisible();
      await page.getByRole('button', { name: 'Back' }).click();
      // The purchase belongs to the selection behind Receive, so its way back leads there first.
      await expect(page).toHaveURL(/\/wallet\/receive\/choice$/);
      await page.getByRole('button', { name: 'Back' }).click();
      const home = ['.passkey-history-card', 'header [role="group"].auto-cols-fr'];
      await openHistory(page);
      await expect(page.locator(home[0])).toBeVisible();
      expect(await outlines(page, home)).toEqual(home.map((selector) => `${selector} 1px solid`));
      await page.getByRole('button', { name: 'Settings' }).click();
      const sheet = [
        '[role="dialog"] [data-glass="segment"], [aria-labelledby="passkey-settings-currency"]',
        '.passkey-settings-signout',
      ];
      await page.getByRole('button', { name: 'Display', exact: true }).click();
      await expect(page.getByRole('group', { name: 'Currency' })).toBeVisible();
      expect(await outlines(page, sheet)).toEqual(sheet.map((selector) => `${selector} 1px solid`));
    });

    // The surfaces of further views: walk, step of the walk, selectors.
    const back = '[data-glass="back"]';
    for (const [walk, steps] of Object.entries<Record<string, string[]>>({
      'the sign-in': { 'new wallet': ['.dfx-wallet-auth'] },
      'the settings, the recovery words and Block passkey': {
        'recovery words': ['[data-testid="passkey-recovery-warnings"]', back],
        'recovery words covered': ['.passkey-words-cover'],
        'recovery words shown': ['.passkey-word'],
        'open in another app': ['[data-testid="passkey-exit-steps"]', '[data-testid="passkey-exit-steps"] + *', back],
        'Block passkey': ['label:has(input[type="checkbox"])', '.passkey-step-button', back],
      },
      'the wallets': { wallets: ['ul[aria-label="Wallets"]', back] },
      'the hardware wallets': {
        'address of a device account': ['.passkey-row-card:has([data-hardware-account])', back],
      },
    })) {
      test(`the surfaces are outlined with ${name}: ${walk}`, async ({ page }) => {
        await page.emulateMedia(media);
        const seen: string[] = [];
        await WALLET_WALKS[walk](page, async (step) => {
          if (!(step in steps)) return;
          seen.push(step);
          expect
            .soft(await outlines(page, steps[step]), step)
            .toEqual(steps[step].map((selector) => `${selector} 1px solid`));
        });
        expect(seen).toEqual(Object.keys(steps));
      });
    }
  }
});

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`no box: ${String(locator)}`);
  return box;
}

async function expectText(locator: Locator, size: number, weight: number, color: string): Promise<void> {
  await expect(locator).toHaveCSS('font-size', `${size}px`);
  await expect(locator).toHaveCSS('font-weight', String(weight));
  await expect(locator).toHaveCSS('color', color);
}

// The fill of a glass control lies on a layer of its own below its text.
const fillOf = (control: Locator) =>
  control.evaluate((element) => {
    const { backgroundColor, backgroundImage } = getComputedStyle(element, '::after');
    return { color: backgroundColor, image: backgroundImage };
  });

async function expectCard(locator: Locator, corners = '26px'): Promise<void> {
  await expect(locator).toHaveCSS('background-color', WHITE);
  await expect(locator).toHaveCSS('border-radius', corners);
  await expect(locator).toHaveCSS('outline-style', 'none');
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const [width, color] = await locator.evaluate((element, name) => {
      const style = getComputedStyle(element);
      return [style.getPropertyValue(`border-${name}-width`), style.getPropertyValue(`border-${name}-color`)];
    }, side);
    if (width !== '0px') expect(color).toBe(CLEAR);
  }
  const { x, width } = await boxOf(locator);
  expect([x, width]).toEqual([16, 358]);
}

async function expectFrame(page: Page): Promise<void> {
  expect(await boxOf(page.locator('[data-glass="back"]'))).toEqual({ x: 16, y: 12, width: 44, height: 44 });
  const title = page.getByRole('heading', { level: 1 });
  await expectText(title, 20, 700, INK);
  await expect(title).toHaveCSS('line-height', '26px');
  const main = page.locator('.wtk-actions .wtk-primary');
  const { x, y, width, height } = await boxOf(main);
  expect([x, width, height, Math.round(844 - y - height)]).toEqual([16, 358, 52, 16]);
  expect(parseFloat(await main.evaluate((element) => getComputedStyle(element).borderRadius))).toBeGreaterThanOrEqual(
    26,
  );
  await expect(main).toHaveCSS('font-size', '17px');
  await expect(main).toHaveCSS('font-weight', '600');
}

test.describe('Buy and Sell in the glass design', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('the amount of a purchase', async ({ page }) => {
    await openWalletBuy(page, 'ok');
    const main = page.getByTestId('wallet-buy-primary');
    await expect(main).toBeEnabled({ timeout: 30_000 });
    await expectFrame(page);
    await expect(main).toHaveCSS('color', WHITE);
    expect((await fillOf(main)).image).toContain('linear-gradient(rgb(30, 110, 247), rgb(11, 87, 207))');
    const cards = page.locator('.wtk-card');
    await expect(cards).toHaveCount(2);
    await expectCard(cards.nth(0));
    await expectCard(cards.nth(1));
    const [first, second] = [await boxOf(cards.nth(0)), await boxOf(cards.nth(1))];
    expect(Math.round(second.y - first.y - first.height)).toBe(8);
    await expectText(cards.nth(0).locator('.wtk-card-label').first(), 14, 600, LABEL);
    await expectText(page.locator('.wtk-amount').first(), 36, 700, INK);
    await expectText(cards.nth(1).locator('.wtk-unit').first(), 20, 700, INK);
    // The arrow sits in a round notch of the ground at the seam.
    const arrow = page.locator('.wtk-arrow');
    await expect(arrow).toHaveCSS('box-shadow', new RegExp(`${GROUND.replace(/[()]/g, '\\$&')} 0px 0px 0px 4px`));
    const seam = await boxOf(arrow);
    expect(Math.abs(seam.y + seam.height / 2 - (first.y + first.height + 4))).toBeLessThanOrEqual(1);
    const currency = page.locator('.wtk-seg').first();
    expect((await boxOf(currency)).height).toBe(36);
    await expect(currency.getByRole('button', { name: 'CHF' })).toHaveCSS('font-weight', '600');
    await expect(currency.getByRole('button', { name: 'EUR' })).toHaveCSS('font-weight', '400');
    await expect(currency.getByRole('button', { name: 'EUR' })).toHaveCSS('font-size', '14px');
    await expectCard(page.locator('.wtk-ratebox'));
    await page.locator('.wtk-rate').click();
    await expect(page.locator('.wtk-ratebox').getByTestId('wallet-trade-fees')).toBeVisible();
    await expectCard(page.locator('.wtk-ratebox'));
  });

  test('a purchase below the minimum: a note beside the label, the main button leads to the field', async ({
    page,
  }) => {
    await openWalletBuy(page, 'min');
    const amount = page.getByRole('textbox', { name: 'You spend' });
    await amount.fill('5');
    await expect(page.locator('#wallet-buy-amount-note')).toHaveText('At least 10.00 CHF', { timeout: 30_000 });
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expectFrame(page);
    await page.getByTestId('wallet-buy-primary').click();
    await expect(amount).toBeFocused();
    await expect(page.getByTestId('wallet-buy-transfer')).toHaveCount(0);
  });

  test('a purchase that waits for its offer: the main button is off', async ({ page }) => {
    await openWalletBuy(page, 'loading');
    const main = page.getByTestId('wallet-buy-primary');
    await expect(main).toBeDisabled();
    // The disabled main button of the other glass pages, whose text keeps a contrast of 4.5:1.
    const fill = await fillOf(main);
    expect(fill.color).toBe('rgb(227, 227, 233)');
    expect(fill.image).not.toContain('linear-gradient');
    await expect(main).toHaveCSS('color', SECONDARY);
  });

  for (const currency of ['CHF', 'EUR']) {
    test(`the transfer of a purchase in ${currency} and its QR code, which can be read`, async ({ page }) => {
      await openWalletBuy(page, 'ok');
      const main = page.locator('.wtk-actions .wtk-primary');
      await expect(main).toBeEnabled({ timeout: 30_000 });
      if (currency === 'EUR') {
        await page.getByRole('button', { name: 'EUR', exact: true }).click();
        await expect(page.getByTestId('wallet-trade-rate')).toHaveText('1 BTC = 92 150.00 EUR', { timeout: 30_000 });
      }
      await main.click();
      await expect(page.getByTestId('wallet-buy-details')).toBeVisible();
      await expectFrame(page);
      // The payment and the recipient are two cards.
      await expectCard(page.getByTestId('wallet-buy-details'));
      await expectCard(page.getByTestId('wallet-buy-recipient-list'));
      const copy = page.getByTestId('wallet-buy-details').getByRole('button').first();
      const { width, height } = await boxOf(copy);
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
      const icon = await boxOf(copy.locator('svg'));
      expect(icon.width).toBe(icon.height);

      await page.getByRole('button', { name: 'QR Code' }).click();
      const tile = page.locator('.wtk-qr-square');
      await expect(tile).toHaveCSS('background-color', WHITE);
      await expect(tile).toHaveCSS('border-radius', '16px');
      const square = await boxOf(tile);
      expect(Math.abs(square.x + square.width / 2 - 195)).toBeLessThanOrEqual(1);
      expect(Math.abs(square.width - square.height)).toBeLessThanOrEqual(1);
      const code = await readQr(page, tile);
      expect(code?.split('\n')[0].trim()).toBe(currency === 'CHF' ? 'SPC' : 'BCD');
      expect(code).toContain(currency);
    });
  }

  test('the amount, the review and the end of a sale', async ({ page }) => {
    await openWalletSell(page, 'ok');
    await page.getByRole('textbox', { name: 'You sell' }).fill(SELL_PAYABLE);
    const main = page.locator('.wtk-actions .wtk-primary');
    await expect(main).toBeEnabled({ timeout: 30_000 });
    await expectFrame(page);
    await expectCard(page.locator('.wtk-card').first());
    const account = page.locator('.wsf-account');
    await expectCard(account);
    expect((await boxOf(account)).height).toBe(60);
    await main.click();
    await expect(page.getByTestId('wallet-sell-review')).toBeVisible();
    await expectFrame(page);
    await expectCard(page.locator('.wtk-list').first());
  });
});

// What a phone's camera reads from the picture of the page.
async function readQr(page: Page, tile: Locator): Promise<string | undefined> {
  const picture = (await tile.screenshot()).toString('base64');
  const { pixels, width, height } = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.drawImage(image, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, image.width, image.height);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { pixels: btoa(binary), width: image.width, height: image.height };
  }, picture);
  return jsQR(new Uint8ClampedArray(Buffer.from(pixels, 'base64')), width, height)?.data;
}

test.describe('the way back', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  for (const { width, height, top, left } of [
    { width: 1280, height: 720, top: 24, left: undefined },
    { width: 390, height: 844, top: 12, left: 16 },
  ]) {
    test(`Back stands at the same place on every page at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const found: Record<string, { left: number; top: number }> = {};
      await walkBackButtons(page, async (path) => {
        await layoutAtRest(page);
        const { x, y } = await boxOf(page.locator('[data-glass="back"]'));
        found[path] = { left: Math.round(x), top: Math.round(y) };
      });
      const paths = Object.keys(found);
      expect(paths).toHaveLength(5);
      const place = { left: left ?? found[paths[0]].left, top };
      expect(found).toEqual(Object.fromEntries(paths.map((path) => [path, place])));
    });
  }
});

test.describe('Fields and quiet buttons', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('fields have no line at rest, and a red one for a refused value', async ({ page }) => {
    await openCameraFixture(page);
    await openDesk(page, 'unlocked', true, { prepare: true });
    await registerThroughGuidance(page);
    const form = await openSendForm(page);
    const field = form.getByRole('textbox', { name: 'Bitcoin address' });
    // Inside a white card a field has the colour of the ground.
    await expect(field).toHaveCSS('background-color', GROUND);
    await expect(field).toHaveCSS('border-top-color', CLEAR);
    await expect(field).toHaveCSS('border-radius', '12px');
    expect((await boxOf(field)).height).toBe(52);
    // An address of another Bitcoin network is refused.
    await enterSendAddress(form, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveCSS('border-top-color', 'rgb(174, 68, 95)');
    await enterSendAddress(form, SEND_DESTINATION);

    const everything = form.getByRole('button', { name: 'Send everything' });
    // The gray glass of every button beside a blue one, with its edge.
    await expect(everything).toHaveCSS('background-color', 'rgba(118, 118, 128, 0.12)');
    await expect(everything).toHaveCSS('background-image', /linear-gradient/);
    await expect(everything).toHaveCSS('box-shadow', /inset/);
    await expectText(everything, 14, 600, INK);
    expect((await boxOf(everything)).height).toBeGreaterThanOrEqual(44);
    await expect(form.getByRole('button', { name: TO_REVIEW })).toHaveCSS('font-weight', '600');
  });

  test('fields have an edge where more contrast is asked for', async ({ page }) => {
    await page.emulateMedia({ contrast: 'more' });
    await openCameraFixture(page);
    await openDesk(page, 'unlocked', true, { prepare: true });
    await registerThroughGuidance(page);
    const form = await openSendForm(page);
    const field = form.getByRole('textbox', { name: 'Bitcoin address' });
    await expect(field).toHaveCSS('border-top-width', '1px');
    await expect(field).toHaveCSS('border-top-color', INK);
    expect(await outlines(page, ['.passkey-send-small'])).toEqual(['.passkey-send-small 1px solid']);
    await enterSendAddress(form, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
    await expect(field).toHaveCSS('border-top-color', 'rgb(174, 68, 95)');
    await enterSendAddress(form, SEND_DESTINATION);
  });

  test('the amount of Receive shows its focus, and an edge where more contrast is asked for', async ({ page }) => {
    await openDesk(page, 'unlocked', true);
    await registerThroughGuidance(page);
    await chooseDeskAction(page, 'Receive');
    await page.getByRole('button', { name: 'Set an amount', exact: true }).click();
    const line = page.locator('.passkey-receive-form-amount');
    await expect(line).toHaveCSS('box-shadow', 'none');
    await page.getByRole('textbox', { name: 'Amount', exact: true }).focus();
    await expect(line).toHaveCSS('box-shadow', /0px -2px 0px 0px inset/);
    expect(await outlines(page, ['.passkey-receive-form-amount'])).toEqual(['.passkey-receive-form-amount none']);
    await page.emulateMedia({ contrast: 'more' });
    await expect(line).toHaveCSS('outline-style', 'solid');
  });

  test('more contrast outlines the surfaces also with the glass effect switched on', async ({ page }) => {
    await page.emulateMedia({ contrast: 'more' });
    await page.addInitScript(() => localStorage.setItem('dfx.wallet.glass', 'on'));
    await openDesk(page, 'unlocked', true);
    await registerThroughGuidance(page);
    await expect(page.locator('#app-root')).not.toHaveClass(/dfx-wallet-opaque/);
    await chooseDeskAction(page, 'Receive');
    const surfaces = ['.passkey-receive-card', '.passkey-receive-amount', '[data-glass="back"]'];
    await expect(page.locator(surfaces[0])).toBeVisible();
    expect(await outlines(page, surfaces)).toEqual(surfaces.map((selector) => `${selector} 1px solid`));
  });

  test('the focus ring of a row in the selection of Send stays inside its card', async ({ page }) => {
    await openDesk(page, 'unlocked', true);
    await registerThroughGuidance(page);
    const send = await openSelection(page, 'Send');
    await send.getByRole('button', { name: /^Sell / }).focus();
    await page.keyboard.press('Shift+Tab');
    const row = send.getByRole('button', { name: /^Send Enter/ });
    await expect(row).toBeFocused();
    // The card cuts off what lies outside its rows.
    await expect(row).toHaveCSS('outline-style', 'solid');
    await expect(row).toHaveCSS('outline-offset', '-2px');
  });

  test('the texts and secondary buttons of a sheet look like those of a page', async ({ page }) => {
    let seen = false;
    await WALLET_WALKS['the wallets'](page, async (step) => {
      if (step !== 'wallet') return;
      seen = true;
      await expect(page.getByText('This wallet only shows its coins.', { exact: false })).toHaveCSS('color', SECONDARY);
      await expect(page.getByRole('button', { name: 'Rename wallet' })).toHaveCSS('font-weight', '600');
    });
    expect(seen).toBe(true);
  });
});

// A red notice has a red heading and explains itself in black, like every other text of the wallet.
test.describe('the red notices', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  const HEADING = 'DFX could not be reached';
  const HINT = 'Your wallet is fine. Try again in a moment.';

  async function expectNotice(page: Page, notice: Locator, hint = HINT, heading: string | null = HEADING) {
    await expect(notice).toBeVisible({ timeout: 30_000 });
    for (const size of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(size);
      if (heading) {
        await expect(notice.getByText(heading, { exact: true }), `heading at ${size.width}`).toHaveCSS('color', DANGER);
      }
      await expect(notice.getByText(hint, { exact: true }), `text at ${size.width}`).toHaveCSS('color', INK);
    }
  }

  // The sign-in fails every time. What this returns passes the waits of its repeated read with the page's clock
  // (read-repeats.ts), until the notice shows.
  const failSignIn = async (page: Page) => {
    await page.route('**/v1/auth/signMessage*', (route) =>
      fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503),
    );
    return readRepeats(page, '/v1/auth/signMessage');
  };

  async function openHome(page: Page): Promise<void> {
    await openDesk(page, 'unlocked', true);
    await registerThroughGuidance(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  }

  test('a failed DFX sign-in on the selection of Send', async ({ page }) => {
    await openHome(page);
    const passRepeats = await failSignIn(page);
    const send = await openSelection(page, 'Send');
    await send.getByRole('button', { name: /^Sell / }).click();
    await passRepeats(send.getByRole('alert'));
    await expectNotice(page, send.getByRole('alert'));
  });

  test('a failed DFX sign-in on Buy', async ({ page }) => {
    await openWalletBuy(page, 'signin-failed', { form: false });
    await expectNotice(page, page.getByTestId('passkey-trade-dfx').getByRole('alert'));
  });

  test('a failed DFX sign-in on Sell', async ({ page }) => {
    await openWalletSell(page, 'signinFailed');
    await expectNotice(page, page.getByTestId('passkey-trade-dfx').getByRole('alert'));
  });

  test('a failed DFX sign-in on the page of the identity check', async ({ page }) => {
    await openHome(page);
    const passRepeats = await failSignIn(page);
    await goTo(page, '/wallet/kyc?return=buy');
    await passRepeats(page.getByTestId('passkey-trade-dfx').getByRole('alert'));
    await expectNotice(page, page.getByTestId('passkey-trade-dfx').getByRole('alert'));
  });

  // This notice has no heading.
  test('a wallet that could not be loaded on Buy', async ({ page }) => {
    await openWalletBuy(page, 'config-failed', { form: false });
    const notice = page.getByTestId('passkey-config-failed').getByRole('alert');
    await expectNotice(page, notice, 'This wallet could not be loaded. Please try again.', null);
  });

  test('the code of the send pages that did not load', async ({ page }) => {
    await page.route(/passkey-send-glass[^/]*\.js$/, (route) => route.abort());
    await openHome(page);
    const send = await openSelection(page, 'Send');
    await send.getByRole('button', { name: /^Send Enter/ }).click();
    await expectNotice(page, page.getByTestId('passkey-send-code-failed').getByRole('alert'));
  });

  test('a scanned code that is refused, on the page of the camera', async ({ page }) => {
    await openCameraFixture(page);
    // The camera reads one code, once: the page starts it again after the refusal.
    await page.addInitScript(() => {
      type Detector = { prototype: { detect: () => Promise<{ rawValue: string }[]> } };
      let codes = [{ rawValue: 'hello' }];
      (window as unknown as { BarcodeDetector: Detector }).BarcodeDetector.prototype.detect = () => {
        const found = codes;
        codes = [];
        return Promise.resolve(found);
      };
    });
    const hint = 'This is neither a Bitcoin address nor a Lightning invoice.';
    await openDesk(page, 'unlocked', true, {
      config: { ...DESK_CONFIG, features: { ...DESK_CONFIG.features, destinationCheck: true } },
      destination: {
        statusCode: 400,
        code: 'DestinationUnrecognized',
        message: 'DestinationUnrecognized',
        userMessage: hint,
        retryable: false,
      },
    });
    await registerThroughGuidance(page);
    await chooseDeskAction(page, 'Send');
    const notice = page.locator('.passkey-camera-surface').getByTestId('passkey-send-destination-error');
    await expectNotice(page, notice, hint, 'This destination cannot be used');
  });

  test('recommendations that did not load', async ({ page }) => {
    await openHome(page);
    await installDfx(page);
    await page.route('**/v2/user/ref', (route) =>
      fulfillJson(route, { statusCode: 500, message: 'Internal server error' }, 500),
    );
    await goTo(page, '/wallet/referral');
    await expectNotice(page, page.getByTestId('wallet-referral-failed').getByRole('alert'));
  });
});

test.describe('the sliding selection', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  // The centre of the lens (or of the pill with the effect off) and of the two options, in px of the page.
  const places = (page: Page) =>
    page.getByRole('group', { name: 'Currency' }).evaluate((group) => {
      const center = (element: Element | null) => {
        const box = element?.getBoundingClientRect();
        return box ? Math.round(box.x + box.width / 2) : null;
      };
      const [chf, eur] = Array.from(group.querySelectorAll('button'));
      return {
        moving: center(group.querySelector('[data-glass-lens-layer="clip"], [data-glass-lens-layer="pill"]')),
        chf: center(chf) as number,
        eur: center(eur) as number,
      };
    });

  async function openCurrency(page: Page): Promise<Locator> {
    await page.clock.install();
    await openDesk(page, 'unlocked', true);
    await registerThroughGuidance(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Display', exact: true }).click();
    const group = page.getByRole('group', { name: 'Currency' });
    await expect(group).toBeVisible();
    await page.clock.runFor(1000);
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);
    return group;
  }

  test('the lens lifts at the old option, travels, and rests 530ms after the choice', async ({ page }) => {
    const group = await openCurrency(page);
    const euro = group.getByRole('button', { name: 'EUR' });
    await euro.hover();
    await page.mouse.down();
    await expect(group).toHaveAttribute('data-glass-lifted', '');
    await page.clock.runFor(100);
    const lifted = await places(page);
    // The bar holds the wider lens inside, so its centre may stand a few px off the option's.
    expect(Math.abs((lifted.moving as number) - lifted.chf)).toBeLessThanOrEqual(14);
    await page.mouse.up();
    await expect(euro).toHaveAttribute('aria-pressed', 'true');
    await page.clock.runFor(64);
    const travelling = await places(page);
    expect(travelling.moving).toBeGreaterThan(travelling.chf + 20);
    expect(travelling.moving).toBeLessThan(travelling.eur - 5);
    await page.clock.runFor(144);
    expect(Math.abs(((await places(page)).moving as number) - travelling.eur)).toBeLessThanOrEqual(4);
    await expect(group).not.toHaveAttribute('data-glass-landing');
    await page.clock.runFor(256);
    await expect(group).toHaveAttribute('data-glass-landing', '');
    await expect(group).toHaveAttribute('data-glass-lifted', '');
    await page.clock.runFor(100);
    await expect(group).not.toHaveAttribute('data-glass-lifted');
    expect((await places(page)).moving).toBeNull();
  });

  // Such a selector makes the browser restyle the whole page whenever an element is added or removed anywhere, as the lens
  // is on every press: a frame of 50ms and more on a slow phone.
  test('no style asks for a bare tag below a :has()', async ({ page }) => {
    await openCurrency(page);
    const found = await page.evaluate(() => {
      const wrong: string[] = [];
      // main stands once on a page. Every other element here can stand on it many times.
      const tag = /[\s>+~(,](a|button|div|h[1-6]|header|img|input|li|p|section|span|svg|ul|video)(:[\w-]+)*\s*([,)]|$)/;
      const split = (selector: string) => {
        const parts = [''];
        let depth = 0;
        for (const char of selector) {
          depth += Number(char === '(') - Number(char === ')');
          if (char === ',' && depth === 0) parts.push('');
          else parts[parts.length - 1] += char;
        }
        return parts;
      };
      const afterHas = (selector: string) => {
        // The text after the first :has(), without what later :has() and :not() hold.
        let rest = '';
        let depth = 0;
        let skipped = 0;
        let found = false;
        for (let index = 0; index < selector.length; index++) {
          if (!skipped && /^:(has|not)\($/.test(selector.slice(index, index + 5))) {
            found = found || selector.startsWith(':has(', index);
            skipped = depth + 1;
          }
          depth += Number(selector[index] === '(') - Number(selector[index] === ')');
          if (found && !skipped) rest += selector[index];
          if (skipped && selector[index] === ')' && depth < skipped) skipped = 0;
        }
        return rest;
      };
      const walk = (rules: CSSRuleList, parents: string[]) => {
        for (const rule of Array.from(rules)) {
          let selectors = parents;
          if (rule instanceof CSSStyleRule) {
            const own = split(rule.selectorText);
            selectors = parents.length
              ? parents.flatMap((parent) =>
                  own.map((part) => (part.includes('&') ? part.replaceAll('&', parent) : `${parent} ${part}`)),
                )
              : own;
            wrong.push(...selectors.filter((selector) => tag.test(afterHas(selector))));
          }
          const inner = (rule as CSSGroupingRule).cssRules;
          if (inner) walk(inner, selectors);
        }
      };
      for (const sheet of Array.from(document.styleSheets)) walk(sheet.cssRules, []);
      return wrong;
    });
    expect(found).toEqual([]);
  });

  test('with the effect off the pill slides to the new option instead of jumping', async ({ page }) => {
    await effectOff(page);
    const group = await openCurrency(page);
    await group.getByRole('button', { name: 'EUR' }).click();
    await expect(group).toHaveAttribute('data-glass-sliding', '');
    await page.clock.runFor(64);
    const travelling = await places(page);
    expect(travelling.moving).toBeGreaterThan(travelling.chf + 10);
    expect(travelling.moving).toBeLessThan(travelling.eur - 5);
    await expect(group.locator('[data-glass-lens-layer]')).toHaveCount(1);
    await expect(group.locator('[data-glass-lens-layer]')).toHaveCSS('background-color', WHITE);
    // 250ms to the new option and 80ms on it.
    await page.clock.runFor(288);
    await expect(group).not.toHaveAttribute('data-glass-sliding');
  });

  test('with reduced motion the pill changes at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const group = await openCurrency(page);
    const euro = group.getByRole('button', { name: 'EUR' });
    await euro.click();
    await expect(euro).toHaveAttribute('aria-pressed', 'true');
    await expect(group).not.toHaveAttribute('data-glass-lifted');
    await expect(group.locator('[data-glass-lens-layer]')).toHaveCount(0);
    expect(await euro.evaluate((element) => getComputedStyle(element, '::after').animationDuration)).toBe('0.09s');
  });
});

test('the amount card of Send has the same place and size with and without a balance', async ({ browser, baseURL }) => {
  const sizes = [
    { width: 320, height: 568 },
    { width: 360, height: 640 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ];
  // A context for each wallet: a second tab would open the wallet of the first.
  const places = async (account: object): Promise<string[]> => {
    const context = await browser.newContext({ baseURL, serviceWorkers: 'block', reducedMotion: 'reduce' });
    const tab = await context.newPage();
    await openDesk(tab, 'unlocked', true, { prepare: true, fiat: true, ...account });
    await registerThroughGuidance(tab);
    await expect(tab.getByRole('button', { name: 'Settings' })).toBeVisible();
    await tab.evaluate(() => {
      window.history.pushState({}, '', '/wallet/send/address');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(tab.getByTestId('passkey-send-amount')).toBeVisible();
    await expect(
      tab.getByRole('button', { name: 'account' in account ? 'Receive or buy' : 'Send everything' }),
    ).toBeVisible();
    const found: string[] = [];
    for (const size of sizes) {
      await tab.setViewportSize(size);
      await layoutAtRest(tab);
      const box = await tab.getByTestId('passkey-send-amount').boundingBox();
      found.push([size.width, box?.x, box?.y, box?.width, box?.height].map((it) => Math.round(it ?? -1)).join(' '));
    }
    await context.close();
    return found;
  };
  const filled = await places({});
  const empty = await places({ account: { empty: true } });
  expect(empty).toEqual(filled);
});
