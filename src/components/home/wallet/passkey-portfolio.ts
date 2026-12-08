import BigNumber from 'bignumber.js';
import { CHART_HEIGHT, CHART_WIDTH, type WalletPeriod } from './passkey-chart';
import { fiatKey, type WalletCurrency } from './passkey-price';

// The pre-computed portfolio of wallet-api (switch `portfolioHistory` there, `walletPortfolio` here):
//
//   GET wallet/portfolio?currency=            -> { total, assets: [{ assetId, balance, value, state }], state, ... }
//   GET wallet/portfolio/history?currency=&period= -> { points: [{ time, value }], state, ... }
//   GET wallet/assets                         -> { networks, assets }: the central registry
//
// wallet-api answers all three from its own database; its sync service computes balances, values and the
// history beforehand, so the screen never waits for a chain or a price. An unknown balance or value is null
// with the state `syncing`, never 0, and `total` is null while one asset is unknown. Nothing here sums,
// prices or converts: this module reads the answers and keeps the last one per currency and period in tab
// memory for an instant repaint. The types follow the contract of DFXswiss/wallet-api#87 and #89 and the
// types of the client in DFXswiss/packages#310 (`WalletPortfolio`, `WalletPortfolioHistory` and
// `WalletAssetRegistry` of @dfx.swiss/core), until the app pins a release of @dfx.swiss/react that carries them.

export type PortfolioState = 'synced' | 'syncing' | 'stale';

type PortfolioCurrency = 'chf' | 'eur' | 'usd';

type AssetFamily = 'bitcoin' | 'evm' | 'spark';

export interface PortfolioAsset {
  // `<network id>:<symbol>` of the registry, for example `Bitcoin:BTC`.
  assetId: string;
  // `chain` today.
  source: string;
  // Integer of the smallest unit as a decimal string; null while unknown.
  balance: string | null;
  value: number | null;
  state: PortfolioState;
  testValue: boolean;
}

interface PortfolioStatus {
  currency: PortfolioCurrency;
  state: PortfolioState;
  syncedAt: string | null;
  pricesSyncedAt: string | null;
  pricesStale: boolean;
  testValue: boolean;
}

export interface Portfolio extends PortfolioStatus {
  total: number | null;
  assets: PortfolioAsset[];
}

export interface PortfolioPoint {
  time: number;
  value: number | null;
}

export interface PortfolioHistory extends PortfolioStatus {
  period: WalletPeriod;
  points: PortfolioPoint[];
}

export interface RegistryNetwork {
  id: string;
  name: string;
  family: AssetFamily;
  testnet: boolean;
}

export interface RegistryAsset {
  id: string;
  network: string;
  family: AssetFamily;
  symbol: string;
  name: string;
  decimals: number;
  type: 'native' | 'token';
  // Set exactly for a token.
  contractAddress: string | null;
  send: boolean;
  receive: boolean;
  sortOrder: number;
}

export interface AssetRegistry {
  networks: RegistryNetwork[];
  assets: RegistryAsset[];
  updatedAt: string;
}

export interface PortfolioApi {
  getPortfolio: (currency: PortfolioCurrency) => Promise<Portfolio>;
  getPortfolioHistory: (currency: PortfolioCurrency, period: WalletPeriod) => Promise<PortfolioHistory>;
  getAssets: () => Promise<AssetRegistry>;
}

export const PORTFOLIO_UNAVAILABLE = 'The portfolio is not available in this version of the wallet.';

// The portfolio calls of `useWalletApi`. A client without them (an SDK release before DFXswiss/packages#310)
// fails each call with a message instead of drawing a value it does not have.
export function portfolioApi(api: object): PortfolioApi {
  const calls = api as Partial<PortfolioApi>;
  const missing = (): Promise<never> => Promise.reject(new Error(PORTFOLIO_UNAVAILABLE));
  return {
    getPortfolio: (currency) => (calls.getPortfolio ? calls.getPortfolio(currency) : missing()),
    getPortfolioHistory: (currency, period) =>
      calls.getPortfolioHistory ? calls.getPortfolioHistory(currency, period) : missing(),
    getAssets: () => (calls.getAssets ? calls.getAssets() : missing()),
  };
}

export function loadPortfolio(api: PortfolioApi, currency: WalletCurrency): Promise<Portfolio> {
  return api.getPortfolio(fiatKey(currency));
}

export function loadPortfolioHistory(
  api: PortfolioApi,
  currency: WalletCurrency,
  period: WalletPeriod,
): Promise<PortfolioHistory> {
  return api.getPortfolioHistory(fiatKey(currency), period);
}

// The values wallet-api knows, oldest first.
export function historyValues(history: PortfolioHistory): number[] {
  return history.points.flatMap((point) => (point.value === null ? [] : [point.value]));
}

const CHART_PADDING = 4;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

// SVG paths of the line and the area below it, with each point at its `time`: wallet-api puts the points on a
// fixed grid and the last one at the time of its last computation. A point without a value leaves a gap. A
// single point or a flat series is a level line in the middle. Undefined without a known value.
export function historyPaths(points: PortfolioPoint[]): { line: string; area: string } | undefined {
  const values = points.flatMap((point) => (point.value === null ? [] : [point.value]));
  if (values.length === 0) return undefined;
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const start = points[0].time;
  const duration = points[points.length - 1].time - start;
  const x = (time: number) => (duration === 0 ? 0 : ((time - start) / duration) * CHART_WIDTH);
  const y = (value: number) =>
    span === 0 ? CHART_HEIGHT / 2 : CHART_PADDING + (1 - (value - min) / span) * (CHART_HEIGHT - 2 * CHART_PADDING);
  const segments: Array<Array<[number, number]>> = [[]];
  for (const point of points) {
    if (point.value === null) segments.push([]);
    else segments[segments.length - 1].push([round(x(point.time)), round(y(point.value))]);
  }
  const drawn = segments.filter((segment) => segment.length > 0);
  // One point in all: a level line over the whole width.
  if (points.length === 1) drawn[0].push([CHART_WIDTH, drawn[0][0][1]]);
  const join = (segment: Array<[number, number]>) => segment.map(([px, py]) => `${px},${py}`).join('L');
  return {
    line: drawn.map((segment) => `M${join(segment)}`).join(''),
    area: drawn
      .map(
        (segment) =>
          `M${segment[0][0]},${CHART_HEIGHT}L${join(segment)}L${segment[segment.length - 1][0]},${CHART_HEIGHT}Z`,
      )
      .join(''),
  };
}

// The `code` of a wallet-api error (ApiException of the SDK), if it names one.
export function portfolioErrorCode(error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

// 403 WalletFeatureDisabled: the feature is off in wallet-api, so the screen shows it as off.
export const FEATURE_DISABLED = 'WalletFeatureDisabled';

// One row of the asset list: a portfolio asset that the registry names, in the order wallet-api sorted the
// registry for display. An asset the registry does not list (a custom token) is not shown.
export interface AssetRow {
  asset: RegistryAsset;
  network?: RegistryNetwork;
  holding: PortfolioAsset;
}

export function assetRows(portfolio: Portfolio, registry: AssetRegistry): AssetRow[] {
  return registry.assets.flatMap((asset) => {
    const holding = portfolio.assets.find((item) => item.assetId === asset.id);
    if (!holding) return [];
    return [{ asset, network: registry.networks.find((network) => network.id === asset.network), holding }];
  });
}

// "0.0015 BTC": the balance of the smallest unit in the asset's own unit, as wallet-api names it.
export function formatAssetBalance(balance: string, asset: RegistryAsset): string {
  return `${new BigNumber(balance).shiftedBy(-asset.decimals).toFixed()} ${asset.symbol}`;
}

// "8 Dec 2026, 09:30": when the sync service last found the portfolio current.
export function formatSyncedAt(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

// The last answers, by currency (portfolio) and by currency and period (history), in this module only. The
// desk empties them when the session changes or ends, and on a reload.
const portfolioCache = new Map<string, Portfolio>();
const historyCache = new Map<string, PortfolioHistory>();

export function historyKey(currency: WalletCurrency, period: WalletPeriod): string {
  return `${currency}:${period}`;
}

export function readPortfolioCache(currency: WalletCurrency): Portfolio | undefined {
  return portfolioCache.get(currency);
}

export function writePortfolioCache(currency: WalletCurrency, portfolio: Portfolio): void {
  portfolioCache.set(currency, portfolio);
}

export function readHistoryCache(key: string): PortfolioHistory | undefined {
  return historyCache.get(key);
}

export function writeHistoryCache(key: string, history: PortfolioHistory): void {
  historyCache.set(key, history);
}

export function clearPortfolioCache(): void {
  portfolioCache.clear();
  historyCache.clear();
}
