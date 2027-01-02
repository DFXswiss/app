import type {
  WalletAssetRegistry,
  WalletPortfolio,
  WalletPortfolioAsset,
  WalletPortfolioHistory,
  WalletPortfolioHolding,
  WalletRegistryAsset,
} from '@dfx.swiss/react';
import {
  FEATURE_DISABLED,
  clearPortfolioCache,
  fiatHoldingCurrency,
  formatAssetBalance,
  formatFiatHolding,
  formatSyncedAt,
  historyKey,
  historyPaths,
  historyValues,
  holdingRows,
  portfolioErrorCode,
  loadPortfolio,
  loadPortfolioHistory,
  readHistoryCache,
  readPortfolioCache,
  readRegistryCache,
  testHoldingRows,
  writeHistoryCache,
  writePortfolioCache,
  writeRegistryCache,
} from '../components/home/wallet/passkey-portfolio';
import { formatMoney } from '../components/home/wallet/passkey-price';

const status = {
  state: 'synced' as const,
  syncedAt: '2026-12-07T12:00:00.000Z',
  pricesSyncedAt: '2026-12-07T11:59:40.000Z',
  pricesStale: false,
  testValue: false,
};

const BTC: WalletRegistryAsset = {
  id: 'Bitcoin:BTC',
  asset: 'BTC',
  network: 'Bitcoin',
  family: 'bitcoin',
  symbol: 'BTC',
  name: 'Bitcoin',
  decimals: 8,
  type: 'native',
  contractAddress: null,
  send: true,
  receive: true,
  sortOrder: 2,
};

const ETH: WalletRegistryAsset = {
  ...BTC,
  id: 'Ethereum:ETH',
  asset: 'ETH',
  network: 'Ethereum',
  symbol: 'ETH',
  name: 'Ether',
  decimals: 18,
  sortOrder: 1,
};
const USDT: WalletRegistryAsset = {
  ...ETH,
  id: 'Ethereum:USDT',
  asset: 'USDT',
  symbol: 'USDT',
  name: 'Tether',
  decimals: 6,
  sortOrder: 3,
};

const SPARK_BTC: WalletRegistryAsset = { ...BTC, id: 'Spark:BTC', network: 'Spark', family: 'spark', sortOrder: 4 };

const registry: WalletAssetRegistry = {
  networks: [
    { id: 'Bitcoin', name: 'Bitcoin', family: 'bitcoin', testnet: false },
    { id: 'Spark', name: 'Spark', family: 'spark', testnet: false },
    { id: 'Ethereum', name: 'Ethereum', family: 'evm', testnet: false },
  ],
  assets: [BTC, ETH, USDT, SPARK_BTC],
  updatedAt: '2026-12-07T00:00:00.000Z',
};

const portfolio: WalletPortfolio = {
  ...status,
  currency: 'chf',
  total: 1234.56,
  assets: [
    { assetId: 'Bitcoin:BTC', source: 'chain', balance: '150000', value: 1200, state: 'synced', testValue: false },
    { assetId: 'Ethereum:ETH', source: 'chain', balance: null, value: null, state: 'syncing', testValue: false },
    { assetId: 'Custom:TOKEN', source: 'chain', balance: '1', value: 34.56, state: 'synced', testValue: false },
  ],
};

function part(assetId: string, patch: Partial<WalletPortfolioAsset> = {}): WalletPortfolioAsset {
  return { assetId, source: 'chain', balance: '150000', value: 1200, state: 'synced', testValue: false, ...patch };
}

// A holding as wallet-api sums it over its parts.
function holding(asset: string, patch: Partial<WalletPortfolioHolding> = {}): WalletPortfolioHolding {
  return {
    asset,
    symbol: 'BTC',
    name: 'Bitcoin',
    decimals: 8,
    balance: '171000',
    value: 1368,
    state: 'synced',
    testValue: false,
    parts: [part('Bitcoin:BTC'), part('Spark:BTC', { source: 'spark', balance: '21000', value: 168 })],
    ...patch,
  };
}

function answer(holdings: WalletPortfolioHolding[]): WalletPortfolio {
  return { ...portfolio, holdings };
}

const history: WalletPortfolioHistory = {
  ...status,
  currency: 'chf',
  period: '1w',
  points: [
    { time: 1, value: null },
    { time: 2, value: 10 },
    { time: 3, value: 12.5 },
  ],
};

describe('passkey portfolio', () => {
  it('reads the portfolio and its history in the lower-case currency of the SDK', async () => {
    const api = {
      getPortfolio: jest.fn().mockResolvedValue(portfolio),
      getPortfolioHistory: jest.fn().mockResolvedValue(history),
      getAssets: jest.fn().mockResolvedValue(registry),
    };
    await expect(loadPortfolio(api, 'EUR')).resolves.toBe(portfolio);
    expect(api.getPortfolio).toHaveBeenCalledWith('eur');
    await expect(loadPortfolioHistory(api, 'USD', 'all')).resolves.toBe(history);
    expect(api.getPortfolioHistory).toHaveBeenCalledWith('usd', 'all');
  });

  it('draws only the points whose value wallet-api knows', () => {
    expect(historyValues(history)).toEqual([10, 12.5]);
    expect(historyValues({ ...history, points: [] })).toEqual([]);
  });

  describe('holdings, one row per asset', () => {
    const networksOf = (rows: ReturnType<typeof holdingRows>) =>
      rows?.map((row) => row.networks?.map(({ id, name, family, unit }) => [id, name, family, unit?.decimals]));

    it('lists BTC on Bitcoin and on Spark as one row, with the sum of wallet-api and both networks as its details', () => {
      const btc = holding('BTC');
      const rows = holdingRows(answer([btc]), registry);
      expect(rows).toHaveLength(1);
      // The very holding of the answer: the app sums nothing.
      expect(rows?.[0].holding).toBe(btc);
      expect(networksOf(rows)).toEqual([
        [
          ['Bitcoin', 'Bitcoin', 'bitcoin', 8],
          ['Spark', 'Spark', 'spark', 8],
        ],
      ]);
      expect(rows?.[0].networks?.map((network) => network.part)).toEqual(btc.parts);
    });

    it('keeps the order of wallet-api and every holding of it, and never reads the entries per network', () => {
      const rows = holdingRows(
        answer([holding('fiat:EUR'), holding('test:BTC', { testValue: true }), holding('BTC'), holding('ETH')]),
        registry,
      );
      expect(rows?.map((row) => row.holding.asset)).toEqual(['fiat:EUR', 'test:BTC', 'BTC', 'ETH']);
      expect(holdingRows(answer([]), registry)).toEqual([]);
    });

    it('takes a holding as it comes while one of its networks syncs or holds nothing', () => {
      const syncing = holding('BTC', {
        balance: null,
        value: null,
        state: 'syncing',
        parts: [part('Bitcoin:BTC'), part('Spark:BTC', { balance: null, value: null, state: 'syncing' })],
      });
      const zero = holding('ETH', { parts: [part('Ethereum:ETH', { balance: '0', value: 0 })] });
      const rows = holdingRows(answer([syncing, zero]), registry);
      expect(rows?.map((row) => [row.holding.balance, row.holding.state])).toEqual([
        [null, 'syncing'],
        ['171000', 'synced'],
      ]);
      expect(rows?.[1].networks?.[0].part.balance).toBe('0');
    });

    it('gives each network the unit of its own registry entry, where a token has other decimals there', () => {
      const other: WalletRegistryAsset = { ...USDT, id: 'Spark:USDT', network: 'Spark', family: 'spark', decimals: 18 };
      const rows = holdingRows(
        answer([
          holding('USDT', {
            symbol: 'USDT',
            decimals: 18,
            balance: '3000000000000000000',
            parts: [
              part('Ethereum:USDT', { balance: '1000000' }),
              part('Spark:USDT', { balance: '2000000000000000000' }),
            ],
          }),
        ]),
        { ...registry, assets: [...registry.assets, other] },
      );
      expect(formatAssetBalance(rows?.[0].holding.balance as string, rows?.[0].holding as WalletPortfolioHolding)).toBe(
        '3 USDT',
      );
      expect(
        rows?.[0].networks?.map(({ part: { balance }, unit }) => unit && formatAssetBalance(balance as string, unit)),
      ).toEqual(['1 USDT', '2 USDT']);
    });

    it('names a network the registry does not list by its key, without a unit', () => {
      const rows = holdingRows(answer([holding('XYZ', { parts: [part('Other:XYZ')] })]), registry);
      expect(networksOf(rows)).toEqual([[['Other', 'Other', undefined, undefined]]]);
    });

    it('gives a fiat balance no networks', () => {
      const rows = holdingRows(answer([holding('fiat:CHF', { decimals: 2, parts: [part('fiat:CHF')] })]), registry);
      expect(rows?.[0].networks).toBeUndefined();
      expect(['fiat:CHF', 'fiat:EUR', 'fiat:USD', 'BTC'].map(fiatHoldingCurrency)).toEqual([
        'CHF',
        'EUR',
        undefined,
        undefined,
      ]);
    });

    it('has no rows where the answer has no holdings, and never sums the entries per network itself', () => {
      expect(portfolio.assets).not.toHaveLength(0);
      expect(holdingRows(portfolio, registry)).toBeUndefined();
    });

    it('lists on Testnet only the holdings wallet-api marks as test coins, by its mark and not by a symbol', () => {
      const test = holding('test:BTC', { testValue: true });
      const other = holding('XYZ', { testValue: true });
      const rows = testHoldingRows(answer([holding('BTC'), other, holding('fiat:EUR'), test]), registry);
      expect(rows?.map((row) => row.holding)).toEqual([other, test]);
      expect(testHoldingRows(answer([holding('BTC')]), registry)).toEqual([]);
      expect(testHoldingRows(portfolio, registry)).toBeUndefined();
    });
  });

  it('shows a fiat balance in cents as money of its own currency', () => {
    expect(formatFiatHolding('1250', 2, 'CHF', 'en-US')).toBe(formatMoney(12.5, 'CHF', 'en-US'));
    expect(formatFiatHolding('7', 2, 'EUR', 'de-DE')).toBe(formatMoney(0.07, 'EUR', 'de-DE'));
  });

  it('places each point at its time and leaves a gap where wallet-api names no value', () => {
    const paths = historyPaths([
      { time: 0, value: 10 },
      { time: 10, value: null },
      { time: 20, value: 20 },
      { time: 30, value: 10 },
      { time: 60, value: 15 },
    ]);
    // x: 0, 100, 150 and 300 of the 300 wide box; y: 60 for the lowest value, 4 for the highest. The first value
    // stands alone before the gap: a short level line, inside the box.
    expect(paths?.line).toBe('M0,60L3,60M100,4L150,60L300,32');
    expect(paths?.area).toBe('M0,64L0,60L3,60L3,64ZM100,64L100,4L150,60L300,32L300,64Z');
  });

  it('draws a known value between two gaps as a short level line, never as an invisible point', () => {
    expect(
      historyPaths([
        { time: 0, value: null },
        { time: 10, value: 7 },
        { time: 20, value: null },
      ])?.line,
    ).toBe('M147,32L153,32');
    // The first known value of a newly synced account, after points still without a value.
    expect(
      historyPaths([
        { time: 0, value: null },
        { time: 10, value: 7 },
      ]),
    ).toEqual({ line: 'M297,32L300,32', area: 'M297,64L297,32L300,32L300,64Z' });
  });

  it('draws a single point or a flat series as a level line in the middle, and nothing without a value', () => {
    expect(historyPaths([{ time: 5, value: 7 }])?.line).toBe('M0,32L300,32');
    expect(
      historyPaths([
        { time: 0, value: 3 },
        { time: 10, value: 3 },
      ])?.line,
    ).toBe('M0,32L300,32');
    expect(historyPaths([{ time: 0, value: null }])).toBeUndefined();
    expect(historyPaths([])).toBeUndefined();
  });

  it('reads the code of a wallet-api error', () => {
    expect(portfolioErrorCode(Object.assign(new Error('x'), { code: FEATURE_DISABLED }))).toBe('WalletFeatureDisabled');
    expect(portfolioErrorCode(Object.assign(new Error('x'), { code: 403 }))).toBeUndefined();
    expect(portfolioErrorCode(new Error('x'))).toBeUndefined();
    expect(portfolioErrorCode('x')).toBeUndefined();
    expect(portfolioErrorCode(null)).toBeUndefined();
  });

  it('formats a balance of the smallest unit in the asset unit', () => {
    expect(formatAssetBalance('150000', BTC)).toBe('0.0015 BTC');
    expect(formatAssetBalance('1000000000000000000', ETH)).toBe('1 ETH');
    expect(formatAssetBalance('0', USDT)).toBe('0 USDT');
  });

  it('formats when the sync service last found the portfolio current', () => {
    expect(formatSyncedAt('2026-12-07T12:00:00.000Z', 'en-US')).toBe(
      new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date('2026-12-07T12:00:00.000Z'),
      ),
    );
  });

  it('keeps the last answers in tab memory until they are cleared', () => {
    clearPortfolioCache();
    const key = historyKey('CHF', '1m');
    expect(key).toBe('CHF:1m');
    expect(readPortfolioCache('CHF')).toBeUndefined();
    expect(readHistoryCache(key)).toBeUndefined();
    expect(readRegistryCache()).toBeUndefined();
    writePortfolioCache('CHF', portfolio);
    writeHistoryCache(key, history);
    writeRegistryCache(registry);
    expect(readRegistryCache()).toBe(registry);
    expect(readPortfolioCache('CHF')).toBe(portfolio);
    expect(readPortfolioCache('EUR')).toBeUndefined();
    expect(readHistoryCache(key)).toBe(history);
    clearPortfolioCache();
    expect(readPortfolioCache('CHF')).toBeUndefined();
    expect(readHistoryCache(key)).toBeUndefined();
    expect(readRegistryCache()).toBeUndefined();
  });
});
