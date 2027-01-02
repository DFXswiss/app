import type { Page } from '@playwright/test';

// The pre-computed portfolio answers of wallet-api for the visual gate (wallet-api feature portfolioHistory, on in the
// mocked config):
// GET wallet/portfolio, GET wallet/portfolio/history and GET wallet/assets, shaped as DFXswiss/wallet-api#87 and
// #89 describe them. Placeholder values, not real prices: the account's 150 000 sats on regtest are worth the
// DESK_FIAT value of the currency, marked as a test value as wallet-api does. They do not prove a real
// wallet-api answer or a real sync; the full-stack harness covers those.

// `gaps` has a history with points without a value; `registryOff` answers the registry with 403
// WalletFeatureDisabled (wallet-api's switch assetList off), with a total that is not the account's value; `fiat` adds the EUR and CHF balances of a linked DFX
// account (source `fiat`, assets `fiat:EUR` and `fiat:CHF`, balance in cents; DFXswiss/wallet-api#119); `lightning`
// has BTC on Bitcoin and in the account's Lightning wallet (source `spark`, asset `Spark:BTC`), one asset with two
// networks, and `lightningSyncing` the same while the Lightning wallet still syncs. `noHoldings` is a wallet-api
// before DFXswiss/wallet-api#417, whose answer names the balances per network only. `mutinynet` and `testnets` are
// accounts with coins of the test networks of Expert mode: on Bitcoin Mutinynet alone, and there and on Waystone.
//
// `holdings` has one entry per asset, summed by wallet-api over the networks in `parts` (DFXswiss/wallet-api#417). The
// coins of the test networks are an asset of their own ("Test Bitcoin"), apart from the real Bitcoin, and never part of a
// total of real money: "total" counts them only while the account holds nothing else, and `testValue` then says so. The
// balance of a holding with several parts is not their sum in `lightning` and `testnets`, which wallet-api never answers:
// a case then proves that the list shows the holding and adds nothing itself.
export type PortfolioFixture =
  | 'synced'
  | 'syncing'
  | 'stale'
  | 'empty'
  | 'none'
  | 'assets'
  | 'fail'
  | 'gaps'
  | 'registryOff'
  | 'fiat'
  | 'lightning'
  | 'lightningSyncing'
  | 'noHoldings'
  | 'mutinynet'
  | 'testnets';

// The fixtures whose account holds real money: their total has no test coin in it.
const REAL_MONEY: readonly PortfolioFixture[] = ['assets', 'fiat', 'lightning', 'lightningSyncing'];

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

// BTC on Bitcoin and on Spark, the asset of the account's Lightning wallet, listed by wallet-api while the spark family
// is on: one asset.
const BITCOIN_BTC = { ...BTC, id: 'Bitcoin:BTC', asset: 'BTC', network: 'Bitcoin' };
const SPARK_BTC = { ...BTC, id: 'Spark:BTC', asset: 'BTC', network: 'Spark', family: 'spark', sortOrder: 4 };

const LIGHTNING_REGISTRY = {
  ...PORTFOLIO_REGISTRY,
  networks: [
    { id: 'Bitcoin', name: 'Bitcoin', family: 'bitcoin', testnet: false },
    ...PORTFOLIO_REGISTRY.networks,
    { id: 'Spark', name: 'Spark', family: 'spark', testnet: false },
  ],
  assets: [BITCOIN_BTC, ...PORTFOLIO_REGISTRY.assets, SPARK_BTC],
};

// The test networks of Expert mode, one asset.
const MUTINYNET_BTC = { ...BTC, id: 'BitcoinMutinynet:BTC', network: 'BitcoinMutinynet', sortOrder: 5 };
const WAYSTONE_BTC = { ...BTC, id: 'Waystone:BTC', network: 'Waystone', sortOrder: 6 };

const TESTNETS_REGISTRY = {
  ...PORTFOLIO_REGISTRY,
  networks: [
    ...PORTFOLIO_REGISTRY.networks,
    { id: 'BitcoinMutinynet', name: 'Bitcoin Mutinynet', family: 'bitcoin', testnet: true },
    { id: 'Waystone', name: 'Waystone', family: 'bitcoin', testnet: true },
  ],
  assets: [...PORTFOLIO_REGISTRY.assets, MUTINYNET_BTC, WAYSTONE_BTC],
};

function registryOf(fixture: PortfolioFixture) {
  if (fixture.startsWith('lightning')) return LIGHTNING_REGISTRY;
  return fixture === 'mutinynet' || fixture === 'testnets' ? TESTNETS_REGISTRY : PORTFOLIO_REGISTRY;
}

function currencyOf(url: URL): string {
  const currency = url.searchParams.get('currency') ?? 'chf';
  return currency in DESK_FIAT ? currency : 'chf';
}

function header(currency: string, fixture: PortfolioFixture) {
  const syncing = fixture === 'syncing' || fixture === 'lightningSyncing';
  const state = syncing ? 'syncing' : fixture === 'stale' ? 'stale' : 'synced';
  return {
    currency,
    state,
    syncedAt: syncing ? null : PORTFOLIO_SYNCED_AT,
    pricesSyncedAt: PORTFOLIO_SYNCED_AT,
    pricesStale: fixture === 'stale',
    testValue: !REAL_MONEY.includes(fixture),
  };
}

interface Part {
  assetId: string;
  source: string;
  balance: string | null;
  value: number | null;
  state: string;
  testValue: boolean;
}

function part(assetId: string, balance: string | null, value: number | null, state = 'synced'): Part {
  return { assetId, source: 'chain', balance, value, state, testValue: true };
}

// One asset; the balance and the value are wallet-api's sums over `parts`, written out in the fixture.
function holding(
  asset: { asset: string; symbol: string; name: string; decimals: number },
  balance: string | null,
  value: number | null,
  parts: Part[],
  state = parts[0].state,
) {
  const { asset: key, symbol, name, decimals } = asset;
  return { asset: key, symbol, name, decimals, balance, value, state, testValue: parts[0].testValue, parts };
}

// The names and keys wallet-api gives the assets of the fixtures.
const TEST_BITCOIN = { asset: 'test:BTC', symbol: 'BTC', name: 'Test Bitcoin', decimals: 8 };
const BITCOIN = { asset: 'BTC', symbol: 'BTC', name: 'Bitcoin', decimals: 8 };
const ETHER = { asset: 'ETH', symbol: 'ETH', name: 'Ether', decimals: 18 };
const EURO = { asset: 'fiat:EUR', symbol: 'EUR', name: 'Euro', decimals: 2 };
const FRANC = { asset: 'fiat:CHF', symbol: 'CHF', name: 'Swiss Franc', decimals: 2 };

type Holding = ReturnType<typeof holding>;

// The holdings and, as `assets`, their parts: every balance per network belongs to exactly one asset.
function balances(...holdings: Holding[]) {
  return { assets: holdings.flatMap(({ parts }) => parts), holdings };
}

function cents(value: number): number {
  return Math.round(value * 100) / 100;
}

// wallet-api's total of a synced account: real money where it holds any, else the test coins.
function totalOf(currency: string, fixture: PortfolioFixture): number {
  const fiat = DESK_FIAT[currency];
  if (fixture === 'assets') return 2 * fiat;
  if (fixture === 'fiat') return cents(FIAT_VALUES[currency].eur + FIAT_VALUES[currency].chf);
  // The portfolio's total differs here from the value of the Bitcoin account, which wallet-api's answers would not, so a
  // case can tell which of the two the card reads: without the asset list the home shows no value of the account.
  if (fixture === 'registryOff') return cents(fiat * 1.05);
  // The Lightning wallet's 21 000 sats, worth 14 % of the 150 000 sats on the chain, in the same total.
  return fixture === 'lightning' ? cents(fiat + cents(fiat * 0.14)) : fiat;
}

export function portfolioAnswer(url: URL, fixture: PortfolioFixture): Record<string, unknown> {
  const currency = currencyOf(url);
  const fiat = DESK_FIAT[currency];
  const status = header(currency, fixture);
  const total = totalOf(currency, fixture);
  // An account without any wallet: total 0 and no assets.
  if (fixture === 'none') return { ...status, total: 0, ...balances() };
  if (fixture === 'syncing') {
    return {
      ...status,
      total: null,
      ...balances(holding(TEST_BITCOIN, null, null, [part(BTC.id, null, null, 'syncing')])),
    };
  }
  if (fixture === 'empty')
    return { ...status, total: 0, ...balances(holding(TEST_BITCOIN, '0', 0, [part(BTC.id, '0', 0)])) };
  if (fixture === 'assets') {
    return {
      ...status,
      total,
      // BTC on two test networks is one asset.
      ...balances(
        holding(TEST_BITCOIN, '200000', fiat + 50, [part(BTC.id, '150000', fiat), part(TESTNET4_BTC.id, '50000', 50)]),
        holding(ETHER, '250000000000000000', 2 * fiat, [part(ETH.id, '250000000000000000', 2 * fiat)]),
      ),
    };
  }
  if (fixture === 'fiat') {
    const values = FIAT_VALUES[currency];
    const cash = (asset: typeof EURO, balance: string, value: number) =>
      holding(asset, balance, value, [{ ...part(asset.asset, balance, value), source: 'fiat', testValue: false }]);
    return {
      ...status,
      total,
      ...balances(
        holding(TEST_BITCOIN, '150000', fiat, [part(BTC.id, '150000', fiat)]),
        cash(EURO, FIAT_EUR_CENTS, values.eur),
        cash(FRANC, FIAT_CHF_CENTS, values.chf),
      ),
    };
  }
  if (fixture === 'lightning' || fixture === 'lightningSyncing') {
    const lightning = cents(fiat * 0.14);
    const onBitcoin = { ...part(BITCOIN_BTC.id, '150000', fiat), testValue: false };
    const onSpark = { ...part(SPARK_BTC.id, '21000', lightning), source: 'spark', testValue: false };
    if (fixture === 'lightning') {
      return { ...status, total, ...balances(holding(BITCOIN, '171500', total, [onBitcoin, onSpark])) };
    }
    const unsynced = { ...onSpark, balance: null, value: null, state: 'syncing' };
    return { ...status, total: null, ...balances(holding(BITCOIN, null, null, [onBitcoin, unsynced], 'syncing')) };
  }
  if (fixture === 'mutinynet' || fixture === 'testnets') {
    const onMutinynet = part(MUTINYNET_BTC.id, '125000', cents(fiat * 0.8));
    const onWaystone = { ...part(WAYSTONE_BTC.id, '13000', cents(fiat * 0.1)), source: 'waystone' };
    return {
      ...status,
      total,
      ...balances(
        fixture === 'mutinynet'
          ? holding(TEST_BITCOIN, '125000', total, [onMutinynet])
          : holding(TEST_BITCOIN, '138500', total, [onMutinynet, onWaystone]),
      ),
    };
  }
  const answer = balances(holding(TEST_BITCOIN, '150000', fiat, [part(BTC.id, '150000', fiat, status.state)]));
  if (fixture === 'noHoldings') return { ...status, total, assets: answer.assets };
  return { ...status, total, ...answer };
}

// Six points of the chosen period; the last one equals the total. A syncing account names no values. `gaps` leaves
// two points without a value, so the fourth point is a lone value between two gaps.
export function portfolioHistoryAnswer(url: URL, fixture: PortfolioFixture): Record<string, unknown> {
  const currency = currencyOf(url);
  const period = url.searchParams.get('period') ?? '1w';
  const shape: (number | null)[] =
    fixture === 'gaps'
      ? [0.3, 0.5, null, 0.7, null, 1]
      : period === '1m'
        ? [0.2, 0.5, 0.4, 0.8, 0.7, 1]
        : [0, 0, 0.6, 0.55, 0.9, 1];
  const total = totalOf(currency, fixture);
  const points = shape.map((factor, index) => ({
    time: 1764288000 - (shape.length - 1 - index) * 86400,
    value:
      fixture === 'syncing' || fixture === 'lightningSyncing' || factor === null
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
      : { body: registryOf(fixture), status: 200 };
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
