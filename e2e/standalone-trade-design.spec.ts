import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { randomInt } from 'crypto';

/**
 * Handbook-only visual baselines for the standalone trade design.
 *
 * The frontend is real, while every API answer is a synthetic fixture. These screenshots do not
 * prove authentication, quote calculation, KYC decisions, payment execution or backend writes.
 * The only quote requests permitted here are intercepted PUT requests to the matching
 * /v1/{buy,sell,swap}/paymentInfos endpoint. Every other API write fails closed.
 */

type TradeMode = 'buy' | 'sell' | 'swap';
type ViewportName = 'mobile' | 'desktop';

interface RequestRecord {
  method: string;
  path: string;
  body?: unknown;
}

interface RouteState {
  quoteRequests: RequestRecord[];
  unexpectedRequests: RequestRecord[];
}

const VIEWPORTS: Record<ViewportName, { width: number; height: number }> = {
  mobile: { width: 390, height: 844 },
  desktop: { width: 1366, height: 960 },
};

const MODE_CONFIG: Record<
  TradeMode,
  {
    heading: string;
    path: string;
    totalFee: string;
  }
> = {
  buy: {
    heading: 'Kaufen',
    path: '/buy?blockchain=Ethereum&asset-in=CHF&asset-out=ETH&amount-in=200',
    totalFee: '6.2 CHF',
  },
  sell: {
    heading: 'Verkaufen',
    path: '/sell?blockchain=Ethereum&asset-in=ETH&asset-out=CHF&amount-in=0.1',
    totalFee: '6.2 CHF',
  },
  swap: {
    heading: 'Swap',
    path: '/swap?blockchain=Ethereum&asset-in=ETH&asset-out=USDC&amount-in=0.1&balances=1%40ETH',
    totalFee: '0.0016 ETH',
  },
};

const PRICE_STEP_ASSETS: Record<TradeMode, { from: string; to: string }> = {
  buy: { from: 'CHF', to: 'ETH' },
  sell: { from: 'ETH', to: 'CHF' },
  swap: { from: 'ETH', to: 'USDC' },
};

const ADDRESS = '0x1111111111111111111111111111111111111111';
const TOKEN = unsignedVisualToken();
const PAYOUT_IBAN = freshNonBankSwissIban();

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
  { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
];

const CHF = {
  id: 1,
  name: 'CHF',
  description: 'Schweizer Franken',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};

const EUR = {
  id: 2,
  name: 'EUR',
  description: 'Euro',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};

const ETH = {
  id: 111,
  name: 'ETH',
  uniqueName: 'Ethereum/ETH',
  description: 'Ethereum',
  type: 'Coin',
  category: 'Public',
  dexName: 'ETH',
  feeTier: 'Tier0',
  comingSoon: false,
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
  blockchain: 'Ethereum',
  decimals: 18,
  sortOrder: 0,
};

const USDC = {
  id: 222,
  name: 'USDC',
  uniqueName: 'Ethereum/USDC',
  description: 'USD Coin',
  type: 'Token',
  category: 'Public',
  dexName: 'USDC',
  feeTier: 'Tier0',
  comingSoon: false,
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
  blockchain: 'Ethereum',
  decimals: 6,
  sortOrder: 1,
};

// Every displayed line adds up to total. Bank is the aggregate of its fixed and percentage parts.
const FIAT_FEES = {
  rate: 0.0099,
  fixed: 0,
  min: 1.5,
  dfx: 1.98,
  platform: 0.35,
  bank: 3.25,
  bankFixed: 2,
  bankVariable: 1.25,
  network: 0.42,
  networkStart: 0.2,
  total: 6.2,
};

const CRYPTO_FEES = {
  rate: 0.0099,
  fixed: 0,
  min: 0.0005,
  dfx: 0.001,
  platform: 0.0003,
  network: 0.0002,
  networkStart: 0.0001,
  total: 0.0016,
};

const USER_ADDRESS = {
  address: ADDRESS,
  wallet: 'DFX',
  explorerUrl: 'https://example.invalid',
  blockchains: ['Ethereum'],
  isCustody: false,
};

function freshNonBankSwissIban(): string {
  const bban = `00000${Array.from({ length: 12 }, () => randomInt(10)).join('')}`;
  const checksum = 98n - (BigInt(`${bban}121700`) % 97n);
  return `CH${checksum.toString().padStart(2, '0')}${bban}`;
}

function unsignedVisualToken(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 7,
    user: 17,
    address: ADDRESS,
    role: 'User',
    blockchains: ['Ethereum'],
    exp: 4102444800,
  })}.visual`;
}

function visualUser(kycLevel: number): Record<string, unknown> {
  return {
    id: 17,
    accountId: 7,
    activeAddress: USER_ADDRESS,
    addresses: [USER_ADDRESS],
    mail: 'handbook-trade@example.com',
    currency: CHF,
    language: LANGUAGES[0],
    kyc: { level: kycLevel, status: kycLevel === 0 ? 'NA' : 'Completed', hash: '' },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
  };
}

function quoteFixture(mode: TradeMode, kycRequired: boolean): Record<string, unknown> {
  const verification = kycRequired ? { isValid: false, error: 'KycRequired' } : { isValid: true };
  const common = {
    id: 731,
    uid: `handbook-${mode}-quote`,
    routeId: 41,
    timestamp: '2026-12-02T10:00:00.000Z',
    priceSteps: [{ source: 'Handbook fixture', ...PRICE_STEP_ASSETS[mode], price: 2900 }],
    exactPrice: true,
    ...verification,
  };

  if (mode === 'buy') {
    return {
      ...common,
      amount: 200,
      estimatedAmount: 0.0667,
      exchangeRate: 2900,
      rate: 2998.5,
      minVolume: 20,
      maxVolume: 250000,
      minVolumeTarget: 0.0067,
      maxVolumeTarget: 83.3,
      fees: FIAT_FEES,
      currency: CHF,
      asset: ETH,
      bank: 'Handbook Fixture Bank',
      bic: 'HANDCHZZ',
      iban: PAYOUT_IBAN,
      name: 'DFX handbook fixture',
      street: 'Fixture Street',
      number: '1',
      zip: '8000',
      city: 'Zürich',
      country: 'Schweiz',
      remittanceInfo: 'HANDBOOK-QUOTE',
      sepaInstant: false,
      isPersonalIban: false,
    };
  }

  if (mode === 'sell') {
    return {
      ...common,
      amount: 0.1,
      estimatedAmount: 283.8,
      exchangeRate: 1 / 2900,
      rate: 1 / 2880,
      minVolume: 0.01,
      maxVolume: 100,
      minVolumeTarget: 20,
      maxVolumeTarget: 250000,
      fees: CRYPTO_FEES,
      feesTarget: FIAT_FEES,
      currency: CHF,
      asset: ETH,
      blockchain: 'Ethereum',
      depositAddress: '0x2222222222222222222222222222222222222222',
      beneficiary: { name: 'Handbook fixture customer', iban: PAYOUT_IBAN },
    };
  }

  return {
    ...common,
    amount: 0.1,
    estimatedAmount: 288.4,
    exchangeRate: 0.000344827586,
    rate: 0.000346740638,
    minVolume: 0.01,
    maxVolume: 100,
    minVolumeTarget: 20,
    maxVolumeTarget: 250000,
    fees: CRYPTO_FEES,
    sourceAsset: ETH,
    targetAsset: USDC,
    blockchain: 'Ethereum',
    depositAddress: '0x3333333333333333333333333333333333333333',
  };
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installOfflineRoutes(
  page: Page,
  mode: TradeMode,
  options: { kycRequired?: boolean } = {},
): Promise<RouteState> {
  const state: RouteState = { quoteRequests: [], unexpectedRequests: [] };
  const quotePath = `/v1/${mode}/paymentInfos`;
  const bankAccount = {
    id: 501,
    iban: PAYOUT_IBAN,
    preferredCurrency: CHF,
    label: 'Handbuch-Auszahlung',
    default: true,
    active: true,
  };

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;

    // API URLs may be configured with a foreign origin, but these branches fulfil locally and
    // therefore never contact it. Only the loopback frontend itself may continue to the network.
    if (path.startsWith('/v1/') || path.startsWith('/v2/')) {
      if (method === 'GET' && path === '/v1/language') return fulfillJson(route, LANGUAGES);
      if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
      if (method === 'GET' && path === '/v1/asset') return fulfillJson(route, [ETH, USDC]);
      if (method === 'GET' && path === '/v1/bankAccount') return fulfillJson(route, [bankAccount]);
      if (method === 'GET' && path === '/v1/buy/personalIban') return fulfillJson(route, []);
      if (method === 'GET' && path === '/v1/country') return fulfillJson(route, []);
      if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
      if (method === 'GET' && path === '/v1/sell/address-check') {
        return fulfillJson(route, { result: 'Ok' });
      }
      if (method === 'GET' && path === '/v1/wallet/config') {
        return fulfillJson(route, { families: { bitcoin: false, evm: true, spark: false } });
      }
      if (method === 'GET' && path === '/v2/user') {
        return fulfillJson(route, visualUser(options.kycRequired ? 0 : 30));
      }
      if (method === 'PUT' && path === quotePath) {
        state.quoteRequests.push({ method, path, body: request.postDataJSON() });
        return fulfillJson(route, quoteFixture(mode, options.kycRequired === true));
      }
      if (method === 'POST' && path === '/v1/log/clientError') {
        return route.fulfill({ status: 204, body: '' });
      }

      const record = { method, path, body: request.postData() };
      state.unexpectedRequests.push(record);
      return fulfillJson(route, { statusCode: 501, message: `No visual fixture for ${method} ${path}` }, 501);
    }

    const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (isLoopback && (method === 'GET' || method === 'HEAD')) return route.continue();
    await route.abort('blockedbyclient');
  });

  return state;
}

async function openQuotedTrade(
  page: Page,
  mode: TradeMode,
  viewport: ViewportName,
  options: { kycRequired?: boolean } = {},
): Promise<RouteState> {
  await page.setViewportSize(VIEWPORTS[viewport]);
  const state = await installOfflineRoutes(page, mode, options);
  const config = MODE_CONFIG[mode];
  await page.goto(`${config.path}&session=${encodeURIComponent(TOKEN)}&lang=de`, { waitUntil: 'domcontentloaded' });

  const shell = page.locator('#app-root[data-dfx-wallet="standalone"]');
  await expect(shell).toBeVisible();
  await expect(page.getByRole('heading', { name: config.heading, exact: true })).toBeVisible();
  await expect(page.locator('.dfx-wallet-trade-navigation a[aria-current="page"]')).toHaveText(config.heading);
  await expect(page.locator('.dfx-wallet-amount-card')).toBeVisible();
  await expect(page.getByText('Du zahlst', { exact: true })).toBeVisible();
  await expect(page.getByText('Du erhältst ungefähr', { exact: true })).toBeVisible();
  if (mode === 'swap') {
    await expect(page.getByText(/Der eingegebene Betrag liegt über dem verfügbaren Guthaben/)).toHaveCount(0);
  }
  await expect.poll(() => state.quoteRequests.length).toBeGreaterThan(0);
  expect(state.quoteRequests.every(({ method, path }) => method === 'PUT' && path === `/v1/${mode}/paymentInfos`)).toBe(true);
  expect(state.unexpectedRequests).toEqual([]);
  return state;
}

function sellIbanMask(page: Page, mode: TradeMode): Locator[] {
  if (mode !== 'sell') return [];
  return [page.locator('.dfx-wallet-amount-row').nth(1).getByRole('button').last()];
}

async function assertSellIbanIsPresent(page: Page, mode: TradeMode): Promise<void> {
  if (mode !== 'sell') return;
  const bankAccount = sellIbanMask(page, mode)[0];
  if (bankAccount === undefined) throw new Error('sell bank-account mask is missing');
  await expect(bankAccount).toBeVisible();
  await expect(bankAccount).toContainText(PAYOUT_IBAN.match(/.{1,4}/g)?.join(' ') ?? PAYOUT_IBAN);
}

async function expectActionInsideViewport(page: Page, action: Locator): Promise<void> {
  const box = await action.boundingBox();
  const viewport = page.viewportSize();
  if (box === null || viewport === null) throw new Error('action or viewport has no bounding box');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
}

async function captureTradeFrame(
  page: Page,
  name: string,
  target: Locator,
  mask: Locator[] = [],
): Promise<void> {
  const content = page.locator('.dfx-wallet-content');
  const heading = page.locator('.dfx-wallet-page-heading');
  const [contentBox, headingBox, targetBox] = await Promise.all([
    content.boundingBox(),
    heading.boundingBox(),
    target.boundingBox(),
  ]);
  const viewport = page.viewportSize();
  if (contentBox === null || headingBox === null || targetBox === null || viewport === null) {
    throw new Error(`cannot calculate deterministic screenshot clip for ${name}`);
  }

  const x = Math.max(0, Math.floor(contentBox.x));
  const y = Math.max(0, Math.floor(headingBox.y));
  const right = Math.min(viewport.width, Math.ceil(contentBox.x + contentBox.width));
  const bottom = Math.ceil(Math.max(targetBox.y + targetBox.height, headingBox.y + headingBox.height));

  await expect(page).toHaveScreenshot(name, {
    animations: 'disabled',
    clip: { x, y, width: right - x, height: bottom - y },
    mask,
    maskColor: '#e7edf5',
  });
}

async function expectQuotedDisclosure(page: Page, mode: TradeMode): Promise<Locator> {
  const details = page.locator('details.dfx-wallet-rate-details');
  const content = details.locator('.dfx-wallet-rate-content');
  await expect(details).toHaveCount(1);
  await expect(details.getByText('Gesamtgebühr', { exact: true }).first()).toBeVisible();
  await expect(details.getByText(MODE_CONFIG[mode].totalFee, { exact: true }).first()).toBeVisible();
  await expect(details.getByText('Wechselkurs', { exact: true })).toBeVisible();
  await expect(details).not.toHaveAttribute('open', '');
  await expect(content).not.toBeVisible();
  return details;
}

async function expectExpandedFeeLines(details: Locator, mode: TradeMode): Promise<void> {
  const content = details.locator('.dfx-wallet-rate-content');
  const feeBreakdown = content.locator('.dfx-wallet-rate-fees');
  const networkFee = feeBreakdown.getByText('Netzwerkgebühr', { exact: true });
  await expect(content).toBeVisible();
  await expect(feeBreakdown.getByText('DFX-Gebühr', { exact: true })).toBeVisible();
  await expect(feeBreakdown.getByText('Plattformgebühr', { exact: true })).toBeVisible();
  await expect(networkFee).toHaveCount(1);
  await expect(networkFee.locator('xpath=following-sibling::*[1]')).toHaveText(
    mode === 'swap' ? '0.0003 ETH' : '0.62 CHF',
  );
  await expect(feeBreakdown.getByText('Netzwerk-Startgebühr', { exact: true })).toHaveCount(0);
  if (mode === 'swap') {
    await expect(feeBreakdown.getByText('Bankgebühr', { exact: true })).toHaveCount(0);
  } else {
    const bankFee = feeBreakdown.getByText('Bankgebühr', { exact: true });
    await expect(bankFee).toHaveCount(1);
    await expect(bankFee.locator('xpath=following-sibling::*[1]')).toHaveText('3.25 CHF');
  }
  await expect(feeBreakdown.getByText('Bankgebühr (fix)', { exact: true })).toHaveCount(0);
  await expect(feeBreakdown.getByText('Bankgebühr (prozentual)', { exact: true })).toHaveCount(0);
  expect(await feeBreakdown.locator('.dfx-wallet-rate-fee-label').allTextContents()).toEqual([
    'DFX-Gebühr',
    'Plattformgebühr',
    ...(mode === 'swap' ? [] : ['Bankgebühr']),
    'Netzwerkgebühr',
    'Gesamtgebühr',
  ]);

  await expect(content.locator('.dfx-wallet-rate-quote-block')).toHaveCount(0);
  for (const removedLabel of ['Du zahlst', 'Du erhältst ungefähr', 'Basiskurs']) {
    await expect(content.getByText(removedLabel, { exact: true })).toHaveCount(0);
  }
  await expect(content.getByText(/Handbook fixture/)).toHaveCount(0);

  const disclaimerText =
    'Dieser Wechselkurs ist nicht garantiert. Der effektive Kurs wird ermittelt, wenn die Transaktionen bei DFX eingegangen ist und die Krypto-Assets ausgeliefert werden können.';
  const disclaimer = content.getByText(disclaimerText, { exact: true });
  const firstAfterFees = feeBreakdown.locator('xpath=following-sibling::*[1]');
  const layerTwoText =
    'Verwende Arbitrum / Optimism als Layer-2-Lösung, um von niedrigeren Transaktionsgebühren zu profitieren';
  const layerTwoHint = content.getByText(layerTwoText, { exact: true });
  await expect(layerTwoHint).toBeVisible();
  await expect(firstAfterFees).toContainText(layerTwoText);
  await expect(firstAfterFees.locator('xpath=following-sibling::*[1]')).toContainText(disclaimerText);
  await expect(disclaimer).toBeVisible();
}

test.describe('standalone trade design handbook baselines', () => {
  test.use({ locale: 'de-DE', timezoneId: 'Europe/Zurich', reducedMotion: 'reduce' });

  for (const mode of ['buy', 'sell', 'swap'] as const) {
    for (const viewport of ['mobile', 'desktop'] as const) {
      test(`${mode} ${viewport}: collapsed and expanded fee disclosure`, async ({ page }) => {
        await openQuotedTrade(page, mode, viewport);
        await assertSellIbanIsPresent(page, mode);
        const details = await expectQuotedDisclosure(page, mode);
        const summary = details.locator('summary');
        await expectActionInsideViewport(page, summary);

        await captureTradeFrame(
          page,
          `standalone-trade-${mode}-${viewport}-collapsed.png`,
          page.locator('.dfx-wallet-amount-card'),
          sellIbanMask(page, mode),
        );

        await summary.click();
        await expect(details).toHaveAttribute('open', '');
        await expectExpandedFeeLines(details, mode);
        await expect(details).toHaveScreenshot(`standalone-trade-${mode}-${viewport}-expanded.png`, {
          animations: 'disabled',
        });
      });
    }
  }

  test('buy mobile: open currency picker keeps its surface opaque', async ({ page }) => {
    await openQuotedTrade(page, 'buy', 'mobile');
    const currencyPicker = page.locator('.dfx-wallet-amount-row').first().locator('button#dropDownButton');
    await expect(currencyPicker).toContainText('CHF');
    await expectActionInsideViewport(page, currencyPicker);
    await currencyPicker.click();

    const euroOption = page.getByText('EUR', { exact: true }).last();
    await expect(euroOption).toBeVisible();
    await expect(page.getByText('Euro', { exact: true }).last()).toBeVisible();
    const menu = page.locator('.dfx-wallet-amount-card .absolute.overflow-y-auto').filter({ has: euroOption });
    await expect(currencyPicker).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await captureTradeFrame(page, 'standalone-trade-buy-mobile-picker-open.png', euroOption);
  });

  test('sell mobile: KYC error keeps the existing-customer action neutral', async ({ page }) => {
    await openQuotedTrade(page, 'sell', 'mobile', { kycRequired: true });
    await assertSellIbanIsPresent(page, 'sell');

    const hint = page.getByText(
      'Diese Transaktion ist nur mit einem verifizierten Konto möglich. Bitte schliesse unser KYC-Verfahren (Know-Your-Customer) ab.',
      { exact: true },
    );
    const primaryAction = page.getByRole('button', { name: 'KYC vervollständigen', exact: true });
    const existingCustomer = page.locator('a').filter({ hasText: 'Ich bin bereits bei DFX verifiziert' });
    await expect(hint).toBeVisible();
    await expect(primaryAction).toBeVisible();
    await expect(existingCustomer).toBeVisible();
    await expect(existingCustomer).not.toHaveClass(/dfx-wallet-primary-action/);

    const notice = page.locator('div').filter({ has: primaryAction }).filter({ has: existingCustomer }).last();
    await expect(notice).toHaveScreenshot('standalone-trade-sell-mobile-kyc-existing-customer.png', {
      animations: 'disabled',
    });
  });
});
