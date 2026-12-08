import BigNumber from 'bignumber.js';
import type { WalletPeriod } from './passkey-chart';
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
// memory for an instant repaint. The types follow the contract of DFXswiss/wallet-api#87 and #89 and of
// the client in DFXswiss/packages#310 until a released @dfx.swiss/react carries them.

export type PortfolioState = 'synced' | 'syncing' | 'stale';

export interface PortfolioAsset {
  // `<network id>:<symbol>` of the registry, for example `Bitcoin:BTC`.
  assetId: string;
  source: string;
  // Integer of the smallest unit as a decimal string; null while unknown.
  balance: string | null;
  value: number | null;
  state: PortfolioState;
  testValue: boolean;
}

interface PortfolioStatus {
  currency: string;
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
  period: string;
  points: PortfolioPoint[];
}

export interface RegistryNetwork {
  id: string;
  name: string;
  family: string;
  testnet: boolean;
}

export interface RegistryAsset {
  id: string;
  network: string;
  family: string;
  symbol: string;
  name: string;
  decimals: number;
  type: string;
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
  getPortfolio: (currency: 'chf' | 'eur' | 'usd') => Promise<Portfolio>;
  getPortfolioHistory: (currency: 'chf' | 'eur' | 'usd', period: WalletPeriod) => Promise<PortfolioHistory>;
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

// The values to draw, oldest first: the points whose value wallet-api knows.
export function historyValues(history: PortfolioHistory): number[] {
  return history.points.flatMap((point) => (point.value === null ? [] : [point.value]));
}

// One row of the asset list: a portfolio asset that the registry names, in the registry's order. An asset
// the registry does not list (a custom token) is not shown.
export interface AssetRow {
  asset: RegistryAsset;
  network?: RegistryNetwork;
  holding: PortfolioAsset;
}

export function assetRows(portfolio: Portfolio, registry: AssetRegistry): AssetRow[] {
  return registry.assets
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .flatMap((asset) => {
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
