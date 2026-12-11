const mockClearChartCache = jest.fn();
const mockClearPortfolioCache = jest.fn();
jest.mock('../components/home/wallet/passkey-chart', () => ({
  clearChartCache: () => mockClearChartCache(),
}));
jest.mock('../components/home/wallet/passkey-portfolio', () => ({
  clearPortfolioCache: () => mockClearPortfolioCache(),
}));

import { lockOpenPasskey } from '../components/home/wallet/passkey-lock';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

describe('lockOpenPasskey', () => {
  beforeEach(() => {
    mockClearChartCache.mockClear();
    mockClearPortfolioCache.mockClear();
    setOpenPasskey(undefined);
  });

  it('wipes the key ring, closes the session and drops the cached chart and portfolio', () => {
    const wipe = jest.fn();
    setOpenPasskey({
      token: 'token',
      bitcoinNetwork: 'regtest',
      keys: { wipe } as unknown as NonNullable<OpenPasskey['keys']>,
    });

    lockOpenPasskey();

    expect(wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(mockClearChartCache).toHaveBeenCalledTimes(1);
    expect(mockClearPortfolioCache).toHaveBeenCalledTimes(1);
  });

  it('wipes the opened imported wallets and the slot key as well (M-03 part B)', () => {
    const wipe = jest.fn();
    const importsWipe = jest.fn();
    setOpenPasskey({
      token: 'token',
      bitcoinNetwork: 'regtest',
      keys: { wipe } as unknown as NonNullable<OpenPasskey['keys']>,
      imports: { wipe: importsWipe } as unknown as NonNullable<OpenPasskey['imports']>,
    });

    lockOpenPasskey();

    expect(importsWipe).toHaveBeenCalledTimes(1);
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('wipes the slot key of the further wallets with the key ring', () => {
    const wipeKeys = jest.fn();
    const wipeWallets = jest.fn();
    setOpenPasskey({
      token: 'token',
      bitcoinNetwork: 'regtest',
      keys: { wipe: wipeKeys } as unknown as NonNullable<OpenPasskey['keys']>,
      wallets: { wipe: wipeWallets } as unknown as NonNullable<OpenPasskey['wallets']>,
    });

    lockOpenPasskey();

    expect(wipeKeys).toHaveBeenCalledTimes(1);
    expect(wipeWallets).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('drops the data key of a password wallet with its key ring', () => {
    const wipe = jest.fn();
    const lock = jest.fn();
    setOpenPasskey({
      token: 'token',
      accountId: 'account-1',
      bitcoinNetwork: 'regtest',
      keys: { wipe } as unknown as NonNullable<OpenPasskey['keys']>,
      password: { lock } as unknown as NonNullable<OpenPasskey['password']>,
    });

    lockOpenPasskey();

    expect(wipe).toHaveBeenCalledTimes(1);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('closes a session without a key ring and does nothing harmful when none is open', () => {
    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
    lockOpenPasskey();
    expect(getOpenPasskey()).toBeUndefined();

    lockOpenPasskey();
    expect(getOpenPasskey()).toBeUndefined();
    expect(mockClearChartCache).toHaveBeenCalledTimes(2);
    expect(mockClearPortfolioCache).toHaveBeenCalledTimes(2);
  });
});
