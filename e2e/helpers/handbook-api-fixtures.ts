import { randomInt } from 'crypto';
import { type Page, type Route } from '@playwright/test';

export type TradeMode = 'buy' | 'sell' | 'swap';

export const CHF = {
  id: 1,
  name: 'CHF',
  personalIbanAvailable: true,
  description: 'Schweizer Franken',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};

export const EUR = {
  id: 2,
  name: 'EUR',
  personalIbanAvailable: true,
  description: 'Euro',
  buyable: true,
  sellable: true,
  cardBuyable: false,
  cardSellable: false,
  instantBuyable: false,
  instantSellable: false,
};

export const ETH = {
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

export const USDC = {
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

export const USDT = {
  ...USDC,
  id: 223,
  name: 'USDT',
  uniqueName: 'Ethereum/USDT',
  description: 'Tether',
  dexName: 'USDT',
  sortOrder: 2,
};

export const BTC = {
  ...ETH,
  id: 333,
  name: 'BTC',
  uniqueName: 'Bitcoin/BTC',
  description: 'Bitcoin',
  dexName: 'BTC',
  blockchain: 'Bitcoin',
  decimals: 8,
  sortOrder: 3,
};

export const SEPOLIA_ETH = {
  ...ETH,
  id: 444,
  uniqueName: 'Sepolia/ETH',
  description: 'Sepolia Testnet',
  blockchain: 'Sepolia',
  sortOrder: 4,
};

export const SEPOLIA_USDT = {
  ...USDT,
  id: 555,
  uniqueName: 'Sepolia/USDT',
  description: 'Tether on Sepolia Testnet',
  blockchain: 'Sepolia',
  sortOrder: 5,
};

export const FIAT_FEES = {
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

export const CRYPTO_FEES = {
  rate: 0.0099,
  fixed: 0,
  min: 0.0005,
  dfx: 0.001,
  platform: 0.0003,
  network: 0.0002,
  networkStart: 0.0001,
  total: 0.0016,
};

const ASSETS = [ETH, USDC, USDT, BTC, SEPOLIA_ETH, SEPOLIA_USDT];
const SYNTHETIC_ADDRESS = '0x1111111111111111111111111111111111111111';
// Non-bank clearing 00000 with a valid mod-97 checksum; fixed so handbook pixels are repeatable.
const HANDBOOK_PAYOUT_IBAN = 'CH3500000123456789012';

export const HANDBOOK_REFUND_ID = '8101';
export const HANDBOOK_FAILED_REFUND_ID = '8102';
export const HANDBOOK_REFUND_UID = 'T-HANDBOOK-BANK-REFUND';
export const HANDBOOK_FAILED_REFUND_UID = 'T-HANDBOOK-FAILED-BUY-REFUND';

export function freshNonBankSwissIban(): string {
  const bban = `00000${Array.from({ length: 12 }, () => randomInt(10)).join('')}`;
  const checksum = 98n - (BigInt(`${bban}121700`) % 97n);
  return `CH${checksum.toString().padStart(2, '0')}${bban}`;
}

export async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function valueName(value: unknown): string | undefined {
  if (typeof value === 'string') return value.includes('/') ? value.split('/').at(-1) : value;
  if (value && typeof value === 'object' && 'name' in value && typeof value.name === 'string') return value.name;
  return undefined;
}

function valueId(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'number') return value.id;
  return undefined;
}

function valueBlockchain(value: unknown): string | undefined {
  if (typeof value === 'string' && value.includes('/')) return value.split('/')[0];
  if (value && typeof value === 'object' && 'blockchain' in value && typeof value.blockchain === 'string') {
    return value.blockchain;
  }
  return undefined;
}

function findFiat(value: unknown): typeof CHF {
  return valueName(value) === 'EUR' || valueId(value) === EUR.id ? EUR : CHF;
}

function findAsset(value: unknown, fallback: typeof ETH, blockchain?: string): typeof ETH {
  const name = valueName(value) ?? fallback.name;
  const chain = valueBlockchain(value) ?? blockchain ?? fallback.blockchain;
  return (ASSETS.find((asset) => asset.id === valueId(value)) ??
    ASSETS.find((asset) => asset.name === name && asset.blockchain === chain) ??
    ASSETS.find((asset) => asset.name === name) ??
    fallback) as typeof ETH;
}

function numericValue(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function assetPrice(asset: typeof ETH): number {
  if (asset.name === 'BTC') return 90000;
  if (asset.name === 'USDT' || asset.name === 'USDC') return 1;
  return 2900;
}

interface FixtureFees {
  rate: number;
  fixed: number;
  min: number;
  dfx: number;
  platform?: number;
  bank?: number;
  bankFixed?: number;
  bankVariable?: number;
  network: number;
  networkStart?: number;
  total: number;
}

function roundAmount(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

function assetDecimals(asset: typeof ETH): number {
  return asset.blockchain === 'Bitcoin' ? 8 : 6;
}

function scaledFees(template: FixtureFees, amount: number, decimals: number): FixtureFees {
  const dfx = roundAmount(Math.max(amount * template.rate + template.fixed, template.min), decimals);
  const bank =
    template.bankFixed != null || template.bankVariable != null
      ? (template.bankFixed ?? 0) + (template.bankVariable ?? 0)
      : (template.bank ?? 0);
  const total = roundAmount(
    dfx + (template.platform ?? 0) + bank + template.network + (template.networkStart ?? 0),
    decimals,
  );

  return { ...template, dfx, total };
}

export function quoteFixture(
  mode: TradeMode,
  kycRequired: boolean,
  requestBody: Record<string, unknown> = {},
  payoutIban = HANDBOOK_PAYOUT_IBAN,
): Record<string, unknown> {
  function verification(amountTooLow: boolean) {
    if (amountTooLow) return { isValid: false, error: 'AmountTooLow' };
    if (kycRequired) return { isValid: false, error: 'KycRequired' };
    return { isValid: true };
  }
  const blockchain = typeof requestBody.blockchain === 'string' ? requestBody.blockchain : undefined;
  const fixedStandaloneQuote = Object.keys(requestBody).length === 0;

  if (mode === 'buy') {
    const currency = findFiat(requestBody.currency ?? requestBody.sourceAsset);
    const asset = findAsset(requestBody.asset ?? requestBody.targetAsset, ETH, blockchain);
    const amount = numericValue(requestBody.amount ?? requestBody.sourceAmount, 200);
    const price = assetPrice(asset);
    const rate = asset.name === 'ETH' ? 2998.5 : roundAmount(price * 1.034, 2);
    const minVolume = 20;
    const fees = fixedStandaloneQuote ? FIAT_FEES : scaledFees(FIAT_FEES, amount, 2);
    const estimatedAmount = roundAmount((amount - fees.total) / rate, assetDecimals(asset));
    return {
      id: 731,
      uid: 'handbook-buy-quote',
      routeId: 41,
      timestamp: '2026-12-02T10:00:00.000Z',
      priceSteps: [{ source: 'Handbook fixture', from: currency.name, to: asset.name, price }],
      exactPrice: true,
      ...verification(amount < minVolume || fees.total >= amount),
      amount,
      estimatedAmount,
      exchangeRate: price,
      rate,
      minVolume,
      maxVolume: 250000,
      minVolumeTarget: fixedStandaloneQuote ? 0.0067 : roundAmount(20 / price, assetDecimals(asset)),
      maxVolumeTarget: fixedStandaloneQuote ? 83.3 : roundAmount(250000 / price, assetDecimals(asset)),
      fees,
      currency,
      asset,
      bank: 'Handbook Fixture Bank',
      bic: 'HANDCHZZ',
      iban: payoutIban,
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
    const currency = findFiat(requestBody.currency ?? requestBody.targetAsset);
    const asset = findAsset(requestBody.asset ?? requestBody.sourceAsset, ETH, blockchain);
    const amount = numericValue(requestBody.amount ?? requestBody.sourceAmount, 0.1);
    const price = assetPrice(asset);
    const displayedRate = asset.name === 'ETH' ? 2880 : roundAmount(price * 0.993, 2);
    const minVolume = asset.name === 'BTC' ? 0.0001 : 0.01;
    const feesTarget = fixedStandaloneQuote
      ? FIAT_FEES
      : scaledFees(FIAT_FEES, amount * displayedRate, 2);
    const fees = fixedStandaloneQuote
      ? CRYPTO_FEES
      : {
          rate: feesTarget.rate,
          fixed: 0,
          min: roundAmount(feesTarget.min / displayedRate, assetDecimals(asset)),
          dfx: roundAmount(feesTarget.dfx / displayedRate, assetDecimals(asset)),
          platform:
            feesTarget.platform == null
              ? undefined
              : roundAmount(feesTarget.platform / displayedRate, assetDecimals(asset)),
          bank:
            feesTarget.bank == null
              ? undefined
              : roundAmount(feesTarget.bank / displayedRate, assetDecimals(asset)),
          bankFixed:
            feesTarget.bankFixed == null
              ? undefined
              : roundAmount(feesTarget.bankFixed / displayedRate, assetDecimals(asset)),
          bankVariable:
            feesTarget.bankVariable == null
              ? undefined
              : roundAmount(feesTarget.bankVariable / displayedRate, assetDecimals(asset)),
          network: roundAmount(feesTarget.network / displayedRate, assetDecimals(asset)),
          networkStart:
            feesTarget.networkStart == null
              ? undefined
              : roundAmount(feesTarget.networkStart / displayedRate, assetDecimals(asset)),
          total: roundAmount(feesTarget.total / displayedRate, assetDecimals(asset)),
        };
    const estimatedAmount = roundAmount(amount * displayedRate - feesTarget.total, 2);
    return {
      id: 731,
      uid: 'handbook-sell-quote',
      routeId: 41,
      timestamp: '2026-12-02T10:00:00.000Z',
      priceSteps: [{ source: 'Handbook fixture', from: asset.name, to: currency.name, price }],
      exactPrice: true,
      ...verification(amount < minVolume || feesTarget.total >= amount * displayedRate),
      amount,
      estimatedAmount,
      exchangeRate: 1 / price,
      rate: 1 / displayedRate,
      minVolume,
      maxVolume: 100,
      minVolumeTarget: 20,
      maxVolumeTarget: 250000,
      fees,
      feesTarget,
      currency,
      asset,
      blockchain: asset.blockchain,
      depositAddress:
        asset.blockchain === 'Bitcoin'
          ? 'bc1qhandbookfixturedeposit000000000000000'
          : '0x2222222222222222222222222222222222222222',
      beneficiary: { name: 'Handbook fixture customer', iban: payoutIban },
    };
  }

  const sourceAsset = findAsset(requestBody.sourceAsset ?? requestBody.asset, ETH, blockchain);
  const targetAsset = findAsset(requestBody.targetAsset, USDC, blockchain);
  const amount = numericValue(requestBody.amount ?? requestBody.sourceAmount, 0.1);
  const sourcePrice = assetPrice(sourceAsset);
  const targetPrice = assetPrice(targetAsset);
  const minVolume = 0.01;
  const fixedRate =
    sourceAsset.name === 'ETH' && targetAsset.name === 'USDC'
      ? 0.000346740638
      : targetPrice / (sourcePrice * 0.9945);
  const rate = fixedStandaloneQuote ? fixedRate : roundAmount(fixedRate, assetDecimals(sourceAsset));
  const fees = fixedStandaloneQuote
    ? CRYPTO_FEES
    : scaledFees(CRYPTO_FEES, amount, assetDecimals(sourceAsset));
  const estimatedAmount = roundAmount((amount - fees.total) / rate, assetDecimals(targetAsset));
  return {
    id: 731,
    uid: 'handbook-swap-quote',
    routeId: 41,
    timestamp: '2026-12-02T10:00:00.000Z',
    priceSteps: [{ source: 'Handbook fixture', from: sourceAsset.name, to: targetAsset.name, price: sourcePrice }],
    exactPrice: true,
    ...verification(amount < minVolume || fees.total >= amount),
    amount,
    estimatedAmount,
    exchangeRate: fixedStandaloneQuote
      ? sourceAsset.name === 'ETH' && targetAsset.name === 'USDC'
        ? 0.000344827586
        : targetPrice / sourcePrice
      : roundAmount(targetPrice / sourcePrice, assetDecimals(sourceAsset)),
    rate,
    minVolume,
    maxVolume: 100,
    minVolumeTarget: 20,
    maxVolumeTarget: 250000,
    fees,
    sourceAsset,
    targetAsset,
    blockchain: sourceAsset.blockchain,
    depositAddress: '0x3333333333333333333333333333333333333333',
  };
}

function bankAccount(iban: string): Record<string, unknown> {
  return {
    id: 501,
    iban,
    preferredCurrency: CHF,
    label: 'Handbuch-Auszahlung',
    default: true,
    active: true,
  };
}

function transactionRow(
  kind: 'unassigned' | 'failed',
  pending: boolean,
): Record<string, unknown> {
  const failed = kind === 'failed';
  return {
    id: failed ? 8102 : 8101,
    uid: failed ? HANDBOOK_FAILED_REFUND_UID : HANDBOOK_REFUND_UID,
    type: 'Buy',
    state: pending ? 'ReturnPending' : failed ? 'Failed' : 'Unassigned',
    reason: null,
    inputAmount: failed ? 175 : 250,
    inputAsset: 'CHF',
    inputAssetId: 1,
    inputPaymentMethod: 'Bank',
    outputAmount: failed ? 0.055 : 0.08,
    outputAsset: 'ETH',
    outputAssetId: 111,
    outputBlockchain: 'Ethereum',
    outputPaymentMethod: 'Crypto',
    targetAccount: SYNTHETIC_ADDRESS,
    date: failed ? '2026-12-02T09:00:00.000Z' : '2026-12-03T10:00:00.000Z',
  };
}

function refundFixture(iban: string, failed: boolean): Record<string, unknown> {
  return {
    refundTarget: iban,
    inputAmount: failed ? 175 : 250,
    inputAsset: CHF,
    refundAsset: CHF,
    refundAmount: failed ? 169.8 : 244.8,
    fee: { dfx: 3, bank: 2, network: 0.2 },
    bankDetails: { name: 'Handbook fixture customer', iban },
  };
}

export interface HandbookApiFixtureOptions {
  trade?: TradeMode;
  answerQuote?: boolean;
  bankAccounts?: boolean;
  transactions?: boolean;
  user?: 'account' | 'no-email';
}

export async function installHandbookApiFixtures(
  page: Page,
  options: HandbookApiFixtureOptions,
): Promise<{ payoutIban: string }> {
  const payoutIban = HANDBOOK_PAYOUT_IBAN;
  const syntheticBankAccount = bankAccount(payoutIban);
  let refundPending = false;
  let failedRefundPending = false;

  await page.route(/\/v[12]\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    // Serve fixture-owned catalogues so the photographed asset list matches the synthetic quotes.
    // Those quotes use catalogue prices; the fixture also offers Sepolia ETH and USDT despite the
    // seed's trade flags.
    if (options.trade && method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (options.trade && method === 'GET' && path === '/v1/asset') return fulfillJson(route, ASSETS);
    if ((options.bankAccounts || options.trade === 'sell') && method === 'GET' && path === '/v1/bankAccount') {
      return fulfillJson(route, [syntheticBankAccount]);
    }
    if (
      (options.bankAccounts || options.trade === 'sell') &&
      method === 'PUT' &&
      path === `/v1/bankAccount/${syntheticBankAccount.id}`
    ) {
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      return fulfillJson(route, { ...syntheticBankAccount, ...body });
    }
    if (
      options.trade &&
      options.answerQuote !== false &&
      method === 'PUT' &&
      path === `/v1/${options.trade}/paymentInfos`
    ) {
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      const quote = quoteFixture(options.trade, false, body, payoutIban);
      return fulfillJson(
        route,
        options.user === 'no-email' ? { ...quote, isValid: false, error: 'EmailRequired' } : quote,
      );
    }

    if (options.transactions) {
      const rows = [transactionRow('failed', failedRefundPending)];
      const unassigned = transactionRow('unassigned', refundPending);
      if (refundPending) rows.unshift(unassigned);

      if (method === 'GET' && path === '/v1/transaction/detail') return fulfillJson(route, rows);
      if (method === 'GET' && path === '/v1/transaction/unassigned') {
        return fulfillJson(route, refundPending ? [] : [unassigned]);
      }
      if (method === 'GET' && path === '/v1/transaction/single') {
        const uid = url.searchParams.get('uid');
        if (uid !== HANDBOOK_REFUND_UID && uid !== HANDBOOK_FAILED_REFUND_UID) return route.fallback();
        const failed = uid === HANDBOOK_FAILED_REFUND_UID;
        return fulfillJson(
          route,
          transactionRow(failed ? 'failed' : 'unassigned', failed ? failedRefundPending : refundPending),
        );
      }
      const refundMatch = path.match(/^\/v1\/transaction\/(8101|8102)\/refund$/);
      if (refundMatch && method === 'GET') {
        const failed = refundMatch[1] === '8102';
        return fulfillJson(route, refundFixture(payoutIban, failed));
      }
      if (refundMatch && method === 'PUT') {
        if (refundMatch[1] === '8102') failedRefundPending = true;
        else refundPending = true;
        return fulfillJson(route, null);
      }
    }

    if (options.user && method === 'GET' && path === '/v2/user') {
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      const current = (await response.json()) as Record<string, unknown>;
      if (options.user === 'no-email') return fulfillJson(route, { ...current, mail: null });

      const currentAddress = (current.activeAddress ?? {}) as Record<string, unknown>;
      const activeAddress = {
        ...currentAddress,
        address: SYNTHETIC_ADDRESS,
        wallet: currentAddress.wallet || 'DFX',
        label: 'Handbook Wallet',
        blockchains: ['Ethereum'],
        isCustody: false,
      };
      return fulfillJson(route, {
        ...current,
        activeAddress,
        addresses: [activeAddress],
        mail: 'handbook-account@example.com',
        kyc: { level: 30, status: 'Completed', hash: '' },
        tradingLimit: { limit: 50000, period: 'Month' },
        volumes: {
          buy: { total: 12500, annual: 4200 },
          sell: { total: 7300, annual: 1800 },
          swap: { total: 3400, annual: 900 },
        },
        disabledAddresses: [],
      });
    }

    await route.fallback();
  });

  return { payoutIban };
}
