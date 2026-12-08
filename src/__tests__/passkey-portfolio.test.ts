import {
  PORTFOLIO_UNAVAILABLE,
  assetRows,
  clearPortfolioCache,
  formatAssetBalance,
  formatSyncedAt,
  historyKey,
  historyValues,
  loadPortfolio,
  loadPortfolioHistory,
  portfolioApi,
  readHistoryCache,
  readPortfolioCache,
  writeHistoryCache,
  writePortfolioCache,
  type AssetRegistry,
  type Portfolio,
  type PortfolioHistory,
  type RegistryAsset,
} from '../components/home/wallet/passkey-portfolio';

const status = {
  state: 'synced' as const,
  syncedAt: '2026-12-07T12:00:00.000Z',
  pricesSyncedAt: '2026-12-07T11:59:40.000Z',
  pricesStale: false,
  testValue: false,
};

const BTC: RegistryAsset = {
  id: 'Bitcoin:BTC',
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

const ETH: RegistryAsset = { ...BTC, id: 'Ethereum:ETH', network: 'Ethereum', symbol: 'ETH', name: 'Ether', decimals: 18, sortOrder: 1 };
const USDT: RegistryAsset = { ...ETH, id: 'Ethereum:USDT', symbol: 'USDT', name: 'Tether', decimals: 6, sortOrder: 3 };

const registry: AssetRegistry = {
  networks: [{ id: 'Bitcoin', name: 'Bitcoin', family: 'bitcoin', testnet: false }],
  assets: [BTC, ETH, USDT],
  updatedAt: '2026-12-07T00:00:00.000Z',
};

const portfolio: Portfolio = {
  ...status,
  currency: 'chf',
  total: 1234.56,
  assets: [
    { assetId: 'Bitcoin:BTC', source: 'chain', balance: '150000', value: 1200, state: 'synced', testValue: false },
    { assetId: 'Ethereum:ETH', source: 'chain', balance: null, value: null, state: 'syncing', testValue: false },
    { assetId: 'Custom:TOKEN', source: 'chain', balance: '1', value: 34.56, state: 'synced', testValue: false },
  ],
};

const history: PortfolioHistory = {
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

  it('hands the calls of a client that has them on', async () => {
    const calls = {
      getPortfolio: jest.fn().mockResolvedValue(portfolio),
      getPortfolioHistory: jest.fn().mockResolvedValue(history),
      getAssets: jest.fn().mockResolvedValue(registry),
    };
    const api = portfolioApi(calls);
    await expect(api.getPortfolio('chf')).resolves.toBe(portfolio);
    await expect(api.getPortfolioHistory('chf', '1d')).resolves.toBe(history);
    await expect(api.getAssets()).resolves.toBe(registry);
    expect(calls.getPortfolioHistory).toHaveBeenCalledWith('chf', '1d');
  });

  it('fails every call of a client without the portfolio calls instead of drawing a value', async () => {
    const api = portfolioApi({});
    await expect(api.getPortfolio('chf')).rejects.toThrow(PORTFOLIO_UNAVAILABLE);
    await expect(api.getPortfolioHistory('chf', '1w')).rejects.toThrow(PORTFOLIO_UNAVAILABLE);
    await expect(api.getAssets()).rejects.toThrow(PORTFOLIO_UNAVAILABLE);
  });

  it('draws only the points whose value wallet-api knows', () => {
    expect(historyValues(history)).toEqual([10, 12.5]);
    expect(historyValues({ ...history, points: [] })).toEqual([]);
  });

  it('lists the registry assets the account holds, in the registry order, without custom tokens', () => {
    const rows = assetRows(portfolio, registry);
    expect(rows.map((row) => row.asset.id)).toEqual(['Ethereum:ETH', 'Bitcoin:BTC']);
    expect(rows[0].network).toBeUndefined();
    expect(rows[1].network?.name).toBe('Bitcoin');
    expect(rows[1].holding.balance).toBe('150000');
    // The registry itself keeps its order.
    expect(registry.assets.map((asset) => asset.id)).toEqual(['Bitcoin:BTC', 'Ethereum:ETH', 'Ethereum:USDT']);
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
    writePortfolioCache('CHF', portfolio);
    writeHistoryCache(key, history);
    expect(readPortfolioCache('CHF')).toBe(portfolio);
    expect(readPortfolioCache('EUR')).toBeUndefined();
    expect(readHistoryCache(key)).toBe(history);
    clearPortfolioCache();
    expect(readPortfolioCache('CHF')).toBeUndefined();
    expect(readHistoryCache(key)).toBeUndefined();
  });
});
