import {
  WALLET_CURRENCIES,
  WALLET_CURRENCY_KEY,
  currencySymbol,
  dropKnownWalletCurrency,
  fiatKey,
  formatMoney,
  forgetWalletCurrency,
  formatWalletAmount,
  isWalletCurrency,
  knownWalletCurrency,
  noteWalletCurrency,
  readWalletCurrency,
  storeWalletCurrency,
} from '../components/home/wallet/passkey-price';

describe('passkey wallet currency helpers', () => {
  beforeEach(() => localStorage.removeItem(WALLET_CURRENCY_KEY));

  it('offers CHF, EUR and USD with their symbols and fixture keys', () => {
    expect(WALLET_CURRENCIES).toEqual(['CHF', 'EUR', 'USD']);
    expect(WALLET_CURRENCIES.map(currencySymbol)).toEqual(['CHF', '€', '$']);
    expect(WALLET_CURRENCIES.map(fiatKey)).toEqual(['chf', 'eur', 'usd']);
    expect(isWalletCurrency('USD')).toBe(true);
    expect(isWalletCurrency('GBP')).toBe(false);
    expect(isWalletCurrency(null)).toBe(false);
  });

  it('reads the stored currency, accepts the old values and falls back to CHF', () => {
    expect(readWalletCurrency()).toBe('CHF');
    for (const stored of ['CHF', 'EUR', 'USD'] as const) {
      localStorage.setItem(WALLET_CURRENCY_KEY, stored);
      expect(readWalletCurrency()).toBe(stored);
    }
    localStorage.setItem(WALLET_CURRENCY_KEY, 'GBP');
    expect(readWalletCurrency()).toBe('CHF');
    storeWalletCurrency('USD');
    expect(localStorage.getItem(WALLET_CURRENCY_KEY)).toBe('USD');
  });

  it('keeps working when storage throws', () => {
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      expect(readWalletCurrency()).toBe('CHF');
      expect(() => storeWalletCurrency('EUR')).not.toThrow();
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it('forgets the choice an earlier build kept and never throws', () => {
    localStorage.setItem(WALLET_CURRENCY_KEY, 'EUR');
    localStorage.setItem('dfx.wallet.reload.v1', '1');
    forgetWalletCurrency();
    expect(localStorage.getItem(WALLET_CURRENCY_KEY)).toBeNull();
    expect(localStorage.getItem('dfx.wallet.reload.v1')).toBe('1');
    localStorage.removeItem('dfx.wallet.reload.v1');
    const removeItem = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      expect(() => forgetWalletCurrency()).not.toThrow();
    } finally {
      removeItem.mockRestore();
    }
  });

  it('knows the currency wallet-api answered last for one session, in memory alone', () => {
    const setItem = jest.spyOn(Storage.prototype, 'setItem');
    expect(knownWalletCurrency('token-a')).toBeUndefined();
    noteWalletCurrency('token-a', 'EUR');
    noteWalletCurrency('token-a', 'USD');
    expect(knownWalletCurrency('token-a')).toBe('USD');
    expect(knownWalletCurrency('token-b')).toBeUndefined();
    dropKnownWalletCurrency();
    expect(knownWalletCurrency('token-a')).toBeUndefined();
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it('formats a wallet-api amount without converting it', () => {
    expect(formatWalletAmount(1234.5, 'en-US')).toBe('1,234.50');
    expect(formatMoney(1234.5, 'USD', 'en-US')).toBe('$ 1,234.50');
    expect(formatMoney(0, 'CHF', 'en-US')).toBe('CHF 0.00');
  });
});
