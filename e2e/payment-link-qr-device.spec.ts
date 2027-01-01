import { expect, test, type Page, type Route } from './visual/fixtures';

/**
 * Handbook baselines of the payment page (/pl) with a quote, one per visual variant of where the QR code is while the
 * switch paymentPageQrByDevice is on: large on a desktop; the wallet choice on a phone, with the QR code in the payment
 * details; the sentence that leads there when no wallet is listed; large on a phone when the merchant always shows it
 * (displayQr); and no QR code for another payment standard.
 * Each picture is the whole page.
 * The page opens an invoice (/pl?routeId=…); these specs answer its payment request, the payment standards and the
 * wallet list themselves. The wallets are synthetic. The phone is Playwright's touch emulation, whose pointer is coarse.
 * These specs only bring the page into the state they photograph: the full-stack test is
 * e2e-stack/specs/payment-links.spec.ts. A green run does not prove that the API answers this way, that a real phone
 * reports a coarse pointer, or that a wallet opens the payment.
 */

const NOW = new Date('2026-12-01T12:00:00.000Z');

const PAY_REQUEST = {
  id: 'pl_handbook',
  externalId: 'handbook-1',
  tag: 'payRequest',
  displayName: 'Bäckerei Muster',
  standard: 'OpenCryptoPay',
  possibleStandards: ['OpenCryptoPay'],
  displayQr: false,
  mode: 'Single',
  route: 'shop-route',
  currency: 'CHF',
  recipient: { name: 'Bäckerei Muster AG' },
  transferAmounts: [
    { method: 'Lightning', minFee: 0, assets: [{ asset: 'BTC', amount: 0.00012 }] },
    { method: 'Ethereum', minFee: 1, assets: [{ asset: 'ZCHF', amount: 10 }] },
  ],
  quote: { id: 'quote-1', expiration: new Date(NOW.getTime() + 10 * 60 * 1000).toISOString(), payment: 'payment-1' },
  metadata: '',
  minSendable: 1,
  maxSendable: 1,
  requestedAmount: { asset: 'CHF', amount: 10 },
};

const STANDARDS = [
  {
    id: 'OpenCryptoPay',
    label: 'OpenCryptoPay.io',
    description: 'Pay with OpenCryptoPay, Bitcoin Lightning LNURL',
    paymentIdentifierLabel: 'URL',
  },
  {
    id: 'LightningBolt11',
    label: 'Bitcoin Lightning',
    description: 'Pay with a Bolt 11 Invoice',
    paymentIdentifierLabel: 'LNR',
  },
];

function walletIcon(color: string, letter: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><rect width="60" height="60" fill="${color}"/><text x="30" y="40" font-family="sans-serif" font-size="28" font-weight="bold" fill="#fff" text-anchor="middle">${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const WALLETS = [
  {
    id: 1,
    name: 'Lightning Wallet',
    iconUrl: walletIcon('#f7931a', 'L'),
    deepLink: 'lightning:',
    supportedMethods: ['Lightning'],
    recommended: true,
    active: true,
  },
  {
    id: 2,
    name: 'Pocket Wallet',
    iconUrl: walletIcon('#3a8a5c', 'P'),
    deepLink: 'pocket:',
    supportedMethods: ['Ethereum'],
    active: true,
  },
];

const SCAN = 'Scan the QR-Code with a compatible app to complete the payment.';
const CHOOSE_WALLET = 'Choose your wallet to open the payment.';
const IN_DETAILS = 'The QR code of this payment is in the payment details.';

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function openPayPage(
  page: Page,
  payRequest: Partial<typeof PAY_REQUEST> = {},
  wallets: unknown[] = WALLETS,
): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case '/v1/setting/infoBanner':
        return fulfillJson(route, null);
      case '/v1/language':
        return fulfillJson(route, [
          { id: 1, name: 'Deutsch', symbol: 'DE' },
          { id: 2, name: 'English', symbol: 'EN' },
        ]);
      case '/v1/paymentLink/walletApp':
        return fulfillJson(route, wallets);
      case '/v1/paymentLink/standard':
        return fulfillJson(route, STANDARDS);
      case '/v1/paymentLink/payment':
        // the page accepts a pay request only with a callback on the origin of the API it talks to
        return fulfillJson(route, {
          ...PAY_REQUEST,
          ...payRequest,
          callback: new URL('/v1/lnurlp/cb/pl_handbook', url).href,
        });
      // the page ends the path of the callback with a slash
      case '/v1/lnurlp/cb/pl_handbook/':
        return fulfillJson(route, { pr: 'lnbc100n1handbook' });
      default:
        return fulfillJson(route, []);
    }
  });
  await page.route('**/v2/**', (route) => fulfillJson(route, {}));
  // the wait for the payment stays open, so the page does not reload the payment request while it is photographed
  await page.route('**/v1/lnurlp/wait/**', () => new Promise<void>(() => undefined));
  await page.goto('/pl?routeId=shop-route&externalId=handbook-1&amount=10&lang=en');
  await expect(page.getByText('Payment details', { exact: true })).toBeVisible({ timeout: 15_000 });
}

// The page scrolls inside the layout, so the window takes the height of the content for a picture of the whole page.
async function shoot(page: Page, name: string): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('img[src^="data:image/svg+xml"]')).every(
          (img) => (img as HTMLImageElement).complete && getComputedStyle(img).opacity === '1',
        ),
      ),
    )
    .toBe(true);
  const height = await page.evaluate(async () => {
    await document.fonts.ready;
    const column = document.getElementById('app-root')?.querySelector('.max-w-screen-md');
    const last = column?.lastElementChild;
    if (!column || !last) throw new Error('the payment page has no content column');
    const pad = Number.parseFloat(getComputedStyle(column).paddingBottom) || 0;
    return Math.ceil(last.getBoundingClientRect().bottom + pad);
  });
  const width = page.viewportSize()?.width ?? 1280;
  await page.setViewportSize({ width, height });
  await expect(page).toHaveScreenshot(name, { animations: 'disabled', fullPage: true });
}

test.describe('Payment page on a desktop', () => {
  test.use({ viewport: { width: 1280, height: 1200 } });

  test('visual regression - large QR code', async ({ page }) => {
    await openPayPage(page);

    await expect(page.getByText(SCAN, { exact: true })).toBeVisible();
    await expect(page.getByText('Lightning Wallet', { exact: true })).toBeVisible();
    await shoot(page, 'payment-link-qr-device-desktop.png');
  });

  test('visual regression - another payment standard shows no QR code', async ({ page }) => {
    await openPayPage(page, { standard: 'LightningBolt11', possibleStandards: ['OpenCryptoPay', 'LightningBolt11'] });

    await expect(page.getByText(SCAN, { exact: true })).toHaveCount(0);
    await page.getByText('Payment details', { exact: true }).click();
    await expect(page.getByText('Pay with a Bolt 11 Invoice', { exact: true })).toBeVisible();
    await expect(page.getByText('QR Code', { exact: true })).toHaveCount(0);
    // the expiry date shows once the invoice of the standard has loaded
    await expect(page.getByText(/^12\/1\/2026/)).toBeVisible();
    await shoot(page, 'payment-link-qr-device-other-standard.png');
  });
});

test.describe('Payment page on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('visual regression - wallet choice, the QR code in the payment details', async ({ page }) => {
    await openPayPage(page);

    await expect(page.getByText(CHOOSE_WALLET, { exact: true })).toBeVisible();
    await expect(page.getByText(SCAN, { exact: true })).toHaveCount(0);
    await expect(page.getByText('Lightning Wallet', { exact: true })).toBeVisible();
    await shoot(page, 'payment-link-qr-device-phone.png');

    await page.getByText('Payment details', { exact: true }).click();
    // the row opens with its chevron, not with its text
    await page.getByText('QR Code', { exact: true }).locator('xpath=..').getByRole('img').click();
    await shoot(page, 'payment-link-qr-device-phone-details.png');
  });

  test('visual regression - no wallet listed, the sentence leads to the payment details', async ({ page }) => {
    await openPayPage(page, {}, []);

    await expect(page.getByText(IN_DETAILS, { exact: true })).toBeVisible();
    await expect(page.getByText(CHOOSE_WALLET, { exact: true })).toHaveCount(0);
    await shoot(page, 'payment-link-qr-device-phone-no-wallet.png');
  });

  test('visual regression - large QR code when the merchant always shows it', async ({ page }) => {
    await openPayPage(page, { displayQr: true });

    await expect(page.getByText(SCAN, { exact: true })).toBeVisible();
    await expect(page.getByText('Lightning Wallet', { exact: true })).toBeVisible();
    await shoot(page, 'payment-link-qr-device-phone-always.png');
  });
});
