import type { WalletBitcoinAccount } from '@dfx.swiss/core';
import type { WalletPortfolio } from '@dfx.swiss/react';
import type { ShownFiatBalances } from './passkey-fiat-balances';
import type { ShownHistoryList } from './passkey-offline';

export interface WalletHoldings {
  // The answers of the open session; undefined while they load or when they could not be read.
  account?: Pick<WalletBitcoinAccount, 'balance' | 'history' | 'historyComplete' | 'complete'>;
  // 'off': wallet-api has no portfolio for this wallet, so the Bitcoin account is its balance.
  portfolio?: { data?: WalletPortfolio; failed?: boolean } | 'off';
  // 'off' also while wallet-api does not offer the cash balances.
  fiat: ShownFiatBalances;
  history?: ShownHistoryList;
  // The wallet also has a Spark wallet; the Bitcoin account and its history say nothing of it.
  spark: boolean;
}

const isZero = (amount: string | null): boolean => amount !== null && Number(amount) === 0;

function noCash(fiat: ShownFiatBalances): boolean {
  if (fiat === 'off') return true;
  if (typeof fiat !== 'object') return false;
  if (fiat.state === 'notLinked') return true;
  return (
    fiat.state === 'ok' &&
    fiat.balances.every(({ available, reserved, pending }) => [available, reserved, pending].every(isZero))
  );
}

// Whether the wallet is known to hold nothing and to have no history, incoming unconfirmed payments included. Anything
// that still loads or syncs, or that could not be read, is not known, so it answers false.
export function walletEmpty({ account, portfolio, fiat, history, spark }: WalletHoldings): boolean {
  if (!account || account.complete === false || account.historyComplete === false) return false;
  if (account.balance.total !== 0 || account.history.length > 0) return false;
  if (portfolio !== 'off') {
    if (!portfolio?.data || portfolio.failed || portfolio.data.state !== 'synced') return false;
    if (!portfolio.data.assets.every((asset) => isZero(asset.balance))) return false;
  }
  if (!noCash(fiat)) return false;
  if (spark && (portfolio === 'off' || history?.list !== 'merged')) return false;
  if (history?.list === 'merged') return history.rows.length === 0 && !history.truncated;
  return history?.list === 'bitcoin';
}
