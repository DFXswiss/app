import type {
  useWalletApi,
  WalletAssetPrice,
  WalletAssetPriceChange,
  WalletAssetPriceReason,
  WalletAssetRegistry,
} from '@dfx.swiss/react';
import { FEATURE_DISABLED, portfolioErrorCode } from './passkey-portfolio';
import { currencySymbol, fiatKey, formatMoney, type WalletCurrency } from './passkey-price';

// The price, chart and position of one asset (passkey-asset-details.tsx), read with the calls of `useWalletApi`:
//
//   getAssetPrice(asset)                           GET wallet/assets/:asset/price              -> WalletAssetPrice
//   getAssetPriceHistory(asset, currency, period)  GET wallet/assets/:asset/price/history?...  -> WalletAssetPriceHistory
//   getAssetPosition(asset, currency, period)      GET wallet/assets/:asset/position?...       -> WalletAssetPosition
//   getAssets()                                    GET wallet/assets, for the names alone      -> WalletAssetRegistry
//
// wallet-api computes every price, change, sum, value and share. This module only formats them and names in words why
// one is not known; an unknown one is null and is never shown as 0.

export type AssetApi = Pick<
  ReturnType<typeof useWalletApi>,
  'getAssetPrice' | 'getAssetPriceHistory' | 'getAssetPosition' | 'getAssets'
>;

// Why a read has no answer. `unknown-asset`: wallet-api does not list the asset key. `unavailable`: this wallet-api
// does not serve the route (404 without that code) or has it switched off. `session`: the wallet session has ended (401);
// only a new login helps. `error`: anything else; trying again may help.
export type AssetReadFailure = 'unknown-asset' | 'unavailable' | 'session' | 'error';

export function assetReadFailure(error: unknown): AssetReadFailure {
  const code = portfolioErrorCode(error);
  if (code === 'AssetNotFound') return 'unknown-asset';
  const { statusCode } = (error ?? {}) as { statusCode?: unknown };
  if (statusCode === 401) return 'session';
  return code === FEATURE_DISABLED || statusCode === 404 ? 'unavailable' : 'error';
}

// The price of one unit in the display currency; null while wallet-api does not know it, also for this currency alone.
export function priceIn(price: WalletAssetPrice, currency: WalletCurrency): number | null {
  return price[fiatKey(currency)];
}

const REASONS: Record<WalletAssetPriceReason, string> = {
  no_source: 'There is no price source for this asset.',
  not_synced: 'The price of this asset has not been synchronized yet.',
  outdated: 'The last known price is too old to be shown.',
  quote_unknown: 'The price of this asset is not known in CHF, EUR or USD.',
  simulated: 'Only a simulated price exists for this asset, so none is shown.',
};
export const PRICE_NOT_IN_CURRENCY = 'The price of this asset is not known in {{currency}}.';

// Why `priceIn` is null: the reason of the whole answer, else the chosen currency alone has no price. A reason this app
// does not know yet reads like that too.
export function priceReason(price: WalletAssetPrice): string {
  return (price.reason && REASONS[price.reason]) || PRICE_NOT_IN_CURRENCY;
}

// A price, a change of it or the value of a position: "CHF 80,000.00"; below one unit of the currency by significant
// digits ("CHF 0.00001234"), because two decimals would show a known one as zero.
export function formatPrice(value: number, currency: WalletCurrency, locale: string): string {
  if (value === 0 || Math.abs(value) >= 1) return formatMoney(value, currency, locale);
  const digits = new Intl.NumberFormat(locale, { minimumSignificantDigits: 2, maximumSignificantDigits: 4 });
  return `${currencySymbol(currency)} ${digits.format(value)}`;
}

export function formatPercent(value: number, locale: string): string {
  const digits = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${digits.format(value)} %`;
}

// "+CHF 70.20 (+3.04 %)": the change of the price as wallet-api computed it, no profit or loss of the customer.
export function formatChange(
  change: Pick<WalletAssetPriceChange, 'absolute' | 'percent'>,
  currency: WalletCurrency,
  locale: string,
): string {
  const sign = (value: number) => (value > 0 ? '+' : value < 0 ? '−' : '');
  const { absolute, percent } = change;
  const money = `${sign(absolute)}${formatPrice(Math.abs(absolute), currency, locale)}`;
  return `${money} (${sign(percent)}${formatPercent(Math.abs(percent), locale)})`;
}

// "8 Dec 2026" of the Unix seconds of a chart point.
export function formatPointDate(time: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(time * 1000));
}

// What the registry calls an asset and its networks. Until it is read, without it, and with a wallet-api whose registry
// names no asset key yet, the asset shows its key and a network its id.
export interface AssetNames {
  name: string;
  symbol: string;
  network: (id: string) => string;
}

export function assetNames(asset: string, registry?: WalletAssetRegistry): AssetNames {
  const entry = registry?.assets.find((item) => item.asset === asset);
  return {
    name: entry?.name ?? asset,
    symbol: entry?.symbol ?? asset,
    network: (id) => registry?.networks.find((item) => item.id === id)?.name ?? id,
  };
}
