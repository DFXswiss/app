import type {
  useWalletApi,
  WalletAssetRegistry,
  WalletPortfolio,
  WalletPortfolioAsset,
  WalletPortfolioFiatAssetId,
  WalletPortfolioHistory,
  WalletPortfolioPoint,
  WalletPortfolioSource,
  WalletRegistryAsset,
  WalletRegistryNetwork,
} from '@dfx.swiss/react';
import BigNumber from 'bignumber.js';
import { CHART_HEIGHT, CHART_WIDTH, type WalletPeriod } from './passkey-chart';
import { fiatKey, formatMoney, type WalletCurrency } from './passkey-price';

// The pre-computed portfolio of wallet-api (its feature `portfolioHistory`, the only switch of it), read with
// the calls of `useWalletApi`:
//
//   getPortfolio(currency)                 GET wallet/portfolio?currency=          -> WalletPortfolio
//   getPortfolioHistory(currency, period)  GET wallet/portfolio/history?...         -> WalletPortfolioHistory
//   getAssets()                            GET wallet/assets (switch `assetList`)   -> WalletAssetRegistry
//
// wallet-api answers all three from its own database; its sync service computes balances, values and the
// history beforehand, so the screen never waits for a chain or a price. An unknown balance or value is null
// with the state `syncing`, never 0, and `total` is null while one asset is unknown. Nothing here sums,
// prices or converts: this module reads the answers and keeps the last one per currency and period in tab
// memory for an instant repaint.

type WalletApiHook = ReturnType<typeof useWalletApi>;
export type PortfolioApi = Pick<WalletApiHook, 'getPortfolio' | 'getPortfolioHistory' | 'getAssets'>;

export function loadPortfolio(api: PortfolioApi, currency: WalletCurrency): Promise<WalletPortfolio> {
  return api.getPortfolio(fiatKey(currency));
}

export function loadPortfolioHistory(
  api: PortfolioApi,
  currency: WalletCurrency,
  period: WalletPeriod,
): Promise<WalletPortfolioHistory> {
  return api.getPortfolioHistory(fiatKey(currency), period);
}

// The values wallet-api knows, oldest first.
export function historyValues(history: WalletPortfolioHistory): number[] {
  return history.points.flatMap((point) => (point.value === null ? [] : [point.value]));
}

const CHART_PADDING = 4;
// Half the width of the level line that draws a known value between two gaps.
const POINT_TICK = 3;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

// SVG paths of the line and the area below it, with each point at its `time`: wallet-api puts the points on a
// fixed grid and the last one at the time of its last computation. A point without a value leaves a gap; a known
// value between two gaps is a short level line. A single point or a flat series is a level line in the middle.
// Undefined without a known value.
export function historyPaths(points: WalletPortfolioPoint[]): { line: string; area: string } | undefined {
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
  const drawn = segments
    .filter((segment) => segment.length > 0)
    .map((segment): Array<[number, number]> => {
      if (segment.length > 1) return segment;
      const [[px, py]] = segment;
      // One point in all: a level line over the whole width.
      if (points.length === 1) {
        return [
          [px, py],
          [CHART_WIDTH, py],
        ];
      }
      // A known value with a gap on both sides: a short level line, so it stays visible.
      return [
        [Math.max(0, px - POINT_TICK), py],
        [Math.min(CHART_WIDTH, px + POINT_TICK), py],
      ];
    });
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

// One row of the asset list: a holding of the portfolio (one per asset and source) whose asset the registry names,
// in the order wallet-api sorted the registry for display and, within an asset, in the order of the portfolio. An
// asset the registry does not list (a custom token) is not shown, except the fiat balances (`FiatHoldingRow`, below).
// The source does not decide a registry row: a holding of a source the app does not know yet shows like any other.
// Nothing is summed.
export interface AssetRow {
  asset: WalletRegistryAsset;
  network?: WalletRegistryNetwork;
  holding: WalletPortfolioAsset;
}

// The EUR and CHF balances of the linked DFX account in the portfolio (README of wallet-api, "Portfolio"): holdings of
// the source `fiat` (`WalletPortfolioSource`) with the assets `fiat:EUR` and `fiat:CHF` (`WalletPortfolioFiatAssetId`),
// a balance in cents. The registry does not list them, so they get rows of their own; wallet-api answers them only
// while its fiat features are on, and its total already includes their value.
export type FiatHoldingCurrency = 'EUR' | 'CHF';

const FIAT_HOLDINGS: Record<WalletPortfolioFiatAssetId, FiatHoldingCurrency> = { 'fiat:EUR': 'EUR', 'fiat:CHF': 'CHF' };

export const FIAT_SOURCE: WalletPortfolioSource = 'fiat';

export interface FiatHoldingRow {
  fiat: FiatHoldingCurrency;
  holding: WalletPortfolioAsset;
}

export type PortfolioRow = AssetRow | FiatHoldingRow;

// What the asset list (passkey-asset-list.tsx) reads of a row, and all the offline display copy keeps of one: the
// asset's name, network id, symbol and decimals, the network's name (and, in the open wallet, its family, whose address
// the row shows), and the holding's asset id, source, balance, value and state.
export type ShownHolding = Pick<WalletPortfolioAsset, 'assetId' | 'source' | 'balance' | 'value' | 'state'>;

export interface ShownAssetRow {
  asset: Pick<WalletRegistryAsset, 'name' | 'network' | 'symbol' | 'decimals'>;
  network?: Pick<WalletRegistryNetwork, 'name'> & Partial<Pick<WalletRegistryNetwork, 'family'>>;
  holding: ShownHolding;
}

export interface ShownFiatHoldingRow {
  fiat: FiatHoldingCurrency;
  holding: ShownHolding;
}

export type ShownPortfolioRow = ShownAssetRow | ShownFiatHoldingRow;

export function isFiatHoldingRow(row: ShownPortfolioRow): row is ShownFiatHoldingRow {
  return 'fiat' in row;
}

function fiatHoldingCurrency(holding: WalletPortfolioAsset): FiatHoldingCurrency | undefined {
  return holding.source === FIAT_SOURCE && Object.hasOwn(FIAT_HOLDINGS, holding.assetId)
    ? FIAT_HOLDINGS[holding.assetId as WalletPortfolioFiatAssetId]
    : undefined;
}

// The registry network of a holding: the network id of its asset id (`<network id>:<symbol>`); none for a fiat balance,
// which belongs to no network.
export function holdingNetwork(holding: WalletPortfolioAsset): string | undefined {
  if (fiatHoldingCurrency(holding)) return undefined;
  const separator = holding.assetId.indexOf(':');
  return separator > 0 ? holding.assetId.slice(0, separator) : holding.assetId;
}

// The portfolio as far as wallet-api offers the networks of its holdings (`networks` of GET /v1/wallet/config): only the
// holdings of offered networks and the fiat balances. Where a holding left out has a value other than 0 (or one not
// known), the total is that of the holdings kept (null while any of their values is unknown, as wallet-api's own total)
// and `partial` is set, since wallet-api's history points sum every holding and so cannot be shown; a holding left out
// that is worth nothing changes neither, so the answer's total stays.
export function offeredPortfolio(
  portfolio: WalletPortfolio,
  offered: (network: string) => boolean,
): { portfolio: WalletPortfolio; partial: boolean } {
  const kept = (holding: WalletPortfolioAsset) => {
    const network = holdingNetwork(holding);
    return network === undefined || offered(network);
  };
  const assets = portfolio.assets.filter(kept);
  if (assets.length === portfolio.assets.length) return { portfolio, partial: false };
  const partial = portfolio.assets.some((holding) => !kept(holding) && holding.value !== 0);
  if (!partial) return { portfolio: { ...portfolio, assets }, partial: false };
  const known = assets.every((holding) => holding.value !== null);
  const total = known ? assets.reduce((sum, holding) => sum + (holding.value as number), 0) : null;
  return { portfolio: { ...portfolio, assets, total }, partial: true };
}

// The registry rows, then the fiat balances in the order of the portfolio.
// `offered`: whether wallet-api offers the registry network of an asset (`networks` of GET /v1/wallet/config); a holding
// on a network it does not offer has no row. Fiat balances belong to no network.
export function assetRows(
  portfolio: WalletPortfolio,
  registry: WalletAssetRegistry,
  offered: (network: string) => boolean = () => true,
): PortfolioRow[] {
  const registryRows: PortfolioRow[] = registry.assets.flatMap((asset) => {
    if (!offered(asset.network)) return [];
    const network = registry.networks.find((item) => item.id === asset.network);
    return portfolio.assets
      .filter((holding) => holding.assetId === asset.id)
      .map((holding) => ({ asset, network, holding }));
  });
  const fiatRows: PortfolioRow[] = portfolio.assets.flatMap((holding) => {
    const fiat = fiatHoldingCurrency(holding);
    return fiat ? [{ fiat, holding }] : [];
  });
  return [...registryRows, ...fiatRows];
}

// "€ 12.34": a fiat balance in cents as money of its own currency.
export function formatFiatHolding(balance: string, fiat: FiatHoldingCurrency, locale: string): string {
  return formatMoney(new BigNumber(balance).shiftedBy(-2).toNumber(), fiat, locale);
}

// "0.0015 BTC": the balance of the smallest unit in the asset's own unit, as wallet-api names it.
export function formatAssetBalance(balance: string, asset: Pick<WalletRegistryAsset, 'symbol' | 'decimals'>): string {
  return `${new BigNumber(balance).shiftedBy(-asset.decimals).toFixed()} ${asset.symbol}`;
}

// "8 Dec 2026, 09:30": when the sync service last found the portfolio current.
export function formatSyncedAt(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

// The last answers, by currency (portfolio) and by currency and period (history), in this module only. The
// desk empties them when the session changes or ends, and on a reload.
const portfolioCache = new Map<string, WalletPortfolio>();
const historyCache = new Map<string, WalletPortfolioHistory>();

export function historyKey(currency: WalletCurrency, period: WalletPeriod): string {
  return `${currency}:${period}`;
}

export function readPortfolioCache(currency: WalletCurrency): WalletPortfolio | undefined {
  return portfolioCache.get(currency);
}

export function writePortfolioCache(currency: WalletCurrency, portfolio: WalletPortfolio): void {
  portfolioCache.set(currency, portfolio);
}

export function readHistoryCache(key: string): WalletPortfolioHistory | undefined {
  return historyCache.get(key);
}

export function writeHistoryCache(key: string, history: WalletPortfolioHistory): void {
  historyCache.set(key, history);
}

export function clearPortfolioCache(): void {
  portfolioCache.clear();
  historyCache.clear();
}
