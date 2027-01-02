// Display currency of the passkey wallet. Display only: every fiat value the wallet shows comes from
// wallet-api (the balance and BTC price histories) for the chosen currency. Nothing here reads a price
// or converts an amount.
//
// Where the choice lives: while the switch walletDataCentral is off, in the localStorage key below (a known
// violation of "The device never stores wallet data", CONTRIBUTING.md). While it is on, wallet-api stores it
// (GET and POST /v1/wallet/settings, its feature walletSettings; passkey-desk.tsx), the app never reads or
// writes that key, and forgetWalletCurrency removes what an earlier build kept (owner decision of 2026-12-12:
// deleted, not uploaded).

export type WalletCurrency = 'CHF' | 'EUR' | 'USD';
export const WALLET_CURRENCIES: readonly WalletCurrency[] = ['CHF', 'EUR', 'USD'];
export const WALLET_CURRENCY_KEY = 'dfx.wallet.currency';

const SYMBOLS: Record<WalletCurrency, string> = { CHF: 'CHF', EUR: '€', USD: '$' };

export function currencySymbol(currency: WalletCurrency): string {
  return SYMBOLS[currency];
}

export function isWalletCurrency(value: unknown): value is WalletCurrency {
  return typeof value === 'string' && (WALLET_CURRENCIES as readonly string[]).includes(value);
}

// Earlier versions stored 'CHF' or 'EUR' under the same key; both stay valid. Anything else is CHF.
export function readWalletCurrency(): WalletCurrency {
  try {
    const stored = localStorage.getItem(WALLET_CURRENCY_KEY);
    return isWalletCurrency(stored) ? stored : 'CHF';
  } catch {
    return 'CHF';
  }
}

export function storeWalletCurrency(currency: WalletCurrency): void {
  try {
    localStorage.setItem(WALLET_CURRENCY_KEY, currency);
  } catch {
    // Keep the selection in memory when storage is unavailable.
  }
}

// Removes the choice an earlier build kept on this device (switch walletDataCentral on). Best effort.
export function forgetWalletCurrency(): void {
  try {
    localStorage.removeItem(WALLET_CURRENCY_KEY);
  } catch {
    // Nothing reads it while the switch is on; the next start tries again.
  }
}

// Switch walletDataCentral on: the currency wallet-api answered last for the open session (`token`), in this tab's memory
// only, so a page of the same session need not wait for the settings before it asks for values in that currency.
// wallet-client.ts notes it with every settings answer; it goes with the session (setOpenPasskey).
let known: { token: string; currency: WalletCurrency } | undefined;

export function noteWalletCurrency(token: string, currency: WalletCurrency): void {
  known = { token, currency };
}

export function knownWalletCurrency(token: string): WalletCurrency | undefined {
  return known?.token === token ? known.currency : undefined;
}

export function dropKnownWalletCurrency(): void {
  known = undefined;
}

export function formatWalletAmount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

// "CHF 1,234.50": the amount behind the symbol of the chosen currency.
export function formatMoney(value: number, currency: WalletCurrency, locale: string): string {
  return `${currencySymbol(currency)} ${formatWalletAmount(value, locale)}`;
}

// The fiat key of a handbook fixture row ('chf' | 'eur' | 'usd').
export function fiatKey(currency: WalletCurrency): 'chf' | 'eur' | 'usd' {
  return currency.toLowerCase() as 'chf' | 'eur' | 'usd';
}
