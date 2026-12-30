import type { WalletPortfolio, WalletPortfolioAsset } from '@dfx.swiss/react';

// The balances of GET /v1/wallet/portfolio by asset (`holdings`), in the shape wallet-api answers them. The pinned
// @dfx.swiss/react does not type the field yet: once a published version exports `WalletPortfolioHolding` and
// `WalletPortfolio.holdings`, this module goes and its readers import the published types.

// One asset of the overview, summed by wallet-api over all its networks; a fiat balance is a holding with one part.
export interface WalletPortfolioHolding {
  // The asset's key: opaque, compared and never taken apart; `fiat:EUR` or `fiat:CHF` for a fiat balance.
  asset: string;
  symbol: string;
  name: string;
  // The unit of `balance`: the most decimals the asset has on any of its networks, 2 for a fiat balance.
  decimals: number;
  // An integer as a decimal string; null unless the balance of every part is known.
  balance: string | null;
  // In the currency of the portfolio; null unless the value of every part is known.
  value: number | null;
  state: WalletPortfolioAsset['state'];
  testValue: boolean;
  // The entries of `assets` summed here, each balance in the unit of its own registry entry.
  parts: WalletPortfolioAsset[];
}

// The holdings in the order wallet-api displays them, or undefined where its answer has none: the overview is then not
// available, and the app never sums `assets` itself.
export function holdingsOf(portfolio: WalletPortfolio): WalletPortfolioHolding[] | undefined {
  const { holdings } = portfolio as { holdings?: unknown };
  return Array.isArray(holdings) ? (holdings as WalletPortfolioHolding[]) : undefined;
}
