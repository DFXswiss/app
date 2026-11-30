// Display currency of the passkey wallet. Display only: every fiat value the wallet shows comes from
// wallet-api (the balance and BTC price histories) for the chosen currency. Nothing here reads a price
// or converts an amount.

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
