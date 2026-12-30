import type { Page } from '@playwright/test';

// The pre-computed portfolio answers of wallet-api for the visual gate (wallet-api feature portfolioHistory, on in the
// mocked config):
// GET wallet/portfolio, GET wallet/portfolio/history and GET wallet/assets, shaped as DFXswiss/wallet-api#87 and
// #89 describe them. Placeholder values, not real prices: the account's 150 000 sats on regtest are worth the
// DESK_FIAT value of the currency, marked as a test value as wallet-api does. They do not prove a real
// wallet-api answer or a real sync; the full-stack harness covers those.

// `gaps` has a history with points without a value; `registryOff` answers the registry with 403
// WalletFeatureDisabled (wallet-api's switch assetList off); `fiat` adds the EUR and CHF balances of a linked DFX
// account (source `fiat`, assets `fiat:EUR` and `fiat:CHF`, balance in cents; DFXswiss/wallet-api#119); `lightning`
// adds the account's Lightning wallet (source `spark`, asset `Spark:BTC`, balance in sats) to the registry and total.
export type PortfolioFixture =
  'synced' | 'syncing' | 'stale' | 'empty' | 'none' | 'assets' | 'fail' | 'gaps' | 'registryOff' | 'fiat' | 'lightning';

// The EUR and CHF balances of the `fiat` fixture in cents, and their values in each display currency.
const FIAT_EUR_CENTS = '125050';
const FIAT_CHF_CENTS = '30000';
const FIAT_VALUES: Record<string, { eur: number; chf: number }> = {
  chf: { eur: 1175.47, chf: 300 },
  eur: { eur: 1250.5, chf: 319.15 },
  usd: { eur: 1312.9, chf: 335.1 },
};

export const PORTFOLIO_SYNCED_AT = '2026-11-28T08:30:00.000Z';

const DESK_FIAT: Record<string, number> = { chf: 120, eur: 105, usd: 135 };

const BTC = {
  id: 'BitcoinRegtest:BTC',
  asset: 'test:BTC',
  network: 'BitcoinRegtest',
  family: 'bitcoin',
  symbol: 'BTC',
  name: 'Bitcoin',
  decimals: 8,
  type: 'native',
  contractAddress: null,
  send: true,
  receive: true,
  sortOrder: 1,
};

// Entries of the registry of wallet-api#89: BTC on Bitcoin Testnet4 and ETH on Ethereum (stored there, shown
// when its family is on), in the order wallet-api sorts them for display.
const TESTNET4_BTC = { ...BTC, id: 'BitcoinTestnet4:BTC', network: 'BitcoinTestnet4', sortOrder: 2 };

const ETH = {
  ...BTC,
  id: 'Ethereum:ETH',
  asset: 'ETH',
  network: 'Ethereum',
  family: 'evm',
  symbol: 'ETH',
  name: 'Ether',
  decimals: 18,
  sortOrder: 3,
};

export const PORTFOLIO_REGISTRY = {
  networks: [
    { id: 'BitcoinRegtest', name: 'Bitcoin Regtest', family: 'bitcoin', testnet: true },
    { id: 'BitcoinTestnet4', name: 'Bitcoin Testnet4', family: 'bitcoin', testnet: true },
    { id: 'Ethereum', name: 'Ethereum', family: 'evm', testnet: false },
  ],
  assets: [BTC, TESTNET4_BTC, ETH],
  updatedAt: '2026-11-28T00:00:00.000Z',
};

// BTC on Spark: the asset of the account's Lightning wallet, listed by wallet-api while the spark family is on.
const SPARK_BTC = { ...BTC, id: 'Spark:BTC', asset: 'BTC', network: 'Spark', family: 'spark', sortOrder: 4 };

const LIGHTNING_REGISTRY = {
  ...PORTFOLIO_REGISTRY,
  networks: [...PORTFOLIO_REGISTRY.networks, { id: 'Spark', name: 'Spark', family: 'spark', testnet: false }],
  assets: [...PORTFOLIO_REGISTRY.assets, SPARK_BTC],
};

function currencyOf(url: URL): string {
  const currency = url.searchParams.get('currency') ?? 'chf';
  return currency in DESK_FIAT ? currency : 'chf';
}

function header(currency: string, fixture: PortfolioFixture) {
  const state = fixture === 'syncing' || fixture === 'stale' ? fixture : 'synced';
  return {
    currency,
    state,
    syncedAt: fixture === 'syncing' ? null : PORTFOLIO_SYNCED_AT,
    pricesSyncedAt: PORTFOLIO_SYNCED_AT,
    pricesStale: fixture === 'stale',
    testValue: true,
  };
}

function holding(assetId: string, balance: string | null, value: number | null, state: string) {
  return { assetId, source: 'chain', balance, value, state, testValue: true };
}

export function portfolioAnswer(url: URL, fixture: PortfolioFixture): Record<string, unknown> {
  const currency = currencyOf(url);
  const fiat = DESK_FIAT[currency];
  const status = header(currency, fixture);
  if (fixture === 'syncing') {
    return { ...status, total: null, assets: [holding(BTC.id, null, null, 'syncing')] };
  }
  if (fixture === 'empty') return { ...status, total: 0, assets: [holding(BTC.id, '0', 0, 'synced')] };
  // An account without any wallet: total 0 and no assets.
  if (fixture === 'none') return { ...status, total: 0, assets: [] };
  if (fixture === 'assets') {
    return {
      ...status,
      total: fiat + 2 * fiat + 50,
      assets: [
        holding(BTC.id, '150000', fiat, 'synced'),
        holding(TESTNET4_BTC.id, '50000', 50, 'synced'),
        holding(ETH.id, '250000000000000000', 2 * fiat, 'synced'),
        // A custom token: the registry does not list it, so the asset list leaves it out.
        holding('Ethereum:CUSTOM', '1', 0, 'synced'),
      ],
    };
  }
  if (fixture === 'fiat') {
    const values = FIAT_VALUES[currency];
    return {
      ...status,
      total: Math.round((fiat + values.eur + values.chf) * 100) / 100,
      assets: [
        holding(BTC.id, '150000', fiat, 'synced'),
        {
          assetId: 'fiat:EUR',
          source: 'fiat',
          balance: FIAT_EUR_CENTS,
          value: values.eur,
          state: 'synced',
          testValue: false,
        },
        {
          assetId: 'fiat:CHF',
          source: 'fiat',
          balance: FIAT_CHF_CENTS,
          value: values.chf,
          state: 'synced',
          testValue: false,
        },
      ],
    };
  }
  if (fixture === 'lightning') {
    // The Lightning wallet's 21 000 sats, worth 14 % of the 150 000 sats on the chain, in the same total.
    const lightning = Math.round(fiat * 0.14 * 100) / 100;
    return {
      ...status,
      total: Math.round((fiat + lightning) * 100) / 100,
      assets: [
        holding(BTC.id, '150000', fiat, 'synced'),
        {
          assetId: SPARK_BTC.id,
          source: 'spark',
          balance: '21000',
          value: lightning,
          state: 'synced',
          testValue: false,
        },
      ],
    };
  }
  return { ...status, total: fiat, assets: [holding(BTC.id, '150000', fiat, status.state)] };
}

// Six points of the chosen period; the last one equals the total. A syncing account names no values. `gaps` leaves
// two points without a value, so the fourth point is a lone value between two gaps.
export function portfolioHistoryAnswer(url: URL, fixture: PortfolioFixture): Record<string, unknown> {
  const currency = currencyOf(url);
  const fiat = DESK_FIAT[currency];
  const period = url.searchParams.get('period') ?? '1w';
  const shape: (number | null)[] =
    fixture === 'gaps'
      ? [0.3, 0.5, null, 0.7, null, 1]
      : period === '1m'
        ? [0.2, 0.5, 0.4, 0.8, 0.7, 1]
        : [0, 0, 0.6, 0.55, 0.9, 1];
  const fiatValues = FIAT_VALUES[currency];
  const total =
    fixture === 'assets'
      ? fiat + 2 * fiat + 50
      : fixture === 'fiat'
        ? Math.round((fiat + fiatValues.eur + fiatValues.chf) * 100) / 100
        : fiat;
  const points = shape.map((factor, index) => ({
    time: 1764288000 - (shape.length - 1 - index) * 86400,
    value:
      fixture === 'syncing' || factor === null
        ? null
        : fixture === 'empty'
          ? 0
          : Math.round(total * factor * 100) / 100,
  }));
  return { ...header(currency, fixture), period, points: fixture === 'none' ? [] : points };
}

// From now on, answers the portfolio routes with `fixture` (a later route wins over the desk routes); `hold`
// leaves portfolio and history open, so the screen shows them loading.
export async function installPortfolioRoutes(page: Page, fixture: PortfolioFixture | 'hold'): Promise<void> {
  await page.route('**/v1/wallet/portfolio**', async (route) => {
    if (fixture === 'hold') return;
    const answer = portfolioRoute(new URL(route.request().url()), route.request().method(), fixture);
    if (!answer) return route.fallback();
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
}

// The answer of a portfolio route, or undefined for any other path. `fail` answers 503 PricesNotSynced.
export function portfolioRoute(
  url: URL,
  method: string,
  fixture: PortfolioFixture = 'synced',
): { body: unknown; status: number } | undefined {
  if (method !== 'GET') return undefined;
  const path = url.pathname;
  const failed = { statusCode: 503, code: 'PricesNotSynced', message: 'Prices are not synced yet' };
  if (path.endsWith('/wallet/assets')) {
    return fixture === 'registryOff'
      ? {
          body: { statusCode: 403, code: 'WalletFeatureDisabled', message: 'This wallet feature is disabled' },
          status: 403,
        }
      : { body: fixture === 'lightning' ? LIGHTNING_REGISTRY : PORTFOLIO_REGISTRY, status: 200 };
  }
  if (path.endsWith('/wallet/portfolio/history')) {
    return fixture === 'fail'
      ? { body: failed, status: 503 }
      : { body: portfolioHistoryAnswer(url, fixture), status: 200 };
  }
  if (path.endsWith('/wallet/portfolio')) {
    return fixture === 'fail' ? { body: failed, status: 503 } : { body: portfolioAnswer(url, fixture), status: 200 };
  }
  return undefined;
}
