import {
  WALLET_LABELS_KEY,
  dropWalletLabel,
  forgetWalletLabels,
  storeWalletLabel,
  walletLabels,
} from '../components/home/wallet/passkey-wallet-labels';

describe('wallet labels on the device', () => {
  beforeEach(() => window.localStorage.clear());

  it('keeps, reads and drops the name of a watch-only wallet by its id', () => {
    expect(walletLabels()).toEqual({});
    storeWalletLabel('a', 'Savings');
    storeWalletLabel('b', 'Cold storage');
    expect(walletLabels()).toEqual({ a: 'Savings', b: 'Cold storage' });
    expect(JSON.parse(window.localStorage.getItem(WALLET_LABELS_KEY) as string)).toEqual({
      a: 'Savings',
      b: 'Cold storage',
    });
    dropWalletLabel('a');
    expect(walletLabels()).toEqual({ b: 'Cold storage' });
  });

  it.each([
    ['broken JSON', '{'],
    ['an array', '["x"]'],
    ['null', 'null'],
    ['a number', '5'],
  ])('reads %s as no names', (_name, raw) => {
    window.localStorage.setItem(WALLET_LABELS_KEY, raw);
    expect(walletLabels()).toEqual({});
  });

  it('drops entries that are not names', () => {
    window.localStorage.setItem(WALLET_LABELS_KEY, JSON.stringify({ a: 'Savings', b: 5, c: null }));
    expect(walletLabels()).toEqual({ a: 'Savings' });
  });

  it('works without storage and when writing fails', () => {
    expect(walletLabels(undefined)).toEqual({});
    expect(() => storeWalletLabel('a', 'Savings', undefined)).not.toThrow();
    expect(() => dropWalletLabel('a', undefined)).not.toThrow();
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    } as unknown as Storage;
    expect(() => storeWalletLabel('a', 'Savings', full)).not.toThrow();
  });

  it('forgets every name this device kept and nothing else', () => {
    storeWalletLabel('a', 'Savings');
    window.localStorage.setItem('dfx.wallet.currency', 'EUR');
    forgetWalletLabels();
    expect(window.localStorage.getItem(WALLET_LABELS_KEY)).toBeNull();
    expect(window.localStorage.getItem('dfx.wallet.currency')).toBe('EUR');
    expect(() => forgetWalletLabels(undefined)).not.toThrow();
    const locked = {
      removeItem: () => {
        throw new Error('SecurityError');
      },
    } as unknown as Storage;
    expect(() => forgetWalletLabels(locked)).not.toThrow();
  });
});
