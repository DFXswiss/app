import { expect, test, type Locator, type Page } from './visual/fixtures';
import { installPortfolioRoutes } from './helpers/passkey-portfolio';
import {
  BCRT1_ADDRESS,
  type HistoryWindow,
  DESK_FIAT,
  PREPARE_CHECK,
  RECEIVE_PAGE,
  SEND_DESTINATION,
  SEND_PAGE,
  SEND_TXID,
  captureBankPurchaseError,
  captureBankPurchasePending,
  captureBankSaleError,
  captureBankSalePending,
  captureManualRecipient,
  cameraThroughCapsule,
  chooseDeskAction,
  deskControls,
  enableReceiveShare,
  expectBitcoinOnlyRows,
  expectNoPageErrors,
  expectPrimaryLook,
  expectReceiveCanvas,
  expectReceiveTile,
  expectRevealedRecoveryWords,
  expectSendCameraReach,
  expectSendTileRow,
  fulfillJson,
  installHandbookSend,
  installPasskeySpecHooks,
  maskRecoveryWords,
  openBlockedCamera,
  openCameraFixture,
  openDesk,
  openReceive,
  openRevoke,
  openSend,
  openSendAmount,
  openSettings,
  pageControls,
  registerThroughGuidance,
  registerUnlockedDesk,
  repaintVisibleStage,
  sendShot,
  shoot,
  shootFitted,
  shootReceive,
  waitForGlassRest,
  walletPage,
} from './helpers/passkey-spec';
import { openSettingsGroup } from './helpers/passkey-wallet';

// Every test opens its own page with its own routes, so the tests of this file spread over the workers and the
// CI shards instead of running one after another in one worker (a render shard timed out on them).
test.describe.configure({ mode: 'parallel' });

installPasskeySpecHooks();

// The voluntary self-check (M-22) on the shown words, with one shot per state under `<prefix>-check…`. Zero bytes as
// the random source make it repeatable: it asks positions 1, 2 and 3, and the choices for position 1 are words 4, 3,
// 2 and 1 in this order. A first run makes one wrong choice (the end names it), a second run is right at once. Each
// choice button shows a recovery word, so the shots mask them like the word list (maskRecoveryWords).
async function runRecoverySelfCheck(page: Page, dialog: Locator, prefix: string, fullPage: boolean): Promise<void> {
  const words = await page
    .getByTestId('passkey-recovery-words')
    .locator('li')
    .evaluateAll((items) => items.map((item) => (item.textContent ?? '').replace(/^\s*\d+\s*/, '').trim()));
  expect(words).toHaveLength(12);
  await page.evaluate(() => {
    Object.defineProperty(window.crypto, 'getRandomValues', {
      configurable: true,
      value: <T extends ArrayBufferView>(array: T): T => {
        new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(0);
        return array;
      },
    });
  });
  const check = dialog.getByTestId('passkey-recovery-check');
  const feedback = dialog.getByTestId('passkey-recovery-check-feedback');
  const end = dialog.getByTestId('passkey-recovery-check-passed');
  const masked = { fullPage, mask: [check.getByRole('button')], maskColor: maskRecoveryWords(page).maskColor };

  await dialog.getByRole('button', { name: 'Check my words' }).click();
  await expect(dialog.getByRole('heading', { name: 'Check your words' })).toBeFocused();
  await expect(check.getByText('Word no. 1?')).toBeVisible();
  await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
  await expect(check.getByRole('button')).toHaveText([words[3], words[2], words[1], words[0]]);
  await expect(page).toHaveScreenshot(`${prefix}-check.png`, masked);
  await check.getByRole('button', { name: words[1], exact: true }).click();
  await expect(feedback).toHaveText('That is not right. Look at your paper again.');
  await expect(check.getByText('Word no. 1?')).toBeVisible();
  await expect(page).toHaveScreenshot(`${prefix}-check-wrong.png`, masked);
  await check.getByRole('button', { name: words[0], exact: true }).click();
  await expect(feedback).toHaveText('Correct.');
  await expect(check.getByText('Word no. 2?')).toBeFocused();
  await expect(page).toHaveScreenshot(`${prefix}-check-right.png`, masked);
  await check.getByRole('button', { name: words[1], exact: true }).click();
  await check.getByRole('button', { name: words[2], exact: true }).click();
  await expect(end).toHaveText(
    'You found every word, but not all at the first try. Correct those words on your paper.',
  );
  await expect(end).toBeFocused();
  await expect(page).toHaveScreenshot(`${prefix}-check-missed.png`, { fullPage });

  await dialog.getByRole('button', { name: 'Show the words again' }).click();
  await expect(dialog.getByRole('heading', { name: 'Your 12 recovery words' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Check my words' }).click();
  for (const index of [0, 1, 2]) await check.getByRole('button', { name: words[index], exact: true }).click();
  await expect(end).toHaveText('All words you checked are correct.');
  await expect(page).toHaveScreenshot(`${prefix}-check-passed.png`, { fullPage });
  await dialog.getByRole('button', { name: 'Show the words again' }).click();
  await expectRevealedRecoveryWords(page);
}

test.describe('Passkey wallet', () => {
  test('shows the unlocked desk after registration', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.mouse.move(0, 0);
    await shoot(page, 'passkey-desk-unlocked.png', await deskControls(page));
  });

  test('opens the QR page from Receive and returns Back to the wallet', async ({ page }) => {
    await registerUnlockedDesk(page);
    await chooseDeskAction(page, 'Receive');
    await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
    await expect(page).not.toHaveURL(/\/wallet\/receive\/address/);
    const receive = walletPage(page, RECEIVE_PAGE);
    await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeFocused();
    await expect(page).toHaveTitle(/^Receive · DFX Web Wallet$/);
    const buy = receive.getByRole('button', { name: 'Bank purchase' });
    await expect(receive.getByRole('button', { name: 'Copy' })).toBeEnabled();
    await expect(buy).toBeEnabled();
    await expect(buy.locator('svg')).toHaveCount(1);
    await expect(buy.locator('path[d="M9 6l6 6-6 6"]')).toHaveCount(0);
    await expect(receive.getByRole('button', { name: /Receive Bitcoin to my address/ })).toHaveCount(0);
    await expect(receive.getByRole('button', { name: /Buy with a bank transfer/ })).toHaveCount(0);

    // Back returns to /wallet. The desk was opened on /wallet directly (openDesk), so Receive records /wallet as its
    // parent (walletParent) and Back walks history back to that /wallet entry (leavePage of passkey-desk.tsx).
    await receive.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\?feature=Passkey(?:&|$)/);
    await expect(page.getByRole('button', { name: /^Receive( or buy)?$/ })).toBeFocused();
  });

  test('opens the camera from Send and keeps browser history with the wallet', async ({ page }) => {
    await registerUnlockedDesk(page);
    // The registration starts on /wallet, opened directly (openDesk). Receive and its Back (opened from its parent,
    // so Back walks history back) leave the history on that /wallet entry before Send.
    await chooseDeskAction(page, 'Receive');
    await walletPage(page, RECEIVE_PAGE).getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/wallet\?feature=Passkey(?:&|$)/);
    const source = page.url();
    await chooseDeskAction(page, 'Send');
    await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
    await expect(page).not.toHaveURL(/\/wallet\/send\/address/);
    const send = walletPage(page, SEND_PAGE);
    const bank = send.getByRole('button', { name: 'To bank', exact: true });
    await expect(send.getByRole('button', { name: 'Paste' })).toBeEnabled();
    await expect(send.getByRole('button', { name: 'Enter' })).toBeEnabled();
    await expect(send.getByRole('button', { name: 'Contacts', exact: true })).toBeDisabled();
    await expect(bank).toBeEnabled();
    await expect(bank.locator('svg')).toHaveCount(1);
    await expect(bank.locator('path[d="M9 6l6 6-6 6"]')).toHaveCount(0);
    await expect(send.getByRole('button', { name: /Send Bitcoin to an address/ })).toHaveCount(0);
    await expect(send.getByRole('button', { name: /Sell to my bank account/ })).toHaveCount(0);

    // Genuine browser Back returns to the entry captured above. The wallet view stays on it.
    // In-app Back is a separate control and is not this path.
    await page.goBack();
    expect(page.url()).toBe(source);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Receive( or buy)?$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Send( or sell)?$/ })).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
    await expect(walletPage(page, SEND_PAGE).getByRole('button', { name: 'Enter' })).toBeVisible();
  });

  test('stays on the QR page while a bank purchase sign-in waits', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankPurchasePending(page, 'phone'));
  });

  test('stays on the QR page while a bank purchase sign-in waits on desktop', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankPurchasePending(page, 'desk'));
  });

  test('stays on the camera page while a bank sale sign-in waits', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankSalePending(page, 'phone'));
  });

  test('stays on the camera page while a bank sale sign-in waits on desktop', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankSalePending(page, 'desk'));
  });

  test('shows a failed bank purchase sign-in on the receive page', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankPurchaseError(page, 'phone'));
  });

  test('shows a failed bank purchase sign-in on the receive page on desktop', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankPurchaseError(page, 'desk'));
  });

  test('shows a failed bank sale sign-in on the send page', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankSaleError(page, 'phone'));
  });

  test('shows a failed bank sale sign-in on the send page on desktop', async ({ page }) => {
    await expectNoPageErrors(page, () => captureBankSaleError(page, 'desk'));
  });

  test('shows the Bitcoin Regtest receive address on the unlocked desk', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openReceive(page);
    const receive = walletPage(page, RECEIVE_PAGE);
    // Bitcoin is the only enabled family, so its address shows without a family row.
    await expect(receive.getByRole('button', { name: 'Bitcoin Regtest', exact: true })).toHaveCount(0);
    await expect(receive.getByRole('button', { name: 'EVM', exact: true })).toHaveCount(0);
    await expect(receive.getByRole('button', { name: 'Spark', exact: true })).toHaveCount(0);
    const address = page.getByTestId('passkey-receive-address');
    expect(await address.getAttribute('aria-label')).toMatch(BCRT1_ADDRESS);
    const copy = page.getByRole('button', { name: 'Copy' });
    const bank = page.getByRole('button', { name: 'Bank purchase' });
    await expect(copy).toBeVisible();
    await expect(bank).toBeVisible();
    await expect(page.getByRole('button', { name: 'Share' })).toHaveCount(0);
    await expect(bank.locator('svg')).toHaveCount(1);
    const qr = page.locator('[data-testid=passkey-receive-qr]');
    await expect(qr).toBeVisible();
    await expect(qr.locator('svg')).toBeVisible();
    await expectReceiveTile(copy, { min: 248, max: 264 });
    await expectReceiveTile(bank, { min: 248, max: 264 });
    const copyBox = await copy.boundingBox();
    const bankBox = await bank.boundingBox();
    const receiveBox = await receive.boundingBox();
    const qrBox = await qr.boundingBox();
    if (copyBox === null || bankBox === null || receiveBox === null || qrBox === null) {
      throw new Error('receive tile geometry is missing');
    }
    expect(copyBox.height).toBeLessThan(80);
    expect(bankBox.height).toBeLessThan(80);
    const tileGap = bankBox.x - (copyBox.x + copyBox.width);
    expect(tileGap).toBeGreaterThan(6);
    expect(tileGap).toBeLessThan(10);
    const groupRight = receiveBox.x + receiveBox.width - (bankBox.x + bankBox.width);
    const groupLeft = copyBox.x - receiveBox.x;
    expect(Math.abs(groupLeft - groupRight)).toBeLessThan(2);
    expect(groupLeft).toBeGreaterThan(16);
    expect(groupLeft).toBeLessThan(28);
    expect(Math.abs(qrBox.width - qrBox.height)).toBeLessThan(2);
    const frame = await qr.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        paddingTop: style.paddingTop,
        borderTopWidth: style.borderTopWidth,
        radius: style.borderTopLeftRadius,
        borderTopColor: style.borderTopColor,
        background: style.backgroundColor,
      };
    });
    expect(frame.paddingTop).toBe('10px');
    expect(frame.borderTopWidth).toBe('1px');
    expect(frame.radius).toBe('12px');
    expect(frame.borderTopColor).toBe('rgb(234, 236, 240)');
    expect(frame.background).toBe('rgb(255, 255, 255)');
    const addressStyle = await address.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        fontSize: style.fontSize,
        columnGap: style.columnGap,
        lineHeight: style.lineHeight,
        columns: style.gridTemplateColumns.split(' ').filter((part) => part !== '').length,
        color: style.color,
        fontFamily: style.fontFamily,
      };
    });
    expect(addressStyle.fontSize).toBe('15px');
    expect(addressStyle.columnGap).toBe('12px');
    expect(addressStyle.lineHeight).toBe('24px');
    expect(addressStyle.columns).toBe(4);
    expect(addressStyle.color).toBe('rgb(7, 36, 64)');
    expect(addressStyle.fontFamily.toLowerCase()).toContain('source code pro');
    await expectReceiveCanvas(page, receive, 'desk');
    await shootReceive(page, 'passkey-desk-receive-bitcoin.png', { width: 1280, height: 720 }, [
      ...(await pageControls(page, RECEIVE_PAGE)),
      page.getByRole('button', { name: 'Copy' }),
      page.getByRole('button', { name: 'Bank purchase' }),
      qr,
    ]);
  });

  test('shows the receive address with Copy and Share when the browser can share', async ({ page }) => {
    await enableReceiveShare(page);
    await registerUnlockedDesk(page);
    await openReceive(page);
    await expect(page).toHaveURL(/\/wallet\/receive\?feature=Passkey(?:&|$)/);
    await expect(page).not.toHaveURL(/\/address/);
    const copy = page.getByRole('button', { name: 'Copy' });
    const share = page.getByRole('button', { name: 'Share' });
    const bank = page.getByRole('button', { name: 'Bank purchase' });
    await expect(copy).toBeVisible();
    await expect(share).toBeVisible();
    await expect(bank).toBeVisible();
    const qr = page.locator('[data-testid=passkey-receive-qr]');
    await expect(qr).toBeVisible();
    await expectReceiveTile(copy, { min: 160, max: 176 });
    await expectReceiveTile(share, { min: 160, max: 176 });
    await expectReceiveTile(bank, { min: 160, max: 176 });
    const copyBox = await copy.boundingBox();
    const shareBox = await share.boundingBox();
    const bankBox = await bank.boundingBox();
    const receive = walletPage(page, RECEIVE_PAGE);
    const receiveBox = await receive.boundingBox();
    if (copyBox === null || shareBox === null || bankBox === null || receiveBox === null) {
      throw new Error('receive tile geometry is missing');
    }
    const gap = shareBox.x - (copyBox.x + copyBox.width);
    const bankGap = bankBox.x - (shareBox.x + shareBox.width);
    expect(gap).toBeGreaterThan(6);
    expect(gap).toBeLessThan(10);
    expect(bankGap).toBeGreaterThan(6);
    expect(bankGap).toBeLessThan(10);
    const groupRight = receiveBox.x + receiveBox.width - (bankBox.x + bankBox.width);
    const groupLeft = copyBox.x - receiveBox.x;
    expect(Math.abs(groupLeft - groupRight)).toBeLessThan(2);
    expect(groupLeft).toBeGreaterThan(16);
    expect(groupLeft).toBeLessThan(28);
    await expectReceiveCanvas(page, receive, 'desk');
    await shootReceive(page, 'passkey-desk-receive-bitcoin-share.png', { width: 1280, height: 720 }, [
      ...(await pageControls(page, RECEIVE_PAGE)),
      copy,
      share,
      bank,
      qr,
    ]);
  });

  test('shows the 390 phone receive address with Copy and Share when sharing is supported', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enableReceiveShare(page);
    await registerUnlockedDesk(page);
    await openReceive(page);
    const receive = walletPage(page, RECEIVE_PAGE);
    const copy = receive.getByRole('button', { name: 'Copy' });
    const share = receive.getByRole('button', { name: 'Share' });
    const bank = receive.getByRole('button', { name: 'Bank purchase' });
    await expect(copy).toBeVisible();
    await expect(share).toBeVisible();
    await expect(bank).toBeVisible();
    const qr = receive.locator('[data-testid=passkey-receive-qr]');
    await expect(qr.locator('svg')).toBeVisible();
    await expectReceiveTile(copy, { min: 104, max: 120 });
    await expectReceiveTile(share, { min: 104, max: 120 });
    await expectReceiveTile(bank, { min: 104, max: 120 });
    const copyBox = await copy.boundingBox();
    const shareBox = await share.boundingBox();
    const bankBox = await bank.boundingBox();
    const receiveBox = await receive.boundingBox();
    if (copyBox === null || shareBox === null || bankBox === null || receiveBox === null) {
      throw new Error('receive tile geometry is missing');
    }
    const gap = shareBox.x - (copyBox.x + copyBox.width);
    const bankGap = bankBox.x - (shareBox.x + shareBox.width);
    expect(gap).toBeGreaterThan(6);
    expect(gap).toBeLessThan(10);
    expect(bankGap).toBeGreaterThan(6);
    expect(bankGap).toBeLessThan(10);
    const groupRight = receiveBox.x + receiveBox.width - (bankBox.x + bankBox.width);
    expect(Math.abs(copyBox.x - receiveBox.x - groupRight)).toBeLessThan(12);
    expect(copyBox.x - receiveBox.x).toBeGreaterThan(12);
    expect(copyBox.x - receiveBox.x).toBeLessThan(28);
    await expectReceiveCanvas(page, receive, 'phone');
    await shootReceive(page, 'passkey-phone-receive-bitcoin-share.png', { width: 390, height: 844 }, [
      ...(await pageControls(page, RECEIVE_PAGE)),
      copy,
      share,
      bank,
      qr,
    ]);
  });

  test('shares the phone capsule equally between Copy and Bank purchase without Share', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await registerUnlockedDesk(page);
    await openReceive(page);
    const tiles = page.locator('.passkey-receive-tiles[data-columns="2"]');
    await expect(tiles.getByRole('button')).toHaveCount(2);
    await waitForGlassRest(page);
    const row = await tiles.boundingBox();
    const copy = await tiles.getByRole('button', { name: 'Copy' }).boundingBox();
    const bank = await tiles.getByRole('button', { name: 'Bank purchase' }).boundingBox();
    if (!row || !copy || !bank) throw new Error('Missing Receive geometry');
    expect(copy.x).toBeCloseTo(row.x, 0);
    expect(copy.width).toBeCloseTo(bank.width, 0);
    expect(bank.x + bank.width).toBeCloseTo(row.x + row.width, 0);
  });

  for (const [language, bankLabel] of [
    ['English', 'Bank purchase'],
    ['Deutsch', 'Per Bank kaufen'],
    ['Français', 'Acheter par banque'],
    ['Italiano', 'Acquista via banca'],
  ]) {
    test(`keeps the three Receive labels inside the capsule in ${language}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await enableReceiveShare(page);
      await registerUnlockedDesk(page);
      if (language !== 'English') {
        await openSettings(page);
        const dialog = page.getByRole('dialog');
        const choice = dialog.getByRole('button', { name: language, exact: true });
        await choice.click();
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        await waitForGlassRest(page);
        if (language === 'Deutsch') await expect(dialog.getByRole('switch')).toContainText('An');
        await page.keyboard.press('Escape');
        await expect(dialog).not.toBeAttached();
      }
      await page.locator('[data-glass="dock-action"]').first().click();
      await page.locator('.passkey-action-choice').getByRole('button').first().click();
      const tiles = page.locator('.passkey-receive-tiles[data-columns="3"]');
      await expect(tiles.getByRole('button')).toHaveCount(3);
      await waitForGlassRest(page);
      await expect(tiles.getByRole('button').last()).toHaveText(bankLabel);
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const metrics = await tiles.evaluate(async (row) => {
          await document.fonts.ready;
          const bounds = row.getBoundingClientRect();
          return Array.from(row.querySelectorAll('button'), (button) => {
            const box = button.getBoundingClientRect();
            const label = document.createRange();
            label.selectNodeContents(button);
            const text = label.getBoundingClientRect();
            return {
              fits: text.left >= box.left && text.right <= box.right && text.bottom <= box.bottom,
              inset: bounds.right - text.right,
              top: box.top,
            };
          });
        });
        for (const tile of metrics) {
          expect(tile.fits).toBe(true);
          expect(tile.top).toBe(metrics[0].top);
        }
        if (width === 390) expect(metrics[2].inset).toBeGreaterThanOrEqual(8);
      }
    });
  }

  const sendDesk = { width: 1280, height: 720, tag: 'desk' };
  const sendPhone = { width: 390, height: 844, tag: 'phone' };
  const sendPair = [sendDesk, sendPhone];
  const sendHeights = [
    sendDesk,
    sendPhone,
    { width: 390, height: 667, tag: 'h667' },
    { width: 390, height: 560, tag: 'h560' },
  ];

  // The amount in `unit`. BTC is the default of the switch walletBtcAmount (on in test.json, which the gate builds
  // with); the unit button in the field switches to sats.
  async function fillAmount(amount: Locator, text: string, unit: 'btc' | 'sats' = 'btc'): Promise<void> {
    if (unit === 'sats') {
      await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
      await expect(amount.getByText('Available 150000 sats', { exact: true })).toBeVisible();
    }
    await amount.getByLabel(unit === 'btc' ? 'Amount (BTC)' : 'Amount (sats)').fill(text);
  }

  test('clears the right margin after leaving the live camera for the amount', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openCameraFixture(page, true);
    await registerUnlockedDesk(page);
    await page.getByRole('button', { name: 'Scan', exact: true }).click();
    const camera = page.getByTestId('passkey-send-camera');
    await expect(camera.getByTestId('passkey-send-scan')).toHaveJSProperty('videoWidth', 64);
    await expect(camera.getByTestId('passkey-send-finder')).toBeInViewport({ ratio: 1 });
    await expect(camera.getByRole('button', { name: 'Enter', exact: true })).toBeInViewport({ ratio: 1 });
    const box = await camera.boundingBox();
    if (!box) throw new Error('Missing camera column');
    const left = Math.ceil(box.x + box.width + 30);
    expect(left).toBeLessThan(1280);
    // Let the finder shadow paint before the camera is unmounted.
    await page.screenshot();
    await openSendAmount(page);
    await expect(camera).not.toBeAttached();
    await waitForGlassRest(page);
    const clip = { x: left, y: 0, width: 1280 - left, height: 720 };
    const margin = await page.screenshot({ scale: 'css', clip });
    const uniform = await page.evaluate(async (png) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Cannot read the margin beside Send');
      context.drawImage(image, 0, 0);
      const pixels = new Uint32Array(context.getImageData(0, 0, image.width, image.height).data.buffer);
      return pixels.every((pixel) => pixel === pixels[0]);
    }, margin.toString('base64'));
    expect(uniform).toBe(true);
  });

  for (const viewport of sendHeights) {
    test(`shows the live send camera at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page, true);
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await expect(send.getByTestId('passkey-send-scan')).toBeVisible();
      await expect(send.getByTestId('passkey-send-scan')).toHaveJSProperty('videoWidth', 64);
      await expect(send.getByText('Point the camera at a Bitcoin QR code', { exact: true })).toBeVisible();
      await expectSendTileRow(send, true);
      const camera = send.getByTestId('passkey-send-camera');
      const surface = await camera.boundingBox();
      const finder = await send.getByTestId('passkey-send-finder').boundingBox();
      const tools = await camera.locator('.passkey-send-tiles').boundingBox();
      if (!surface || !finder || !tools) throw new Error('Send camera geometry is missing');
      expect(surface.y).toBeCloseTo(0, 0);
      expect(surface.height).toBeCloseTo(viewport.height, 0);
      expect(surface.x).toBeCloseTo((viewport.width - surface.width) / 2, 0);
      await expect(send.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(255, 255, 255)');
      // The fixture paints a solid yellow frame. Sample outside the controls, on both sides of the stage boundary.
      const frame = await page.screenshot({ scale: 'css' });
      const samples = await page.evaluate(
        async ({ png, surface, finder, tools }) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + png;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Cannot read camera frame');
          context.drawImage(image, 0, 0);
          const pixel = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data).slice(0, 3);
          return {
            clear: pixel(finder.x + finder.width / 2, finder.y + finder.height / 2),
            shaded: [6, finder.y, tools.y - 12, tools.y + 4, surface.height - 4].map((y) => pixel(surface.x + 5, y)),
          };
        },
        { png: frame.toString('base64'), surface, finder, tools },
      );
      expect(samples.clear[0]).toBeGreaterThan(240);
      for (const sample of samples.shaded) {
        expect(sample[0]).toBeGreaterThan(90);
        expect(sample[0]).toBeLessThan(118);
        expect(sample[1]).toBeGreaterThan(65);
        expect(sample[1]).toBeLessThan(100);
        expect(sample[2]).toBeLessThan(10);
      }
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-camera'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });
  }

  for (const viewport of sendPair) {
    test(`shows the send camera off at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const send = await openBlockedCamera(page);
      await expect(send.getByText('Camera access is off', { exact: true })).toBeVisible();
      await expect(send.getByTestId('passkey-send-camera')).toHaveCSS('background-color', 'rgb(4, 18, 31)');
      await expect(
        send.getByText('Allow the camera to scan a QR code, or paste or enter the address below.'),
      ).toBeVisible();
      await expect(send.getByRole('button', { name: 'Allow camera' })).toBeVisible();
      await expect(send.getByText('Camera access is blocked.')).toHaveCount(0);
      await expectSendTileRow(send);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-denied'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows send scanning unsupported at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(() => {
        Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: undefined });
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
      });
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await expect(send.getByRole('status')).toHaveText('QR scanning is not available in this browser.');
      await expect(send.getByRole('button', { name: 'Allow camera' })).toHaveCount(0);
      await expectSendTileRow(send);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-scan-unsupported'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows send scanning without HTTPS at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      // A page on plain HTTP: no secure context, so the browser offers no navigator.mediaDevices.
      await page.addInitScript(() => {
        Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: false });
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
      });
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await expect(send.getByRole('status')).toHaveText(
        'QR scanning needs a secure connection (HTTPS). Paste or enter the address below.',
      );
      await expect(send.getByRole('button', { name: 'Allow camera' })).toHaveCount(0);
      await expectSendTileRow(send);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-scan-insecure'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows send scanning without a camera at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: {
            getUserMedia: () =>
              Promise.reject(Object.assign(new Error('Requested device not found'), { name: 'NotFoundError' })),
          },
        });
      });
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await expect(send.getByRole('status')).toHaveText('No camera was found. Paste or enter the address below.');
      await expect(send.getByRole('button', { name: 'Allow camera' })).toHaveCount(0);
      await expectSendTileRow(send);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-no-camera'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows paste unavailable on send at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { readText: () => Promise.reject(new Error('denied')) },
        });
      });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await send.getByRole('button', { name: 'Paste', exact: true }).click();
      await expect(send.getByText('Paste is not available in this browser.', { exact: true })).toBeVisible();
      await expect(page.getByTestId('passkey-send-amount')).toHaveCount(0);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-paste'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows the empty paste notice on send at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { readText: () => Promise.resolve('   ') },
        });
      });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await send.getByRole('button', { name: 'Paste', exact: true }).click();
      const notice = send.getByTestId('passkey-send-paste-invalid');
      await expect(notice).toContainText('No Bitcoin address to paste');
      await expect(notice).toContainText('Copy a Bitcoin address first, or enter it by hand.');
      await expect(send.getByText('The clipboard is empty.')).toHaveCount(0);
      await expect(page.getByTestId('passkey-send-amount')).toHaveCount(0);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-paste-empty'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    test(`shows the empty send amount at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await expect(amount.getByText('bcrt1qw508…7kygt080', { exact: true })).toBeVisible();
      await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('');
      await expect(amount.getByRole('button', { name: 'BTC, switch to sats' })).toBeVisible();
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
      await expectPrimaryLook(amount.getByRole('button', { name: 'Continue', exact: true }), false);
      await expect(amount.getByText(/CHF|≈/)).toHaveCount(0);
      await shootFitted(page, sendShot(viewport.tag, 'send-amount-empty'), amount);
    });

    // app#2013: the recipient is checked where it is entered. A mainnet address on the regtest wallet of the gate says
    // so at the Enter field and keeps Continue off.
    test(`shows a refused address in the Enter sheet at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await send.getByRole('button', { name: 'Enter', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Enter address' });
      const input = dialog.getByRole('textbox', { name: 'Bitcoin address' });
      await input.fill('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
      await expect(dialog.getByTestId('passkey-send-address-error')).toHaveText(
        'This address belongs to another Bitcoin network.',
      );
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
      await dialog.getByRole('heading', { name: 'Enter address' }).click();
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-manual-invalid'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    // A pasted (or scanned) Lightning request is no recipient of this wallet: the camera stage keeps it out with a notice.
    test(`shows a refused recipient after a paste at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { readText: () => Promise.resolve('lightning:lnbcrt10u1p3xyz') },
        });
      });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const send = walletPage(page, SEND_PAGE);
      await send.getByRole('button', { name: 'Paste', exact: true }).click();
      await expect(send.getByTestId('passkey-send-recipient-invalid')).toHaveText(
        'This is a Lightning payment request. This wallet sends Bitcoin on-chain only.',
      );
      await expect(page.getByTestId('passkey-send-amount')).toHaveCount(0);
      await shootFitted(
        page,
        sendShot(viewport.tag, 'send-recipient-invalid'),
        send.getByTestId('passkey-send-camera'),
        send.getByRole('button', { name: 'To bank', exact: true }),
      );
    });

    // The owner's example amount, 0.000001 BTC (100 sats), is below the 294-sat dust limit of the P2WPKH recipient.
    test(`shows a send amount below the dust limit at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.000001');
      await expect(amount.getByTestId('passkey-send-dust')).toHaveText(
        'This amount is too small to send. The minimum is 0.00000294 BTC.',
      );
      await expect(amount.getByLabel('Amount (BTC)')).toHaveAttribute('aria-invalid', 'true');
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
      await amount.getByLabel('Amount (BTC)').blur();
      await expect(amount.getByLabel('Amount (BTC)')).toHaveCSS('border-width', '2px');
      await expect(amount.getByLabel('Amount (BTC)')).toHaveCSS('border-radius', '26px');
      await expect(amount.locator('.passkey-amount-field')).toHaveCSS('border-width', '0px');
      await shootFitted(page, sendShot(viewport.tag, 'send-amount-dust'), amount);
    });
  }

  for (const viewport of sendHeights) {
    test(`shows a send amount in BTC at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.00015');
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
      await expectPrimaryLook(amount.getByRole('button', { name: 'Continue', exact: true }), true);
      await amount.getByLabel('Amount (BTC)').blur();
      await shootFitted(page, sendShot(viewport.tag, 'send-amount'), amount);
    });
  }

  for (const viewport of sendPair) {
    test(`shows a send amount in sats at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '15000', 'sats');
      await expect(amount.getByRole('button', { name: 'sats, switch to BTC' })).toBeVisible();
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
      await amount.getByLabel('Amount (sats)').blur();
      await shootFitted(page, sendShot(viewport.tag, 'send-amount-sats'), amount);
    });

    test(`shows 21 digits in the send amount at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '9'.repeat(21), 'sats');
      const input = amount.getByLabel('Amount (sats)');
      await input.blur();
      const measured = await input.evaluate((node) => ({
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
        fontSize: Number.parseFloat(getComputedStyle(node).fontSize),
      }));
      expect(measured.fontSize).toBeGreaterThanOrEqual(16);
      expect(measured.scrollWidth).toBeLessThanOrEqual(measured.clientWidth);
      await shootFitted(page, sendShot(viewport.tag, 'send-amount-21'), amount);
    });

    test(`shows send everything at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await amount.getByRole('button', { name: 'Send everything' }).click();
      await expect(amount.getByText('The network fee is taken from the amount.', { exact: true })).toBeVisible();
      await expect(amount.getByLabel('Amount (BTC)')).toHaveCount(0);
      await expect(amount.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
      await shootFitted(page, sendShot(viewport.tag, 'send-all'), amount);
    });

    test(`shows wallet-api's refusal of a too large amount at ${viewport.width}×${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'insufficient');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      // More than the balance (0.0015 BTC) is refused at the amount step itself (exceedsBalance, switch
      // walletFiatAmount, on in test.json): the inline message, Continue disabled, wallet-api not asked.
      const continueButton = amount.getByRole('button', { name: 'Continue', exact: true });
      const sendCount = () =>
        page.evaluate(() => (window as unknown as HistoryWindow).__dfxHandbookPasskeySendCount ?? 0);
      await fillAmount(amount, '0.009');
      await expect(amount.getByTestId('passkey-amount-over-balance')).toHaveText(
        'Your balance is not enough for this (including the network fee).',
      );
      await expect(continueButton).toBeDisabled();
      expect(await sendCount()).toBe(0);
      // The whole balance passes the amount step but leaves nothing for the fee: wallet-api refuses it (the mock
      // answers InsufficientFunds), and the review shows its sentence.
      await fillAmount(amount, '0.0015');
      await expect(amount.getByTestId('passkey-amount-over-balance')).toHaveCount(0);
      await continueButton.click();
      const review = page.getByTestId('passkey-send-review');
      const notice = review.getByTestId('passkey-send-review-error');
      await expect(notice).toContainText('The payment could not be prepared');
      // The preselected Fast falls back to Normal once when wallet-api refuses it for the amount (DFXswiss/app#2110);
      // the mock refuses both, so the screen keeps the fee choice and Change amount.
      await expect.poll(sendCount).toBe(2);
      await expect(notice).toContainText('Your balance is not enough for this amount and the network fee.');
      await expect(notice).toContainText('Nothing was sent. Choose another network fee below or change the amount.');
      await expect(notice).not.toContainText('InsufficientFunds');
      await expect(review.getByRole('group', { name: 'Network fee' })).toBeVisible();
      await expect(review.getByRole('button', { name: 'Change amount' })).toBeVisible();
      const name =
        viewport.tag === 'phone' ? 'passkey-phone-insufficient-funds.png' : sendShot(viewport.tag, 'send-error');
      await shootFitted(page, name, review);
    });

    // DFXswiss/app#2110: the preselected Fast cannot pay the amount; Normal is prepared and the review says so.
    test(`shows the visible fallback of the preselected fee at ${viewport.width}×${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'fee-fallback');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.00001');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await expect(review.getByTestId('passkey-send-fee-fallback')).toHaveText(
        'Fast is not possible for this amount, so Normal is selected.',
      );
      await expect(review.getByRole('button', { name: /^Normal/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
      await shootFitted(page, sendShot(viewport.tag, 'send-fee-fallback'), review);
    });

    // DFXswiss/app#2110: a refusal only the amount resolves keeps Change amount, without the fee choice.
    test(`shows Change amount after a refusal of the amount at ${viewport.width}×${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'too-many-coins');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.001');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await expect(review.getByTestId('passkey-send-review-error')).toContainText(
        'This amount needs too many coins for one payment. Please send a smaller amount.',
      );
      await expect(review.getByRole('group', { name: 'Network fee' })).toHaveCount(0);
      await expect(review.getByRole('button', { name: 'Change amount' })).toBeVisible();
      await shootFitted(page, sendShot(viewport.tag, 'send-change-amount'), review);
    });
  }

  for (const viewport of sendHeights) {
    test(`shows the send review at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'complete');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.00015');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible();
      await expect(review.getByText('0.00015 BTC', { exact: true })).toBeVisible();
      // Switch walletUltraFee (on in test.json): Ultra, Fast, Normal and Custom, Fast preselected, no Slow.
      await expect(review.getByRole('button', { name: /^Fast/ })).toHaveAttribute('aria-pressed', 'true');
      const fastLabel = review.getByRole('button', { name: /^Fast/ }).getByText('Fast', { exact: true });
      const ultraLabel = review.getByRole('button', { name: /^Ultra/ }).getByText('Ultra', { exact: true });
      await expect(fastLabel).toHaveCSS('font-weight', '600');
      await expect(ultraLabel).toHaveCSS('font-weight', '400');
      await expect(review.getByText('213 sats', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: /Slow/ })).toHaveCount(0);
      await expect(review.getByLabel(SEND_DESTINATION)).toBeVisible();
      await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
      await expect(review.getByText('Speed')).toHaveCount(0);
      await expect(review.getByText(/CHF|≈/)).toHaveCount(0);
      await shootFitted(page, sendShot(viewport.tag, 'send-review'), review);
      if (viewport.tag !== 'desk' && viewport.tag !== 'phone') return;
      await review.getByRole('button', { name: /^Ultra/ }).click();
      await expect(review.getByRole('button', { name: /^Ultra/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(fastLabel).toHaveCSS('font-weight', '400');
      await expect(ultraLabel).toHaveCSS('font-weight', '600');
      await expect(review.getByRole('button', { name: /^Ultra/ })).toContainText('4 sat/vB');
      await expect(review.getByText('284 sats', { exact: true })).toBeVisible();
      await repaintVisibleStage(review);
      await shootFitted(page, sendShot(viewport.tag, 'send-review-ultra'), review);
      await review.getByRole('button', { name: /^Normal/ }).click();
      await expect(review.getByRole('button', { name: /^Normal/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(review.getByText('141 sats', { exact: true })).toBeVisible();
      await shootFitted(page, sendShot(viewport.tag, 'send-review-normal'), review);
    });

    test(`shows the sent payment at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'complete');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.00015');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await review.getByRole('button', { name: 'Confirm and send' }).click();
      const done = page.getByTestId('passkey-send-done');
      await expect(done.getByRole('status')).toHaveText('Payment sent');
      await expect(done.getByText('0.00015 BTC', { exact: true })).toBeVisible();
      await expect(done.getByText('Waiting for confirmation', { exact: true })).toBeVisible();
      await expect(done.getByTestId('passkey-send-txid')).toHaveText(SEND_TXID);
      await expect(done.getByText('This payment was already submitted.')).toHaveCount(0);
      await expect(done.getByRole('button', { name: 'Done' })).toBeVisible();
      await expect(page.locator('h1#passkey-wallet-page-title')).toHaveCount(0);
      await expect(done.locator('#passkey-wallet-page-title')).toHaveCount(1);
      await shootFitted(page, sendShot(viewport.tag, 'send-done'), done);
    });
  }

  for (const viewport of sendPair) {
    test(`shows the review and the sent payment in sats at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'complete');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '15000', 'sats');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await expect(review.getByText('15000 sats', { exact: true })).toBeVisible();
      await expect(review.getByText('213 sats', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
      await shootFitted(page, sendShot(viewport.tag, 'send-review-sats'), review);
      await review.getByRole('button', { name: 'Confirm and send' }).click();
      const done = page.getByTestId('passkey-send-done');
      await expect(done.getByRole('status')).toHaveText('Payment sent');
      await expect(done.getByText('15000 sats', { exact: true })).toBeVisible();
      await shootFitted(page, sendShot(viewport.tag, 'send-done-sats'), done);
    });
  }

  for (const viewport of sendPair) {
    test(`shows send review while the payment is sending at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'sending');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.00015');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await review.getByRole('button', { name: 'Confirm and send' }).click();
      await expect(review.getByRole('button', { name: 'Sending…' })).toBeDisabled();
      await expect(page.getByTestId('passkey-send-done')).toHaveCount(0);
      await shootFitted(page, sendShot(viewport.tag, 'send-review-sending'), review);
    });

    // Switch walletCustomFee (on in test.json): the fee option Custom, its field with wallet-api's bounds, the applied
    // rate, a rate above the shown bounds refused at the field, and wallet-api's refusal of a rate inside them, both
    // with the payment summary of the last valid rate kept and Confirm and send disabled. With walletUltraFee (on in
    // test.json) the applied rate of 12 sat/vB is far above Ultra (4) and its fee more than a tenth of the amount: the
    // review warns and asks for an explicit confirmation.
    test(`shows a custom fee rate on send review at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'complete');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.00015');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await expect(review.getByText('213 sats', { exact: true })).toBeVisible();
      await review.getByRole('button', { name: 'Custom', exact: true }).click();
      await expect(review.getByRole('button', { name: 'Custom', exact: true })).toHaveAttribute('aria-pressed', 'true');
      const field = review.getByLabel('Fee rate (sat/vB)');
      await expect(field).toBeVisible();
      await expect(review.getByText('1 to 500 sat/vB', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: 'Apply' })).toBeDisabled();
      // The shown payment is still the one at Fast: no confirm before Apply, and the line under the field says why.
      const confirm = review.getByRole('button', { name: 'Confirm and send' });
      await expect(confirm).toBeDisabled();
      await expect(confirm).toHaveAccessibleDescription('Apply the fee rate to update the payment.');
      await expect(review.getByText('Apply the fee rate to update the payment.', { exact: true })).toBeVisible();
      await shootFitted(page, sendShot(viewport.tag, 'send-review-custom'), review);

      await field.fill('12');
      await expect(confirm).toBeDisabled();
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(review.getByText('1692 sats', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: /Custom/ })).toContainText('12 sat/vB');
      await expect(review.getByText('Apply the fee rate to update the payment.', { exact: true })).toHaveCount(0);
      const highFee = review.getByTestId('passkey-send-high-fee');
      await expect(highFee).toContainText('Please check the network fee');
      await expect(highFee).toContainText('The network fee is more than a tenth of the amount.');
      await expect(highFee).toContainText('This fee rate is far above what the network asks for right now.');
      await expect(confirm).toBeDisabled();
      await field.blur();
      await shootFitted(page, sendShot(viewport.tag, 'send-review-custom-applied'), review);
      await review.getByRole('checkbox', { name: 'I have checked the network fee and want to pay it.' }).check();
      await expect(confirm).toBeEnabled();
      const sendCount = () =>
        page.evaluate(() => (window as unknown as HistoryWindow).__dfxHandbookPasskeySendCount ?? 0);

      // Above the shown bounds (500 in the mock): refused at the field by the device before wallet-api is asked; the
      // payment at 12 sat/vB stays on the screen and cannot be confirmed until a rate is applied again.
      const before = await sendCount();
      await field.fill('600');
      await review.getByRole('button', { name: 'Apply' }).click();
      const inline = review.getByTestId('passkey-custom-fee-error');
      await expect(inline).toHaveText('Enter a fee rate from 1 to 500 sat/vB.');
      await expect(inline).toHaveCSS('color', 'rgb(174, 68, 95)');
      expect(await sendCount()).toBe(before);
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(review.getByTestId('passkey-send-review-error')).toHaveCount(0);
      await expect(review.getByRole('button', { name: 'Try again' })).toHaveCount(0);
      await expect(field).toHaveValue('600');
      await expect(review.getByText('1692 sats', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: /Custom/ })).toContainText('12 sat/vB');
      await expect(confirm).toBeDisabled();
      await field.blur();
      await shootFitted(page, sendShot(viewport.tag, 'send-review-custom-refused'), review);

      // A fractional rate inside the shown bounds, but wallet-api refuses it (FeeRateOutOfRange; installHandbookSend
      // refuses 400 and more): its sentence at the field, never its code, the payment at 12 sat/vB stays and cannot be
      // confirmed, its review being declined.
      await field.fill('450.5');
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(inline).toHaveText(
        'This fee rate is not possible right now. Please enter a fee rate within the limits shown.',
      );
      expect(await sendCount()).toBe(before + 1);
      await expect(review.getByText('FeeRateOutOfRange')).toHaveCount(0);
      await expect(review.getByTestId('passkey-send-review-error')).toHaveCount(0);
      await expect(review.getByText('1692 sats', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: /Custom/ })).toContainText('12 sat/vB');
      await expect(confirm).toBeDisabled();
      // 12 in the field again: the line asks for Apply, which describes the disabled Confirm and send.
      await field.fill('12');
      await expect(inline).toHaveCount(0);
      await expect(confirm).toBeDisabled();
      await expect(confirm).toHaveAccessibleDescription('Apply the fee rate to update the payment.');
      // Normal prepares that payment again, and it can be confirmed.
      await review.getByRole('button', { name: /^Normal/ }).click();
      await expect(review.getByText('141 sats', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: /^Normal/ })).toHaveAttribute('aria-pressed', 'true');
      await expect(confirm).toBeEnabled();
    });

    test(`shows a prepare failure on send review at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'prepare-error');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.00015');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const notice = page.getByTestId('passkey-send-review-error');
      await expect(notice).toContainText('The payment could not be prepared');
      await expect(notice).toContainText('Nothing was sent. Try again.');
      await expect(notice).toContainText(PREPARE_CHECK);
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.getByTestId('passkey-send-confirmed-error')).toHaveCount(0);
      await shootFitted(page, sendShot(viewport.tag, 'send-review-error'), page.getByTestId('passkey-send-review'));
    });

    test(`shows a failure after the payment is confirmed at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'confirmed-error');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.00015');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      await page.getByTestId('passkey-send-review').getByRole('button', { name: 'Confirm and send' }).click();
      const notice = page.getByTestId('passkey-send-confirmed-error');
      await expect(notice).toContainText('The payment was not sent. Please start it again.');
      await expect(notice).not.toContainText('BroadcastFailed');
      await expect(notice).not.toContainText('Nothing was sent');
      await expect(notice).not.toContainText('The payment could not be prepared');
      await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
      await expect(
        page.getByTestId('passkey-send-review').getByRole('button', { name: 'Back', exact: true }),
      ).toBeVisible();
      await shootFitted(page, sendShot(viewport.tag, 'send-confirmed-error'), page.getByTestId('passkey-send-review'));
    });

    for (const submit of [
      {
        mode: 'submit-unknown',
        title: 'The payment may have been sent.',
        detail: 'Try again submits this same payment again.',
      },
      {
        mode: 'submit-refused',
        title: 'Another payment from your account is still being sent.',
        detail: 'Please wait until it is sent or has failed.',
      },
    ] as const) {
      test(`offers Try again of the signed payment after ${submit.mode} at ${viewport.width}×${viewport.height}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await openCameraFixture(page);
        await installHandbookSend(page, submit.mode);
        await registerUnlockedDesk(page);
        await openSend(page);
        const amount = await openSendAmount(page);
        await fillAmount(amount, '0.00015');
        await amount.getByRole('button', { name: 'Continue', exact: true }).click();
        const review = page.getByTestId('passkey-send-review');
        await review.getByRole('button', { name: 'Confirm and send' }).click();
        const notice = page.getByTestId('passkey-send-confirmed-error');
        await expect(notice).toContainText(submit.title);
        await expect(notice).toContainText(submit.detail);
        await expect(review.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
        await expect(review.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
        await shootFitted(page, sendShot(viewport.tag, `send-${submit.mode}`), review);
      });
    }

    test(`names the reason of a refused submit without wallet-api's sentence at ${viewport.width}×${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openCameraFixture(page);
      await installHandbookSend(page, 'submit-refused-reason');
      await registerUnlockedDesk(page);
      await openSend(page);
      const amount = await openSendAmount(page);
      await fillAmount(amount, '0.00015');
      await amount.getByRole('button', { name: 'Continue', exact: true }).click();
      const review = page.getByTestId('passkey-send-review');
      await review.getByRole('button', { name: 'Confirm and send' }).click();
      const notice = page.getByTestId('passkey-send-confirmed-error');
      await expect(notice).toContainText('The payment was refused.');
      await expect(notice).toContainText('This payment has expired. Nothing was sent. Please start it again.');
      await expect(notice).not.toContainText('PrepareExpired');
      // No sentence of wallet-api, so no retryable flag: a refusal of its own is final.
      await expect(review.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
      await expect(review.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
      await shootFitted(page, sendShot(viewport.tag, 'send-submit-refused-reason'), review);
    });
  }

  for (const viewport of [
    { height: 667, tag: 'h667' },
    { height: 560, tag: 'h560' },
  ]) {
    test(`shows receive with share at 390×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: viewport.height });
      await enableReceiveShare(page);
      await registerUnlockedDesk(page);
      await openReceive(page);
      const receive = walletPage(page, RECEIVE_PAGE);
      await expect(receive.getByTestId('passkey-receive-qr')).toBeVisible();
      await expect(receive.getByRole('button', { name: 'Copy' })).toBeVisible();
      await expect(receive.getByRole('button', { name: 'Share' })).toBeVisible();
      await shootReceive(
        page,
        `passkey-phone-receive-bitcoin-share-${viewport.tag}.png`,
        { width: 390, height: viewport.height },
        [
          ...(await pageControls(page, RECEIVE_PAGE)),
          receive.getByRole('button', { name: 'Copy' }),
          receive.getByRole('button', { name: 'Share' }),
          receive.getByRole('button', { name: 'Bank purchase' }),
          receive.getByTestId('passkey-receive-qr'),
        ],
      );
    });
  }

  test('shows the empty and filled address sheet', async ({ page }) => {
    await captureManualRecipient(page, 'desk');
  });

  test('shows the empty and filled address sheet on a phone', async ({ page }) => {
    await captureManualRecipient(page, 'phone');
  });

  test('keeps the wallet page bars inside a 390 phone without sideways scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCameraFixture(page);
    await registerUnlockedDesk(page);
    // The scroll container of the layout, not only the document, must not scroll sideways.
    const scroller = page.locator('#app-root > div.overflow-auto');
    const expectBar = async (title: string): Promise<void> => {
      const bar = walletPage(page, title).getByRole('button', { name: 'Back' }).locator('..');
      const box = await bar.boundingBox();
      if (box === null) throw new Error(`page bar of ${title} is missing`);
      expect(box.x).toBeGreaterThanOrEqual(-0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(390.5);
      expect(await scroller.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    };
    await openReceive(page);
    await expectBar(RECEIVE_PAGE);
    await walletPage(page, RECEIVE_PAGE).getByRole('button', { name: 'Back' }).click();
    await openSend(page);
    await expectBar(SEND_PAGE);
    await openSendAmount(page);
    await expectBar(SEND_PAGE);
  });

  test('shows the revocation error inside the dialog when wallet-api rejects it', async ({ page }) => {
    await registerUnlockedDesk(page);
    await page.route('**/v1/wallet/**/revoke/finish', (route) =>
      fulfillJson(route, { statusCode: 400, code: 'PasskeyInvalid', message: 'The passkey was not accepted.' }, 400),
    );
    await openRevoke(page);
    await page.getByLabel('I understand that this cannot be undone.').check();
    await page.getByRole('button', { name: 'Block', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    const alert = dialog.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toBeInViewport();
    const titleBar = dialog.getByRole('heading', { name: 'Block passkey' }).locator('..');
    await expect
      .poll(async () => {
        const alertBox = await alert.boundingBox();
        const titleBox = await titleBar.boundingBox();
        return alertBox && titleBox ? alertBox.y - (titleBox.y + titleBox.height) : -1;
      })
      .toBeGreaterThanOrEqual(0);
    await expect(page).toHaveScreenshot('passkey-desk-revoke-active.png', { fullPage: true });
  });

  test('shows and hides recovery words from the fixed authenticator output', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: /Export recovery phrase/ }).click();
    // Six warnings, each confirmed on its own; the passkey is asked for the words only after that.
    const dialog = page.getByRole('dialog', { name: 'Export recovery phrase' });
    const reveal = dialog.getByRole('button', { name: 'Show recovery phrase' });
    await expect(dialog.getByTestId('passkey-recovery-warnings')).toBeVisible();
    await expect(reveal).toBeDisabled();
    await expectPrimaryLook(reveal, false);
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-desk-recovery-warnings.png', { fullPage: true });
    const boxes = dialog.getByRole('checkbox');
    await expect(boxes).toHaveCount(6);
    for (let index = 0; index < 6; index++) await boxes.nth(index).check();
    await expect(reveal).toBeEnabled();
    await expectPrimaryLook(reveal, true);
    await expect(page).toHaveScreenshot('passkey-desk-recovery-confirmed.png', { fullPage: true });
    await reveal.click();
    await expect(page.getByTestId('passkey-recovery-reminder')).toBeVisible();
    await expectRevealedRecoveryWords(page);
    await expect(dialog.getByRole('heading', { name: 'Your 12 recovery words' })).toBeFocused();
    await expect.poll(() => dialog.evaluate((node) => node.scrollTop)).toBe(0);
    await expect(page).toHaveScreenshot('passkey-desk-recovery.png', { fullPage: true, ...maskRecoveryWords(page) });
    await runRecoverySelfCheck(page, dialog, 'passkey-desk-recovery', true);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-desk-recovery-hidden.png', { fullPage: true });
  });

  test('reloads the wallet-api data', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Data reloaded.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Check addresses/ })).toHaveCount(0);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-desk-reload.png', { fullPage: true });
  });

  test('shows the passkeys of this wallet-api account', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByText('Passkeys on this account: 1.', { exact: true })).toBeVisible();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-desk-credential.png', { fullPage: true });
  });

  test('records a diagnostic', async ({ page }) => {
    await registerUnlockedDesk(page);
    await openSettings(page);
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Record a diagnostic' }).click();
    await expect(page.getByText('Diagnostic recorded.', { exact: true })).toBeVisible();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-desk-diagnostic.png', { fullPage: true });
  });
});

test.describe('Passkey wallet design', () => {
  async function openWallet(page: Page): Promise<void> {
    await openDesk(page, 'unlocked', true);
    await registerThroughGuidance(page);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await page.getByRole('link', { name: 'Wallet home' }).click();
    await expect(page).toHaveURL(/\/wallet(?:\?|$)/);
  }

  async function expectRoundTrack(track: Locator): Promise<void> {
    await expect(track).toHaveCSS('height', '36px');
    await expect(track).toHaveCSS('border-radius', '999px');
    const options = track.getByRole('button');
    for (const option of [options.first(), options.last()]) {
      await option.click();
      await expect(option).toHaveAttribute('aria-pressed', 'true');
      await expect
        .poll(() =>
          option.evaluate((button) => {
            const group = button.parentElement;
            if (!group) throw new Error('Choice has no track');
            const bounds = group.getBoundingClientRect();
            const box = button.getBoundingClientRect();
            const marker = getComputedStyle(button, '::after');
            const hit = getComputedStyle(button, '::before');
            return {
              round: marker.borderRadius === '999px',
              inside:
                marker.content !== 'none' &&
                marker.transform === 'none' &&
                marker.translate === 'none' &&
                parseFloat(marker.opacity) > 0 &&
                box.left + parseFloat(marker.left) >= bounds.left &&
                box.right - parseFloat(marker.right) <= bounds.right &&
                box.top + parseFloat(marker.top) >= bounds.top &&
                box.bottom - parseFloat(marker.bottom) <= bounds.bottom,
              hitHeight: box.height - parseFloat(hit.top) - parseFloat(hit.bottom),
              fits: Array.from(group.querySelectorAll('button')).every(
                (item) => item.scrollWidth <= item.clientWidth + 1,
              ),
            };
          }),
        )
        .toEqual({ round: true, inside: true, hitHeight: 44, fits: true });
    }
  }

  for (const width of [320, 390, 1280]) {
    test(`keeps the ground, controls and sheet in the wallet at ${width}px`, async ({ page }) => {
      const height = width === 320 ? 568 : 844;
      await page.setViewportSize({ width, height });
      await openWallet(page);
      const ground = 'rgb(242, 242, 247)';
      await expect(page.locator('.dfx-wallet-scroll')).toHaveCSS('background-color', ground);
      const edge = await page.evaluate(() => {
        function backgroundAt(y: number) {
          let node = document.elementFromPoint(1, y);
          while (node && getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)') node = node.parentElement;
          return node && getComputedStyle(node).backgroundColor;
        }
        return [backgroundAt(innerHeight - 1), backgroundAt(innerHeight - 44)];
      });
      expect(edge).toEqual([ground, ground]);
      const settings = page.getByRole('button', { name: 'Settings' });
      await expect(page.locator('main header')).toHaveCSS('border-radius', '26px');
      const assets = page.locator('#passkey-assets-heading + div');
      await expect(assets).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(assets).toHaveCSS('border-radius', '26px');
      await expect(settings).toHaveCSS('height', '44px');
      await expect(settings).toHaveCSS('border-radius', '999px');
      if (width < 640) await expect(settings).toHaveCSS('width', '44px');
      const period = page.getByRole('group', { name: 'Period' });
      await expectRoundTrack(period);
      if (width === 390) {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        const periods = period.getByRole('button');
        for (const end of [periods.first(), periods.last()]) {
          await end.hover();
          await page.mouse.down();
          try {
            const lens = period.locator('[data-glass-lens-layer="clip"]');
            await expect(lens).toBeAttached();
            await expect(lens).toHaveCSS('border-radius', '999px');
            await expect(lens).toHaveCSS('overflow', 'hidden');
            await expect
              .poll(() =>
                lens.evaluate((node) => {
                  const track = node.parentElement?.getBoundingClientRect();
                  const clip = node.getBoundingClientRect();
                  return track && clip.left >= track.left - 1 && clip.right <= track.right + 1;
                }),
              )
              .toBe(true);
          } finally {
            await page.mouse.up();
          }
        }
      }
      await settings.click();
      const dialog = page.getByRole('dialog', { name: 'Settings' });
      await expect(dialog).toHaveCSS('border-radius', '32px');
      await expect(dialog).toHaveCSS('background-color', ground);
      const box = await dialog.boundingBox();
      if (!box) throw new Error('Settings sheet is missing');
      expect(box.width).toBe(Math.min(520, width - 16));
      expect(box.x).toBe((width - box.width) / 2);
      expect(box.y).toBeGreaterThanOrEqual(8);
      if (width < 640) expect(height - box.y - box.height).toBeCloseTo(8, 0);
      const close = dialog.getByRole('button', { name: 'Close', exact: true });
      const head = await close.boundingBox();
      if (!head) throw new Error('Sheet close button is missing');
      expect(head.x - box.x).toBeCloseTo(16, 0);
      expect(head.y - box.y).toBeCloseTo(16, 0);
      expect(head.width).toBe(44);
      expect(head.height).toBe(44);
      await expect(close).toHaveCSS('border-radius', '50%');
      await expectRoundTrack(dialog.getByRole('group', { name: 'Currency' }));
      const language = dialog.getByRole('group', { name: 'Language' });
      await expect(language).toHaveCSS('height', '36px');
      await expect(language).toHaveCSS('border-radius', '999px');
      const labels = language.getByRole('button');
      await expect(labels).toHaveCount(4);
      const fits = await labels.evaluateAll((items) =>
        items.every((node) => {
          const track = node.parentElement!.getBoundingClientRect();
          const cell = node.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(node);
          const lines = Array.from(range.getClientRects()).filter((rect) => rect.width > 0);
          return (
            lines.length === 1 &&
            lines[0].left >= Math.max(cell.left, track.left) - 1 &&
            lines[0].right <= Math.min(cell.right, track.right) + 1 &&
            lines[0].top >= track.top - 1 &&
            lines[0].bottom <= track.bottom + 1
          );
        }),
      );
      expect(fits).toBe(true);
      await dialog.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      await expect(close).toBeInViewport();
      expect(await close.boundingBox()).toEqual(head);
      expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      if (width === 390) {
        await page.emulateMedia({ forcedColors: 'active' });
        for (const surface of [assets, language, dialog]) await expect(surface).toHaveCSS('outline-style', 'solid');
      }
    });
  }

  test('keeps eight painted pixels between both curved ends and the scan circle', async ({ page }) => {
    await openWallet(page);
    const dock = page.getByRole('navigation', { name: 'Actions' });
    await expect(dock.getByRole('button', { name: 'Receive or buy' })).toBeEnabled();
    // Keep the real outlines, mirroring and paint boxes. Flat colours remove shadow and backdrop from the measurement.
    await page.addStyleTag({
      content: `
      .passkey-home-dock { background: white !important; }
      .passkey-home-dock::before { display: none !important; }
      .passkey-home-dock > button { filter: none !important; }
      .passkey-home-dock > button > * { visibility: hidden !important; }
      .passkey-home-dock > button::after, .passkey-home-dock > .passkey-home-dock-action::before {
        background: black !important;
        box-shadow: none !important;
      }
    `,
    });
    for (const width of [320, 352, 390, 552, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const pixels = await dock.screenshot({ scale: 'css' });
      const edges = await page.evaluate(async (png) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Cannot read the dock pixels');
        ctx.drawImage(image, 0, 0);
        const { data } = ctx.getImageData(0, 0, image.width, image.height);
        return [-23, 0, 23].flatMap((height) =>
          [-1, 1].map((side) => {
            const y = Math.floor(image.height / 2) + height;
            const middle = Math.floor(image.width / 2);
            const white = (x: number) => data[(y * image.width + middle + (side < 0 ? -1 - x : x)) * 4] > 127;
            let x = 0;
            while (x < 44 && !white(x)) x++;
            const circle = Math.hypot(x, height + 0.5);
            while (x < 44 && white(x)) x++;
            return { circle, gap: Math.hypot(x, height + 0.5) - circle };
          }),
        );
      }, pixels.toString('base64'));
      for (const { circle, gap } of edges) {
        expect(Math.abs(circle - 28.8)).toBeLessThanOrEqual(1);
        // The gap subtracts two edges, each read to within one pixel.
        expect(Math.abs(gap - 8)).toBeLessThanOrEqual(2);
      }
    }
  });

  test('ignores clicks on Buy until the Receive sheet finishes opening', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.clock.install();
    await openWallet(page);
    let signIns = 0;
    await page.route('**/v1/auth/signMessage*', (route) => {
      signIns += 1;
      return route.fallback();
    });
    const trigger = page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Receive or buy' });
    await expect(trigger).toBeEnabled();
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    const url = page.url();
    await trigger.click();
    const sheet = page.getByRole('dialog', { name: 'Receive' });
    await expect(sheet).toBeVisible();
    // An option that cannot be used yet has no role: the test finds it by its text, as a finger does by its place.
    const buy = await sheet.locator('button').filter({ hasText: /^Buy/ }).boundingBox();
    if (!buy) throw new Error('Buy is missing');
    const pressBuy = () => page.mouse.click(buy.x + buy.width / 2, buy.y + buy.height / 2);
    for (const wait of [0, 429]) {
      await page.clock.runFor(wait);
      await pressBuy();
      await expect(sheet).toBeVisible();
      expect(page.url()).toBe(url);
      expect(signIns).toBe(0);
    }
    await page.clock.runFor(1);
    await pressBuy();
    await expect(page.locator('[data-glass="choice-out"]')).toBeVisible();
    await page.clock.runFor(330);
    await expect(sheet).not.toBeAttached();
    await page.clock.resume();
    await expect.poll(() => signIns).toBeGreaterThan(0);
  });

  test('blocks the next dock tap while the sheet shrinks back to its trigger', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.clock.install();
    await openWallet(page);
    const dock = page.getByRole('navigation', { name: 'Actions' });
    const trigger = dock.getByRole('button', { name: 'Receive or buy' });
    await expect(trigger).toBeEnabled();
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    const shadow = () => trigger.evaluate((node) => getComputedStyle(node).getPropertyValue('--dock-shadow'));
    const resting = await shadow();
    const other = dock.getByRole('button', { name: 'Send or sell' });
    await trigger.click();
    expect(await shadow()).not.toBe(resting);
    const dialog = page.getByRole('dialog', { name: 'Receive' });
    await expect(dialog).toBeVisible();
    await page.clock.runFor(90);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(trigger).not.toHaveAttribute('data-choice-pressed');
    expect(await shadow()).toBe(resting);
    const position = await other.boundingBox();
    if (!position) throw new Error('Send is missing');
    await page.keyboard.press('Escape');
    const closing = page.locator('[data-glass="choice-out"]');
    await expect(closing).toBeVisible();
    await page.mouse.click(position.x + position.width / 2, position.y + position.height / 2);
    await expect(other).toHaveAttribute('aria-expanded', 'false');
    const motion = await closing.evaluate((veil) => {
      const panel = veil.querySelector('[role="dialog"]') as HTMLElement;
      const animations = veil.getAnimations({ subtree: true });
      const sample = (ms: number) => {
        for (const animation of animations) {
          animation.pause();
          animation.currentTime = ms;
        }
        const surface = getComputedStyle(panel, '::before');
        return {
          y: surface.transform === 'none' ? 0 : new DOMMatrixReadOnly(surface.transform).m42,
          clip: surface.clipPath,
          veil: Number(getComputedStyle(veil, '::before').opacity),
          label: Number(getComputedStyle(panel.firstElementChild as Element).opacity),
        };
      };
      return [sample(0), sample(60), sample(120), sample(240), sample(330)];
    });
    const [start, fade, early, late, end] = motion;
    expect(start.y).toBe(0);
    expect(start.label).toBe(1);
    expect(fade.label).toBeGreaterThan(0);
    expect(fade.label).toBeLessThan(1);
    expect(early.label).toBe(0);
    expect(early.y).toBeGreaterThan(0);
    expect(late.y).toBeGreaterThan(early.y);
    expect(late.y).toBeLessThan(end.y);
    expect(late.clip).not.toBe(early.clip);
    expect(early.veil).toBeGreaterThan(late.veil);
    expect(late.veil).toBeGreaterThan(0);
    expect(end.veil).toBe(0);
    await page.clock.runFor(330);
    await expect(closing).not.toBeAttached();
    await page.clock.resume();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await other.click();
    await expect(page.getByRole('dialog', { name: 'Send' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(closing).not.toBeAttached();
    await expect(other).toBeFocused();
  });

  for (const [device, width, height] of [
    ['phone', 390, 844],
    ['desk', 1280, 720],
  ] as const) {
    test(`shows the bank options and both action sheets on ${device}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openWallet(page);
      const dock = page.getByRole('navigation', { name: 'Actions' });
      const receive = dock.getByRole('button', { name: 'Receive or buy' });
      const send = dock.getByRole('button', { name: 'Send or sell' });
      await expect(receive).toBeEnabled();
      await expect(send).toBeEnabled();
      await expect(page).toHaveScreenshot(`passkey-dock-bank-${device}.png`);
      await receive.click();
      const sheet = page.getByRole('dialog');
      await expect(sheet.getByRole('button', { name: /^Buy / })).toBeVisible();
      await expect(sheet).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(sheet).toHaveCSS('border-radius', '32px');
      await expect
        .poll(() => sheet.evaluate((panel) => getComputedStyle(panel, '::before').backgroundColor))
        .toBe('rgb(242, 242, 247)');
      await waitForGlassRest(page);
      await expect(page).toHaveScreenshot(`passkey-choice-receive-${device}.png`);
      await page.mouse.click(4, 4);
      await expect(page.locator('[data-glass="choice-out"]')).toHaveCount(0);
      await expect(sheet).not.toBeAttached();
      await expect(receive).toBeFocused();
      await send.click();
      await expect(sheet.getByRole('button', { name: /^Send to a contact/ })).toBeDisabled();
      await waitForGlassRest(page);
      await expect(page).toHaveScreenshot(`passkey-choice-send-${device}.png`);
    });
  }

  test('keeps the dock at the bottom and returns focus to the control that opened Send', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCameraFixture(page, true);
    await openWallet(page);
    const dock = page.getByRole('navigation', { name: 'Actions' });
    const scan = dock.getByRole('button', { name: 'Scan', exact: true });
    const sendButton = dock.getByRole('button', { name: /^Send( or sell)?$/ });
    const receive = dock.getByRole('button', { name: /^Receive( or buy)?$/ });
    await expect(dock).toHaveCSS('position', 'fixed');
    const [dockBox, scanBox, receiveBox, sendBox] = await Promise.all(
      [dock, scan, receive, sendButton].map((control) => control.boundingBox()),
    );
    if (!dockBox || !scanBox || !receiveBox || !sendBox) throw new Error('Wallet dock geometry is missing');
    expect(dockBox.y + dockBox.height).toBeCloseTo(828, 0);
    expect(scanBox.width).toBeCloseTo(57.6, 1);
    expect(scanBox.y).toBeCloseTo(dockBox.y, 1);
    expect(receiveBox.height).toBe(52);
    expect(sendBox.height).toBe(52);
    expect(scanBox.x + scanBox.width / 2).toBeCloseTo(dockBox.x + dockBox.width / 2, 0);
    expect(receiveBox.x + receiveBox.width).toBeLessThan(scanBox.x);
    expect(sendBox.x).toBeGreaterThan(scanBox.x + scanBox.width);
    for (const pill of [receive, sendButton]) {
      const surface = await pill.evaluate((node) => {
        const glass = getComputedStyle(node, '::after');
        return { outline: glass.clipPath, shape: glass.borderTopLeftRadius };
      });
      expect(surface.outline).toMatch(/^polygon\(/);
      expect(surface.shape).toBe('26px');
    }
    await expect(page.locator('main').filter({ has: dock })).toHaveCSS('padding-bottom', '32px');

    await receive.hover();
    await page.mouse.down();
    await expect(receive).toHaveAttribute('data-glass-pressed', '');
    await expect(receive).toHaveCSS('transform', 'none');
    await expect.poll(() => receive.evaluate((node) => getComputedStyle(node, '::after').transform)).toBe('none');
    expect(await receive.boundingBox()).toEqual(receiveBox);
    await page.mouse.up();
    await expect(page.getByRole('dialog', { name: 'Receive' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(receive).toBeFocused();
    await expect(page.locator('[data-glass="choice-out"]')).toHaveCount(0);
    await scan.click();
    await expect(page).toHaveURL(/\/wallet\/send\?feature=Passkey(?:&|$)/);
    const send = walletPage(page, SEND_PAGE);
    await expect(send.getByTestId('passkey-send-scan')).toHaveJSProperty('videoWidth', 64);
    await expectSendCameraReach(send, true);
    const cover = await page.addStyleTag({ content: '.passkey-send-tiles { background: white !important }' });
    expect(await cameraThroughCapsule(send)).toBe(false);
    await cover.evaluate((node) => node.remove());
    await expectSendCameraReach(send, true);
    await expect(send.getByRole('button', { name: 'Back' })).toHaveCSS('color', 'rgb(7, 36, 64)');
    await send.getByRole('button', { name: 'Back' }).click();
    await expect(scan).toBeFocused();
    await page.goForward();
    await expect(send).toBeVisible();
    await page.goBack();
    await expect(scan).toBeFocused();
    await openSend(page);
    await send.getByRole('button', { name: 'Back' }).click();
    await expect(sendButton).toBeFocused();
    await page.emulateMedia({ forcedColors: 'active' });
    await expect(receive).toHaveCSS('--dock-rim', 'ButtonText');
    await expect(sendButton).toHaveCSS('--dock-rim', 'ButtonText');
  });

  test('shows the wallet, expanded addresses and settings', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByTestId('passkey-test-value')).toBeVisible();
    // The portfolio chart (wallet-api feature portfolioHistory, on in the mocked config) shows on the collapsed card.
    await expect(page.getByTestId('passkey-portfolio-chart')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Period' })).toBeVisible();
    // The card header sits inside main, so it has no banner role.
    const card = page.locator('main header');
    const box = await card.boundingBox();
    if (box === null) throw new Error('wallet card is missing');
    // The standalone design pads the page by 16 px on a phone; the card keeps its top offset.
    expect(Math.abs(box.x - 16)).toBeLessThan(2);
    expect(Math.abs(box.y - 12)).toBeLessThan(2);
    expect(Math.abs(box.width - 358)).toBeLessThan(2);
    // The card holds the portfolio chart and its periods; with the asset list it has no Show wallet strip (48 px).
    expect(box.height).toBeGreaterThan(352);
    expect(box.height).toBeLessThan(472);
    const pad = await card.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        top: style.paddingTop,
        right: style.paddingRight,
        bottom: style.paddingBottom,
        left: style.paddingLeft,
      };
    });
    expect(pad).toEqual({ top: '20px', right: '20px', bottom: '20px', left: '20px' });
    await expect(page.getByRole('button', { name: 'Show wallet' })).toHaveCount(0);
    const settings = page.getByRole('button', { name: 'Settings' });
    const settingsBox = await settings.boundingBox();
    if (settingsBox === null) throw new Error('settings button is missing');
    expect(settingsBox.width).toBeLessThanOrEqual(48);
    await expect(card.getByText('Wallet', { exact: true })).toHaveClass('sr-only');
    await expect(card.locator('h1 .w-px')).toHaveCount(0);
    const weights = await page.evaluate(() => {
      const weight = (selector: string): string => {
        const node = document.querySelector(selector);
        return node ? getComputedStyle(node).fontWeight : '';
      };
      const wallet = document.querySelector('main h1 .sr-only');
      return {
        wallet: wallet?.textContent,
        integer: weight('.text-4xl'),
        fraction: weight('.text-xl'),
        assetRow: weight('[data-testid="passkey-asset-row"] button[aria-expanded]'),
        receive: weight('nav[aria-label="Actions"] button'),
        history: weight('section[aria-label="History"] h2'),
      };
    });
    expect(weights).toEqual({
      wallet: 'Wallet',
      integer: '700',
      fraction: '400',
      assetRow: '400',
      receive: '600',
      history: '700',
    });
    // The asset list starts on the first screen, between the card and the history.
    const assetsBox = await page.getByRole('heading', { name: 'Your assets', level: 2 }).boundingBox();
    const historyBox = await page.getByRole('heading', { name: 'History', level: 2 }).boundingBox();
    if (assetsBox === null || historyBox === null) throw new Error('asset or history heading is missing');
    expect(assetsBox.y).toBeGreaterThan(box.y + box.height);
    expect(assetsBox.y).toBeLessThan(844);
    expect(historyBox.y).toBeGreaterThan(assetsBox.y);
    await page.setViewportSize({ width: 1280, height: 800 });
    const wide = await card.boundingBox();
    const wideSettings = await settings.boundingBox();
    if (wide === null || wideSettings === null) throw new Error('wide wallet card is missing');
    expect(Math.abs(wide.x - 380)).toBeLessThan(2);
    expect(Math.abs(wide.y - 12)).toBeLessThan(2);
    expect(Math.abs(wide.width - 520)).toBeLessThan(2);
    expect(wideSettings.width).toBeGreaterThan(80);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const restored = await card.boundingBox();
    if (restored === null) throw new Error('wallet card is missing after restoring 390');
    expect(Math.abs(restored.x - 16)).toBeLessThan(2);
    expect(Math.abs(restored.y - 12)).toBeLessThan(2);
    expect(Math.abs(restored.width - 358)).toBeLessThan(2);
    await expect(page).toHaveScreenshot('passkey-wallet-start.png');
    // No address section of its own: the address is inside the Bitcoin asset row, collapsed at first.
    await expect(page.getByText('Addresses', { exact: true })).toHaveCount(0);
    await expect(page.locator('li [title]')).toHaveCount(0);
    const bitcoin = page.getByTestId('passkey-asset-row').filter({ hasText: '0.0015 BTC' });
    await bitcoin.getByRole('button', { name: /^Bitcoin/ }).click();
    await expect(bitcoin.getByRole('button', { name: /^Bitcoin/ })).toHaveAttribute('aria-expanded', 'true');
    const copyAddress = bitcoin.getByRole('button', { name: 'Copy address Bitcoin Regtest' });
    await expect(copyAddress).toBeVisible();
    await expect(copyAddress).toHaveCSS('border-radius', '50%');
    await expectBitcoinOnlyRows(page);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-expanded.png');
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-settings.png');
  });

  test('shows the expanded wallet when the Bitcoin derivation fails', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyReceiveError = 'bitcoin';
    });
    await openWallet(page);
    await page
      .getByTestId('passkey-asset-row')
      .getByRole('button', { name: /^Bitcoin/ })
      .click();
    await expect(page.locator('li [title]')).toHaveCount(0);
    await expect(page.getByText('Something went wrong. Your bitcoin is safe. Please try again.')).toBeVisible();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-expanded-receive-error.png');
  });

  test('shows the danger zone of the settings', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    // Closed at first: only its heading, a button, shows; Block passkey appears once it is opened.
    const danger = dialog.getByRole('button', { name: 'Danger zone' });
    await expect(danger).toHaveAttribute('aria-expanded', 'false');
    await expect(dialog.getByRole('button', { name: 'Block passkey' })).toBeHidden();
    await danger.click();
    await expect(danger).toHaveAttribute('aria-expanded', 'true');
    const blockPasskey = dialog.getByRole('button', { name: 'Block passkey' });
    await blockPasskey.scrollIntoViewIfNeeded();
    await expect(blockPasskey).toBeInViewport();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-settings-danger.png');
  });

  test('shows the Export group of the settings with the recovery phrase and the way out of DFX', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    // Owner order of 2026-12-15: the recovery phrase and the way out of DFX sit under Export, which starts closed and
    // opens in place above Help and the closed danger zone; there is no group Advanced any more.
    await expect(dialog.getByRole('button', { name: 'Advanced' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: /Open your wallet outside DFX/ })).toBeHidden();
    const exportGroup = dialog.getByRole('button', { name: 'Export', exact: true });
    await expect(exportGroup).toHaveAttribute('aria-expanded', 'false');
    await exportGroup.click();
    await expect(exportGroup).toHaveAttribute('aria-expanded', 'true');
    await expect(dialog.getByRole('button', { name: 'Export recovery phrase' })).toBeVisible();
    const exit = dialog.getByRole('button', { name: /Open your wallet outside DFX/ });
    await exit.scrollIntoViewIfNeeded();
    await expect(exit).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Danger zone' })).toHaveAttribute('aria-expanded', 'false');
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-settings-export.png');
  });

  // M-05: the block sheet warns only when wallet-api marks the last active passkey (`lastActive`) and asks again when
  // wallet-api answers 409 LastCredential because another passkey was blocked meanwhile.
  test('shows the block sheet without the last-passkey warning while another passkey stays active', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.route('**/v1/wallet/credentials', (route) =>
      fulfillJson(route, [
        {
          id: 'this',
          backupEligible: true,
          backedUp: true,
          revokedAt: null,
          createdAt: '2026-12-01T00:00:00.000Z',
          lastActive: false,
        },
        {
          id: 'other',
          backupEligible: true,
          backedUp: true,
          revokedAt: null,
          createdAt: '2026-11-01T00:00:00.000Z',
          lastActive: false,
        },
      ]),
    );
    const credentials = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/credentials'));
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await credentials;
    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    await expect(dialog.getByTestId('passkey-revoke-last')).toHaveCount(0);
    await expect(page).toHaveScreenshot('passkey-wallet-revoke-other-active.png');

    await page.route('**/v1/wallet/revoke/finish', (route) =>
      fulfillJson(route, { statusCode: 409, code: 'LastCredential', message: 'LastCredential' }, 409),
    );
    await dialog.getByLabel('I understand that this cannot be undone.').check();
    await dialog.getByRole('button', { name: 'Block', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'This is now your only passkey. Read the warning and confirm again.',
    );
    await expect(dialog.getByTestId('passkey-revoke-last')).toBeVisible();
    await expect(dialog.getByLabel('I understand that this cannot be undone.')).not.toBeChecked();
    await expect(page).toHaveScreenshot('passkey-wallet-revoke-now-last.png');
  });

  test('keeps the words button of the last-passkey warning disabled while the block runs', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    const dialog = page.getByRole('dialog', { name: 'Block passkey' });
    await expect(dialog.getByTestId('passkey-revoke-last')).toBeVisible();
    // wallet-api does not answer yet: the sheet stays busy.
    await page.route('**/v1/wallet/revoke/finish', () => undefined);
    await dialog.getByLabel('I understand that this cannot be undone.').check();
    await dialog.getByRole('button', { name: 'Block', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Show recovery words now' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Block', exact: true })).toBeDisabled();
    await expect(page).toHaveScreenshot('passkey-wallet-revoke-last-busy.png');
  });

  test('shows the currency and language choice of the settings', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog.getByRole('group', { name: 'Currency' })).toBeVisible();
    await expect(dialog.getByRole('group', { name: 'Language' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'CHF', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByRole('button', { name: 'English', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByRole('button', { name: 'Deutsch', exact: true })).toBeVisible();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-settings-display.png');
  });

  test('shows the wallet with EUR selected', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    const eur = dialog.getByRole('button', { name: 'EUR', exact: true });
    await eur.click();
    await expect(eur).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('button', { name: 'Close' }).first().click();
    // The portfolio total the spec answers for EUR, marked as a test value.
    await expect(page.getByRole('button', { name: /Total balance/ })).toContainText(String(DESK_FIAT.eur));
    await expect(page.getByTestId('passkey-test-value')).toBeVisible();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-start-eur.png');
  });

  test('shows an empty transaction history from test props', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyHistory = {
        items: [],
        hasMore: false,
        loadMore: async () => undefined,
      };
    });
    await openWallet(page);
    await expect(page.getByText('No transactions yet.', { exact: true })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-history-empty.png', { fullPage: true });
  });

  test('shows populated transaction history before and after show more', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyHistory = {
        items: [
          {
            type: 'buy',
            direction: 'in',
            title: 'Bitcoin purchase',
            date: '6 Nov 2026',
            amount: '+0.01 BTC',
            fiatValue: 'CHF 500',
          },
          {
            type: 'receive',
            direction: 'in',
            title: 'Received Bitcoin',
            date: '5 Nov 2026',
            amount: '+0.001 BTC',
            fiatValue: 'CHF 50',
          },
          {
            type: 'send',
            direction: 'out',
            title: 'Sent Bitcoin',
            date: '4 Nov 2026',
            amount: '-0.001 BTC',
            fiatValue: 'CHF 50',
            pending: true,
          },
          {
            type: 'swap',
            direction: 'in',
            title: 'Swap',
            date: '3 Nov 2026',
            amount: '+0.01 ETH',
            fiatValue: 'CHF 30',
          },
          {
            type: 'sell',
            direction: 'out',
            title: 'Bitcoin sale',
            date: '2 Nov 2026',
            amount: '-0.002 BTC',
            fiatValue: 'CHF 100',
          },
          {
            type: 'pay',
            direction: 'out',
            title: 'Payment',
            date: '1 Nov 2026',
            amount: '-0.0001 BTC',
            fiatValue: 'CHF 5',
          },
        ],
        hasMore: false,
        loadMore: async () => undefined,
      };
    });
    await openWallet(page);
    await expect(page.getByText('Bitcoin purchase')).toHaveClass('sr-only');
    await expect(page.getByText('Payout pending')).toHaveCount(0);
    const showMore = page.getByRole('button', { name: 'Show more' });
    const historyCard = page.locator('.passkey-history-card');
    await expect(historyCard).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(historyCard).toHaveCSS('border-radius', '26px');
    await expect(historyCard.getByTestId('passkey-history-row')).toHaveCount(2);
    await expect(historyCard.getByRole('button', { name: 'Show more' })).toHaveCSS('border-top-style', 'solid');
    await expect(page.getByTestId('passkey-history-row')).toHaveCount(2);
    await showMore.scrollIntoViewIfNeeded();
    await expect(showMore).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-wallet-history-populated.png', { fullPage: true });
    await showMore.click();
    await expect(page.getByText('Payout pending')).toBeVisible();
    await expect(page.getByText('Payment', { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-history-row')).toHaveCount(6);
    const showLess = page.getByRole('button', { name: 'Show less' });
    await expect(showLess).toHaveAttribute('aria-expanded', 'true');
    const historyId = await page.getByRole('region', { name: 'History' }).evaluate((node) => node.id);
    await expect(showLess).toHaveAttribute('aria-controls', historyId);
    await expect(page.getByText('Payment', { exact: true })).toHaveClass(/text-dfxGray-800/);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-history-expanded.png', { fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(historyCard.getByTestId('passkey-history-row')).toHaveCount(6);
    await expect(historyCard.getByRole('button', { name: 'Show less' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-history-expanded-desk.png', { fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    const scrollport = page.locator('#app-root > div.overflow-auto');
    await scrollport.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    const [scan, historyEnd] = await Promise.all([
      page.getByRole('button', { name: 'Scan', exact: true }).boundingBox(),
      page.getByText('That is all your transactions.', { exact: true }).boundingBox(),
    ]);
    if (!scan || !historyEnd) throw new Error('Scan button or end of history is missing');
    expect(historyEnd.y + historyEnd.height).toBeLessThan(scan.y);
    await showLess.scrollIntoViewIfNeeded();
    await showLess.click();
    await expect(page.getByTestId('passkey-history-row')).toHaveCount(2);
    await expect(showMore).toHaveAttribute('aria-expanded', 'false');
  });

  test('shows the balance from test props', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyBalance = { chf: 12345.67, eur: 11890.2 };
    });
    await openWallet(page);
    // The history comes from the wallet-api account, so no placeholder remains.
    await expect(page.getByText('Received Bitcoin', { exact: true })).toHaveClass('sr-only');
    await expect(page.getByText('Not available yet')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Total balance/ })).toContainText('12,345');
    await expect(page).toHaveScreenshot('passkey-wallet-balance.png');
  });

  test('shows several registry assets of the portfolio', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDesk(page, 'unlocked', true);
    await installPortfolioRoutes(page, 'assets');
    await registerThroughGuidance(page);
    await expect(page.getByText('0.0015 BTC', { exact: true })).toBeVisible();
    await expect(page.getByText('0.25 ETH', { exact: true })).toBeVisible();
    // Only the row of the wallet's own Bitcoin network expands to its address; Ethereum is off in the fixture.
    const rows = page.getByTestId('passkey-asset-row');
    await expect(rows.filter({ hasText: '0.0005 BTC' }).getByRole('button')).toHaveCount(0);
    await expect(rows.filter({ hasText: '0.25 ETH' }).getByRole('button')).toHaveCount(0);
    await rows
      .filter({ hasText: '0.0015 BTC' })
      .getByRole('button', { name: /^Bitcoin/ })
      .click();
    await expectBitcoinOnlyRows(page);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-assets.png', { fullPage: true });
  });

  test('shows a failed history page from test props', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyHistory = {
        items: [
          {
            type: 'buy',
            direction: 'in',
            title: 'Bitcoin purchase',
            date: '6 Nov 2026',
            amount: '+0.01 BTC',
            fiatValue: 'CHF 500',
          },
          {
            type: 'receive',
            direction: 'in',
            title: 'Received Bitcoin',
            date: '5 Nov 2026',
            amount: '+0.001 BTC',
            fiatValue: 'CHF 50',
          },
        ],
        hasMore: true,
        loadMore: () => Promise.reject(new Error('offline')),
      };
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect(page.getByText('Could not load transactions.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-history-error.png', { fullPage: true });
  });

  test('shows a pending history page from test props', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as unknown as HistoryWindow).__dfxHandbookPasskeyHistory = {
        items: [
          {
            type: 'buy',
            direction: 'in',
            title: 'Bitcoin purchase',
            date: '6 Nov 2026',
            amount: '+0.01 BTC',
            fiatValue: 'CHF 500',
          },
          {
            type: 'receive',
            direction: 'in',
            title: 'Received Bitcoin',
            date: '5 Nov 2026',
            amount: '+0.001 BTC',
            fiatValue: 'CHF 50',
          },
        ],
        hasMore: true,
        loadMore: () => new Promise<void>(() => undefined),
      };
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect(page.getByLabel('Loading more transactions')).toBeVisible();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-wallet-history-loading.png', { fullPage: true });
  });

  test('shows recovery words and revocation confirmation', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: /Export recovery phrase/ }).click();
    const wordsDialog = page.getByRole('dialog', { name: 'Export recovery phrase' });
    await expect(page).toHaveScreenshot('passkey-wallet-words-warnings.png');
    const boxes = wordsDialog.getByRole('checkbox');
    await expect(boxes).toHaveCount(6);
    for (let index = 0; index < 6; index++) await boxes.nth(index).check();
    await wordsDialog.getByRole('button', { name: 'Show recovery phrase' }).click();
    await expectRevealedRecoveryWords(page);
    await expect(page).toHaveScreenshot('passkey-wallet-words.png', maskRecoveryWords(page));
    await runRecoverySelfCheck(page, wordsDialog, 'passkey-wallet-words', false);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await expect(page.getByRole('dialog', { name: 'Block passkey' })).toBeVisible();
    // The routes list one active passkey: the sheet warns that only the 12 words remain and offers them.
    await expect(page.getByTestId('passkey-revoke-last')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show recovery words now' })).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-revoke.png');
  });

  test('shows the wallet-outside-DFX sheet and its watch-only QR code', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: /Open your wallet outside DFX/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Open your wallet outside DFX' });
    await expect(dialog.getByRole('link', { name: 'Read the step-by-step guide' })).toBeVisible();
    await expect(dialog.getByTestId('passkey-exit-multipath')).toContainText('/<0;1>/*)#');
    await expect(page).toHaveScreenshot('passkey-wallet-exit.png');
    // The heading goes to the top, then back down by the height of the sticky sheet title so it stays visible.
    const watch = dialog.getByRole('heading', { name: 'Watch-only wallet' });
    await watch.evaluate((element) => {
      element.scrollIntoView({ block: 'start' });
      element.closest('[role="dialog"]')?.scrollBy(0, -80);
    });
    await expect(watch).toBeInViewport();
    await expect(dialog.getByTestId('passkey-exit-multipath')).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-wallet-exit-watch.png');
    const qr = dialog.getByTestId('passkey-exit-qr');
    await qr.scrollIntoViewIfNeeded();
    await expect(qr).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-wallet-exit-qr.png');
    // The change descriptor and the SegWit account key, then the QR code after choosing that key.
    const segwit = dialog.getByTestId('passkey-exit-zpub');
    await segwit.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await expect(segwit).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('passkey-wallet-exit-segwit.png');
    const segwitLabel = 'SegWit account public key (Electrum, BlueWallet)';
    await dialog.getByRole('button', { name: `Show QR code: ${segwitLabel}` }).click();
    await expect(dialog.getByText(`QR code: ${segwitLabel}`)).toBeInViewport();
    await expect(page).toHaveScreenshot('passkey-wallet-exit-qr-segwit.png');
  });

  test('shows the wallet-outside-DFX sheet as the centred dialog of a wide screen', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: /Open your wallet outside DFX/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Open your wallet outside DFX' });
    await expect(dialog.getByRole('link', { name: 'Read the step-by-step guide' })).toBeVisible();
    await expect(dialog.getByTestId('passkey-exit-address')).toBeVisible();
    await expect(page).toHaveScreenshot('passkey-wallet-exit-desktop.png');
  });

  test('shows the copied toast over the wallet-outside-DFX sheet', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    // The toast goes after 4s, which a slow machine needs for the picture: here it stays.
    await page.addInitScript(() => {
      const later = window.setTimeout.bind(window);
      window.setTimeout = ((run: TimerHandler, delay?: number, ...rest: unknown[]) =>
        delay === 4000 ? 0 : later(run, delay, ...rest)) as typeof window.setTimeout;
    });
    await openWallet(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: /Open your wallet outside DFX/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Open your wallet outside DFX' });
    await dialog.getByRole('button', { name: 'Copy: First receive address' }).click();
    await expect(page.getByRole('status')).toHaveText('Copied');
    await expect(page).toHaveScreenshot('passkey-wallet-exit-copied.png');
  });

  test('shows the MetaMask path on the wallet-outside-DFX sheet while EVM is enabled', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDesk(page, 'unlocked', true);
    // Registered after the desk routes, so it answers GET /v1/wallet/config first.
    await page.route('**/v1/wallet/config', (route) =>
      fulfillJson(route, {
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: true,
          BitcoinTestnet4: true,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: true,
        },
        families: { bitcoin: true, evm: true, spark: false },
        features: { portfolioHistory: true },
      }),
    );
    await registerThroughGuidance(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: /Open your wallet outside DFX/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Open your wallet outside DFX' });
    const evm = dialog.getByText('Ethereum & EVM (MetaMask)');
    await evm.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await expect(dialog.getByText("m/44'/60'/0'/0/i")).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot('passkey-wallet-exit-evm.png');
  });
});

test('wallet shows the wallet-api error when the Bitcoin account cannot be loaded', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.clock.resume();
  await openDesk(page, 'unlocked', true);
  let releaseAccount = (): void => undefined;
  const accountGate = new Promise<void>((resolve) => {
    releaseAccount = resolve;
  });
  await page.route('**/v1/wallet/bitcoin/BitcoinRegtest/account', async (route) => {
    await accountGate;
    await fulfillJson(
      route,
      {
        // wallet-api's refusal as it answers it: the code as message, the sentence for the user, the retry hint.
        statusCode: 429,
        code: 'AccountRateLimited',
        message: 'AccountRateLimited',
        userMessage: 'Your wallet was refreshed too often. Please try again in a minute.',
        retryable: true,
      },
      429,
    );
  });
  await registerThroughGuidance(page);
  await page
    .getByTestId('passkey-asset-row')
    .getByRole('button', { name: /^Bitcoin/ })
    .click();
  // wallet-api has named no receive index yet (its account answer is held, then fails): the device shows no
  // Bitcoin address of its own guess, only the Bitcoin row with that note.
  await expect(page.getByText('Bitcoin Regtest').first()).toBeVisible();
  await expect(
    page.getByText('The receive address is not known yet. Please try again in a few seconds.').first(),
  ).toBeVisible();
  await expect(page.locator('li [title]')).toHaveCount(0);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 10000);
  releaseAccount();
  // wallet-api's sentence, never its code.
  await expect(page.getByRole('status')).toHaveText(
    'Your wallet was refreshed too often. Please try again in a minute.',
  );
  await expect(page.getByText('Not available yet').first()).toBeVisible();
  await expect(page).toHaveScreenshot('passkey-wallet-bitcoin-offline.png');
});
