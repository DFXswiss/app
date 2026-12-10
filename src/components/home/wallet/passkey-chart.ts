import type { useWalletApi } from '@dfx.swiss/react';
import type { PasskeyBitcoinBlockchain } from './passkey-bitcoin';
import { fiatKey, type WalletCurrency } from './passkey-price';

// The balance card's total and chart. Both come from wallet-api through the SDK:
//
//   getBitcoinBalanceHistory(blockchain, { addresses, currency, period })
//     -> { blockchain, currency, period, points: [{ time, btc: "<sats>", fiat }], complete, testValue }
//   getBtcPriceHistory(currency, period)
//     -> [{ time, price }]: the BTC price per point in that currency
//
// The SDK takes the currency in lower case ('chf' | 'eur' | 'usd') and the period as
// '1d' | '1w' | '1m' | '1y' | 'all'; the app keeps CHF/EUR/USD and shows the period labels below.
//
// The total is the `fiat` of the last balance point; when that point names no readable value there is
// no total, never an older point's value. A wallet whose every point holds 0 sats shows the BTC price
// history instead; if that price history cannot be read, the total stays and only the chart is not
// available. Nothing here prices an amount or computes a change; this module only reads the
// answers, draws them and keeps the last answer per wallet, currency and period in tab memory for an
// instant repaint when the currency or period changes. Nothing is written to localStorage or
// sessionStorage; the desk empties the cache when the session ends.

type WalletApiHook = ReturnType<typeof useWalletApi>;
type ChartApi = Pick<WalletApiHook, 'getBitcoinBalanceHistory' | 'getBtcPriceHistory'>;
export type BalanceHistory = Awaited<ReturnType<WalletApiHook['getBitcoinBalanceHistory']>>;
export type PriceHistory = Awaited<ReturnType<WalletApiHook['getBtcPriceHistory']>>;
export type WalletPeriod = Parameters<WalletApiHook['getBtcPriceHistory']>[1];

export const WALLET_PERIODS: readonly WalletPeriod[] = ['1d', '1w', '1m', '1y', 'all'];
export const DEFAULT_PERIOD: WalletPeriod = '1w';

// What the period buttons say; 'All' is a translation key, the others are shown as they are.
export const PERIOD_LABELS: Record<WalletPeriod, string> = {
  '1d': '1D',
  '1w': '1W',
  '1m': '1M',
  '1y': '1Y',
  all: 'All',
};

export interface WalletChart {
  // 'price' when the balance is 0 at every point and the chart shows the BTC price instead.
  kind: 'balance' | 'price';
  // The values to draw, oldest first, in the chosen currency.
  values: number[];
  // The fiat value of the last balance point; undefined when that point names no readable value.
  total?: number;
  // wallet-api marks a test network valued at the mainnet BTC price.
  testValue: boolean;
}

// A JSON number or a decimal string from wallet-api; anything else is not a value.
export function chartNumber(value: unknown): number | undefined {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : undefined;
}

function numbers(values: unknown[]): number[] {
  return values.map(chartNumber).filter((value): value is number => value !== undefined);
}

// True when at least one point holds sats.
export function hasBalance(history: BalanceHistory): boolean {
  return history.points.some((point) => chartNumber(point.btc) !== 0);
}

export function walletChart(balance: BalanceHistory, price?: PriceHistory): WalletChart {
  return {
    kind: price ? 'price' : 'balance',
    values: numbers(price ? price.map((point) => point.price) : balance.points.map((point) => point.fiat)),
    total: chartNumber(balance.points.at(-1)?.fiat),
    testValue: balance.testValue === true,
  };
}

export async function loadWalletChart(
  api: ChartApi,
  blockchain: PasskeyBitcoinBlockchain,
  addresses: string[],
  currency: WalletCurrency,
  period: WalletPeriod,
): Promise<WalletChart> {
  const fiat = fiatKey(currency);
  const balance = await api.getBitcoinBalanceHistory(blockchain, { addresses, currency: fiat, period });
  if (hasBalance(balance)) return walletChart(balance);
  // The total and the test-value mark come from the balance history that was read; a failed price
  // history only leaves the chart without values ("Chart not available"), never the total.
  const price = await api.getBtcPriceHistory(fiat, period).catch(() => [] as unknown as PriceHistory);
  return walletChart(balance, price);
}

export const CHART_WIDTH = 300;
export const CHART_HEIGHT = 64;
const CHART_PADDING = 4;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

// SVG paths of the line and the area below it. Points are spaced evenly; a single point or a flat
// series is a level line in the middle. Undefined without a value.
export function chartPaths(values: number[]): { line: string; area: string } | undefined {
  if (values.length === 0) return undefined;
  const series = values.length === 1 ? [values[0], values[0]] : values;
  const min = Math.min(...series);
  const span = Math.max(...series) - min;
  const step = CHART_WIDTH / (series.length - 1);
  const y = (value: number) =>
    span === 0 ? CHART_HEIGHT / 2 : CHART_PADDING + (1 - (value - min) / span) * (CHART_HEIGHT - 2 * CHART_PADDING);
  const line = `M${series.map((value, index) => `${round(index * step)},${round(y(value))}`).join('L')}`;
  return { line, area: `${line}L${CHART_WIDTH},${CHART_HEIGHT}L0,${CHART_HEIGHT}Z` };
}

export const CHART_CACHE_PREFIX = 'dfx.wallet.chart.v1';

// One entry per wallet (blockchain and first receive address), currency and period.
export function chartCacheKey(
  blockchain: PasskeyBitcoinBlockchain,
  addresses: string[],
  currency: WalletCurrency,
  period: WalletPeriod,
): string {
  return `${CHART_CACHE_PREFIX}:${blockchain}:${addresses[0]}:${currency}:${period}`;
}

// The cache lives in this module only, never in a browser storage: it holds the first receive address
// and the fiat history of the balance, which must not outlive the session.
const chartCache = new Map<string, WalletChart>();

export function readChartCache(key: string): WalletChart | undefined {
  return chartCache.get(key);
}

export function writeChartCache(key: string, chart: WalletChart): void {
  chartCache.set(key, chart);
}

export function clearChartCache(): void {
  chartCache.clear();
}
