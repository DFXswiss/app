import { expect, test, type Locator, type Page } from './visual/fixtures';
import {
  CHF,
  ETH,
  EUR,
  USDC,
  freshNonBankSwissIban,
  fulfillJson,
  quoteFixture,
  type TradeMode as AnyTradeMode,
} from './helpers/handbook-api-fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './helpers/invite-config';

/**
 * Handbook-only visual baselines for the standalone trade design of Sell and Swap. The buy page has the design system
 * of DESIGN.md and its own spec, buy-page.spec.ts.
 *
 * The frontend is real, while every API answer is a synthetic fixture. These screenshots do not
 * prove authentication, quote calculation, KYC decisions, payment execution or backend writes.
 * The only quote requests permitted here are intercepted PUT requests to the matching
 * /v1/{sell,swap}/paymentInfos endpoint. Client-error logging may answer HTTP 204; every other
 * API write fails closed.
 */

type TradeMode = Exclude<AnyTradeMode, 'buy'>;
type ViewportName = 'narrow' | 'mobile' | 'desktop';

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
  narrow: { width: 360, height: 780 },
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

const ADDRESS = '0x1111111111111111111111111111111111111111';
const TOKEN = unsignedVisualToken();
const PAYOUT_IBAN = freshNonBankSwissIban();

const LANGUAGES = [
  { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
  { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
];

const USER_ADDRESS = {
  address: ADDRESS,
  wallet: 'DFX',
  explorerUrl: 'https://example.invalid',
  blockchains: ['Ethereum'],
  isCustody: false,
};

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
    // the API's answer for the level: the screening notice below the identification level, the limit request from
    // level 50 and the link to an already verified account exactly at level 0
    capabilities: {
      screeningNoticeRequired: kycLevel < 30,
      requestLimitIncrease: kycLevel >= 50 ? { available: true } : { available: false, missingPrerequisite: 'Kyc' },
      canLinkVerifiedAccount: kycLevel === 0,
    },
    tradingLimit: { limit: 50000, period: 'Month' },
    disabledAddresses: [],
  };
}

async function installOfflineRoutes(
  page: Page,
  mode: TradeMode,
  options: { kycRequired?: boolean; holdExactPrice?: boolean } = {},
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
    if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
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
      if (method === 'GET' && path === '/v1/country') return fulfillJson(route, []);
      if (method === 'GET' && path === '/v1/setting/infoBanner') return fulfillJson(route, null);
      if (method === 'GET' && path === '/v1/sell/address-check') {
        return fulfillJson(route, { result: 'Ok' });
      }
      if (method === 'GET' && path === '/v1/wallet/config') {
        return fulfillJson(route, {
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
          families: { bitcoin: false, evm: true, spark: false },
        });
      }
      if (method === 'GET' && path === '/v2/user') {
        return fulfillJson(route, visualUser(options.kycRequired ? 0 : 30));
      }
      if (method === 'PUT' && path === quotePath) {
        const body = request.postDataJSON();
        state.quoteRequests.push({ method, path, body });
        // An exact price that never answers keeps the quote unfinished, so the confirmation stays disabled.
        const exactPrice = body?.exactPrice === true || url.searchParams.get('exactPrice') === 'true';
        if (options.holdExactPrice && exactPrice) return;
        return fulfillJson(route, quoteFixture(mode, options.kycRequired === true, {}, PAYOUT_IBAN));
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
  options: { kycRequired?: boolean; holdExactPrice?: boolean } = {},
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
  expect(state.quoteRequests.every(({ method, path }) => method === 'PUT' && path === `/v1/${mode}/paymentInfos`)).toBe(
    true,
  );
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

async function captureTradeFrame(page: Page, name: string, target: Locator, mask: Locator[] = []): Promise<void> {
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
  const summary = details.locator('summary');
  const content = details.locator('.dfx-wallet-rate-content');
  const feeBreakdown = content.locator('.dfx-wallet-rate-fees');
  const rateValue = summary.locator('.dfx-wallet-rate-metric strong');
  await expect(details).toHaveCount(1);
  await expect(summary.getByText('Wechselkurs', { exact: true })).toBeVisible();
  await expect(rateValue).not.toHaveText('—');
  await expect(rateValue).toContainText(mode === 'sell' ? 'CHF/ETH' : 'ETH/USDC');
  await expect(summary.getByText('Gesamtgebühr', { exact: true })).toHaveCount(0);
  await expect(details.getByText('Gesamtgebühr', { exact: true })).toHaveCount(1);
  await expect(feeBreakdown.getByText('Gesamtgebühr', { exact: true })).toHaveCount(1);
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
  const totalFee = feeBreakdown.getByText('Gesamtgebühr', { exact: true });
  await expect(totalFee).toHaveCount(1);
  await expect(totalFee.locator('xpath=following-sibling::*[1]')).toHaveText(MODE_CONFIG[mode].totalFee);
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
  test.use({ locale: 'de-DE', timezoneId: 'Europe/Zurich', contextOptions: { reducedMotion: 'reduce' } });

  for (const mode of ['sell', 'swap'] as const) {
    for (const viewport of ['narrow', 'mobile', 'desktop'] as const) {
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

  for (const viewport of ['mobile', 'desktop'] as const) {
    test(`sell ${viewport}: open currency picker keeps its surface opaque`, async ({ page }) => {
      await openQuotedTrade(page, 'sell', viewport);
      const currencyPicker = page.locator('.dfx-wallet-amount-row').nth(1).locator('button#dropDownButton');
      await expect(currencyPicker).toContainText('CHF');
      await expectActionInsideViewport(page, currencyPicker);
      await currencyPicker.click();

      const euroOption = page.getByText('EUR', { exact: true }).last();
      await expect(euroOption).toBeVisible();
      await expect(page.getByText('Euro', { exact: true }).last()).toBeVisible();
      const menu = page.locator('.dfx-wallet-amount-card .absolute.overflow-y-auto').filter({ has: euroOption });
      await expect(currencyPicker).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      // A mask would lie above the open list: the IBAN, another one in every run, is hidden in its field instead.
      for (const bankAccount of sellIbanMask(page, 'sell')) {
        await bankAccount.evaluate((button) => {
          for (const child of Array.from(button.children)) (child as HTMLElement).style.visibility = 'hidden';
        });
      }
      await captureTradeFrame(page, `standalone-trade-sell-${viewport}-picker-open.png`, euroOption);
    });

    test(`sell ${viewport}: KYC error keeps the existing-customer action neutral`, async ({ page }) => {
      await openQuotedTrade(page, 'sell', viewport, { kycRequired: true });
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
      await expect(notice).toHaveScreenshot(`standalone-trade-sell-${viewport}-kyc-existing-customer.png`, {
        animations: 'disabled',
      });
    });
  }

  test('sell desktop: a disabled primary action looks disabled', async ({ page }) => {
    // The exact price is held, so the confirmation waits for the final quote and is disabled.
    await openQuotedTrade(page, 'sell', 'desktop', { holdExactPrice: true });
    const confirm = page.locator('.dfx-wallet-shell .dfx-wallet-content button.dfx-wallet-primary-action');
    await expect(confirm).toHaveCount(1);
    await expect(confirm).toBeDisabled();
    await expect(confirm).toHaveCSS('background-color', 'rgb(232, 237, 244)');
    await expect(confirm).toHaveCSS('color', 'rgb(116, 128, 149)');
    await expect(confirm).toHaveCSS('cursor', 'not-allowed');
  });

  test('sell desktop: an enabled primary action keeps the accent', async ({ page }) => {
    await openQuotedTrade(page, 'sell', 'desktop');
    const confirm = page.locator('.dfx-wallet-shell .dfx-wallet-content button.dfx-wallet-primary-action');
    await expect(confirm).toBeEnabled();
    await expect(confirm).not.toHaveCSS('background-color', 'rgb(232, 237, 244)');
    await expect(confirm).toHaveCSS('color', 'rgb(255, 255, 255)');
  });
});
