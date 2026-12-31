import type {
  WalletAssetRegistry,
  WalletPortfolio,
  WalletPortfolioAsset,
  WalletPortfolioFiatAssetId,
  WalletPortfolioHistory,
  WalletPortfolioSource,
  WalletRegistryAsset,
} from '@dfx.swiss/react';
import {
  FEATURE_DISABLED,
  assetRows,
  clearPortfolioCache,
  formatAssetBalance,
  formatFiatHolding,
  isFiatHoldingRow,
  formatSyncedAt,
  historyKey,
  historyPaths,
  historyValues,
  portfolioErrorCode,
  loadPortfolio,
  loadPortfolioHistory,
  readHistoryCache,
  readPortfolioCache,
  readRegistryCache,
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

const registry: WalletAssetRegistry = {
  networks: [{ id: 'Bitcoin', name: 'Bitcoin', family: 'bitcoin', testnet: false }],
  assets: [BTC, ETH, USDT],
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

  it('lists the registry assets the account holds, in the order wallet-api sorted them, without custom tokens', () => {
    const rows = assetRows(portfolio, registry);
    // wallet-api sorts the registry for display; the app keeps that order and sorts nothing itself.
    expect(rows.map((row) => row.asset.id)).toEqual(['Bitcoin:BTC', 'Ethereum:ETH']);
    expect(rows[0].network?.name).toBe('Bitcoin');
    expect(rows[0].holding.balance).toBe('150000');
    expect(rows[1].network).toBeUndefined();
  });

  it('lists no holding of a registry network wallet-api does not offer', () => {
    const offered: string[] = [];
    const rows = assetRows(portfolio, registry, (network) => {
      offered.push(network);
      return network !== 'Ethereum';
    });
    expect(rows.map((row) => row.asset?.id)).toEqual(['Bitcoin:BTC']);
    expect(offered).toEqual(expect.arrayContaining(['Bitcoin', 'Ethereum']));
    expect(assetRows(portfolio, registry, () => false).filter((row) => row.asset !== undefined)).toEqual([]);
  });

  it('shows every holding of an asset, one row per source, without summing them', () => {
    const rows = assetRows(
      {
        ...portfolio,
        assets: [portfolio.assets[0], { ...portfolio.assets[0], source: 'bank', balance: '2000', value: 16 }],
      },
      registry,
    );
    expect(rows.map((row) => [row.asset.id, row.holding.source, row.holding.balance])).toEqual([
      ['Bitcoin:BTC', 'chain', '150000'],
      ['Bitcoin:BTC', 'bank', '2000'],
    ]);
  });

  it("lists the Lightning wallet's holding (BTC on Spark, source spark) as a registry asset of its own", () => {
    const spark: WalletRegistryAsset = { ...BTC, id: 'Spark:BTC', network: 'Spark', family: 'spark', sortOrder: 4 };
    const withSpark: WalletAssetRegistry = {
      ...registry,
      networks: [...registry.networks, { id: 'Spark', name: 'Spark', family: 'spark', testnet: false }],
      assets: [...registry.assets, spark],
    };
    const lightning = {
      assetId: 'Spark:BTC',
      source: 'spark',
      balance: '21000',
      value: 14.7,
      state: 'synced' as const,
      testValue: false,
    };
    const rows = assetRows({ ...portfolio, assets: [portfolio.assets[0], lightning] }, withSpark);
    expect(rows.map((row) => [row.asset.id, row.network?.name, row.holding.source, row.holding.balance])).toEqual([
      ['Bitcoin:BTC', 'Bitcoin', 'chain', '150000'],
      ['Spark:BTC', 'Spark', 'spark', '21000'],
    ]);
    expect(formatAssetBalance('21000', spark)).toBe('0.00021 BTC');
    // While wallet-api's registry does not list Spark (the spark family off), no row shows it.
    expect(assetRows({ ...portfolio, assets: [lightning] }, registry)).toEqual([]);
  });

  it('shows a holding of a source the app does not know yet like any other asset', () => {
    const source: WalletPortfolioSource | string = 'exchange';
    const rows = assetRows({ ...portfolio, assets: [{ ...portfolio.assets[0], source }] }, registry);
    expect(rows).toHaveLength(1);
    expect(isFiatHoldingRow(rows[0])).toBe(false);
    expect(rows.map((row) => [row.asset.id, row.network?.name, row.holding.source])).toEqual([
      ['Bitcoin:BTC', 'Bitcoin', 'exchange'],
    ]);
  });

  it('lists the EUR and CHF balances of the source fiat after the registry assets, in the order of the portfolio', () => {
    const fiatSource: WalletPortfolioSource = 'fiat';
    const fiat = (assetId: WalletPortfolioFiatAssetId | string, balance: string | null): WalletPortfolioAsset => ({
      assetId,
      source: fiatSource,
      balance,
      value: balance === null ? null : 10,
      state: balance === null ? 'syncing' : 'synced',
      testValue: false,
    });
    const rows = assetRows(
      {
        ...portfolio,
        assets: [
          fiat('fiat:CHF', '1250'),
          portfolio.assets[0],
          fiat('fiat:EUR', null),
          // Neither an unknown fiat key nor a fiat key of another source is a fiat balance.
          fiat('fiat:USD', '100'),
          { ...fiat('fiat:EUR', '5'), source: 'chain' },
        ],
      },
      registry,
    );
    expect(rows.map((row) => (isFiatHoldingRow(row) ? row.fiat : row.asset.id))).toEqual(['Bitcoin:BTC', 'CHF', 'EUR']);
    expect(rows[1].holding.balance).toBe('1250');
    expect(isFiatHoldingRow(rows[0])).toBe(false);
  });

  it('shows a fiat balance in cents as money of its own currency', () => {
    expect(formatFiatHolding('1250', 'CHF', 'en-US')).toBe(formatMoney(12.5, 'CHF', 'en-US'));
    expect(formatFiatHolding('7', 'EUR', 'de-DE')).toBe(formatMoney(0.07, 'EUR', 'de-DE'));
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
