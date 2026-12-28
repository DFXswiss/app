import {
  CHART_CACHE_PREFIX,
  CHART_HEIGHT,
  CHART_WIDTH,
  DEFAULT_PERIOD,
  PERIOD_LABELS,
  WALLET_PERIODS,
  chartCacheKey,
  chartNumber,
  clearChartCache,
  chartPaths,
  hasBalance,
  loadWalletChart,
  readChartCache,
  walletChart,
  writeChartCache,
  type BalanceHistory,
  type PriceHistory,
} from '../components/home/wallet/passkey-chart';

// Hand-written wallet-api answers in the shape the SDK documents; see the reality note in
// docs/test-architecture.md.
function balance(points: Array<{ btc: string; fiat: unknown }>, testValue = false): BalanceHistory {
  return {
    blockchain: 'BitcoinRegtest',
    currency: 'chf',
    period: '1w',
    points: points.map((point, index) => ({ time: index, ...point })),
    complete: true,
    testValue,
  } as unknown as BalanceHistory;
}

// The SDK answers the price history as a plain array of { time, price }.
function prices(values: unknown[]): PriceHistory {
  return values.map((price, time) => ({ time, price })) as unknown as PriceHistory;
}

describe('passkey wallet chart', () => {
  beforeEach(() => {
    sessionStorage.clear();
    clearChartCache();
  });

  it('offers the five periods and starts on one week', () => {
    expect(WALLET_PERIODS).toEqual(['1d', '1w', '1m', '1y', 'all']);
    expect(DEFAULT_PERIOD).toBe('1w');
    expect(WALLET_PERIODS.map((period) => PERIOD_LABELS[period])).toEqual(['1D', '1W', '1M', '1Y', 'All']);
  });

  it('reads JSON numbers and decimal strings only', () => {
    expect(chartNumber(12.5)).toBe(12.5);
    expect(chartNumber('15000')).toBe(15000);
    expect(chartNumber(' ')).toBeUndefined();
    expect(chartNumber('abc')).toBeUndefined();
    expect(chartNumber(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(chartNumber(null)).toBeUndefined();
    expect(chartNumber(true)).toBeUndefined();
  });

  it('takes the total from the last balance point and keeps the test-value mark', () => {
    const history = balance(
      [
        { btc: '10000', fiat: 8 },
        { btc: '15000', fiat: '12.00' },
      ],
      true,
    );
    expect(hasBalance(history)).toBe(true);
    expect(walletChart(history)).toEqual({ kind: 'balance', values: [8, 12], total: 12, testValue: true });
  });

  it('skips unreadable points in the line and names no total without a fiat value', () => {
    expect(walletChart(balance([{ btc: '1', fiat: 'n/a' }, { btc: '2', fiat: 3 }]))).toMatchObject({
      values: [3],
      total: 3,
      testValue: false,
    });
    expect(walletChart(balance([{ btc: '1', fiat: null }]))).toEqual({
      kind: 'balance',
      values: [],
      total: undefined,
      testValue: false,
    });
    expect(walletChart(balance([]))).toEqual({ kind: 'balance', values: [], total: undefined, testValue: false });
  });

  it('never shows an older point as the total when the last one is unreadable', () => {
    expect(
      walletChart(
        balance([
          { btc: '1', fiat: 3 },
          { btc: '2', fiat: null },
        ]),
      ),
    ).toEqual({ kind: 'balance', values: [3], total: undefined, testValue: false });
    expect(
      walletChart(
        balance([
          { btc: '1', fiat: 3 },
          { btc: '2', fiat: 'n/a' },
        ]),
      ).total,
    ).toBeUndefined();
  });

  it('draws the BTC price for a wallet that held nothing over the period', () => {
    const empty = balance([
      { btc: '0', fiat: 0 },
      { btc: '0', fiat: 0 },
    ]);
    expect(hasBalance(empty)).toBe(false);
    expect(hasBalance(balance([]))).toBe(false);
    expect(walletChart(empty, prices([80000, '81000', 'x']))).toEqual({
      kind: 'price',
      values: [80000, 81000],
      total: 0,
      testValue: false,
    });
  });

  it('loads the balance history and asks for the price history only for an empty wallet', async () => {
    const api = {
      getBitcoinBalanceHistory: jest.fn().mockResolvedValue(balance([{ btc: '15000', fiat: 12 }])),
      getBtcPriceHistory: jest.fn().mockResolvedValue(prices([1, 2])),
    };
    await expect(loadWalletChart(api as never, 'BitcoinRegtest', ['a', 'b'], 'EUR', '1m')).resolves.toEqual({
      kind: 'balance',
      values: [12],
      total: 12,
      testValue: false,
    });
    expect(api.getBitcoinBalanceHistory).toHaveBeenCalledWith('BitcoinRegtest', {
      addresses: ['a', 'b'],
      currency: 'eur',
      period: '1m',
    });
    expect(api.getBtcPriceHistory).not.toHaveBeenCalled();

    api.getBitcoinBalanceHistory.mockResolvedValueOnce(balance([{ btc: '0', fiat: 0 }]));
    await expect(loadWalletChart(api as never, 'Bitcoin', ['a'], 'USD', 'all')).resolves.toEqual({
      kind: 'price',
      values: [1, 2],
      total: 0,
      testValue: false,
    });
    expect(api.getBtcPriceHistory).toHaveBeenCalledWith('usd', 'all');
  });

  it('keeps the total and the test-value mark of an empty wallet when the price history fails', async () => {
    const api = {
      getBitcoinBalanceHistory: jest.fn().mockResolvedValue(balance([{ btc: '0', fiat: 0 }], true)),
      getBtcPriceHistory: jest.fn().mockRejectedValue(new Error('price offline')),
    };
    await expect(loadWalletChart(api as never, 'BitcoinRegtest', ['a'], 'CHF', '1w')).resolves.toEqual({
      kind: 'price',
      values: [],
      total: 0,
      testValue: true,
    });
  });

  it('draws evenly spaced points scaled to the fixed chart box', () => {
    expect(chartPaths([])).toBeUndefined();
    const half = CHART_HEIGHT / 2;
    expect(chartPaths([7])).toEqual({
      line: `M0,${half}L${CHART_WIDTH},${half}`,
      area: `M0,${half}L${CHART_WIDTH},${half}L${CHART_WIDTH},${CHART_HEIGHT}L0,${CHART_HEIGHT}Z`,
    });
    expect(chartPaths([3, 3, 3])?.line).toBe(`M0,${half}L150,${half}L300,${half}`);
    expect(chartPaths([0, 10, 5])?.line).toBe('M0,60L150,4L300,32');
  });

  it('keys the cache per wallet, currency and period', () => {
    expect(chartCacheKey('BitcoinRegtest', ['bcrt1q0', 'bcrt1q1'], 'CHF', '1d')).toBe(
      `${CHART_CACHE_PREFIX}:BitcoinRegtest:bcrt1q0:CHF:1d`,
    );
  });

  it('keeps charts in tab memory only and forgets them all on clear', () => {
    const chart = { kind: 'price' as const, values: [1, 2], total: 0, testValue: true };
    const key = chartCacheKey('BitcoinRegtest', ['bcrt1q0'], 'CHF', '1w');
    writeChartCache(key, chart);
    expect(readChartCache(key)).toEqual(chart);
    writeChartCache(key, { kind: 'balance', values: [1], testValue: false });
    expect(readChartCache(key)).toEqual({ kind: 'balance', values: [1], testValue: false });
    expect(readChartCache('missing')).toBeUndefined();
    // Neither the address in the key nor the fiat history reaches a browser storage.
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.getItem(key)).toBeNull();

    clearChartCache();
    expect(readChartCache(key)).toBeUndefined();
  });
});
