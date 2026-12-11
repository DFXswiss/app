const mockClearChartCache = jest.fn();
const mockClearPortfolioCache = jest.fn();
jest.mock('../components/home/wallet/passkey-chart', () => ({
  clearChartCache: () => mockClearChartCache(),
}));
jest.mock('../components/home/wallet/passkey-portfolio', () => ({
  clearPortfolioCache: () => mockClearPortfolioCache(),
}));

import { lastUnshownErrorCode, passkeyErrorMessage } from '../components/home/wallet/passkey-error-text';

const mockForgetOpenPasskey = jest.fn();
jest.mock('../components/home/wallet/passkey-reload', () => ({
  forgetOpenPasskey: () => mockForgetOpenPasskey(),
}));

import { lockOpenPasskey } from '../components/home/wallet/passkey-lock';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

describe('lockOpenPasskey', () => {
  beforeEach(() => {
    mockClearChartCache.mockClear();
    mockClearPortfolioCache.mockClear();
    mockForgetOpenPasskey.mockClear();
    setOpenPasskey(undefined);
  });

  it('wipes the key ring, closes the session, drops the cached chart and portfolio and what a reload would open', () => {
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
    expect(mockForgetOpenPasskey).toHaveBeenCalledTimes(1);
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

  // A DFX logout on a page that never opened the wallet still removes the session a reload would open.
  it('closes a session without a key ring and removes the kept session also when none is open', () => {
    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
    lockOpenPasskey();
    expect(getOpenPasskey()).toBeUndefined();

    lockOpenPasskey();
    expect(getOpenPasskey()).toBeUndefined();
    expect(mockClearChartCache).toHaveBeenCalledTimes(2);
    expect(mockClearPortfolioCache).toHaveBeenCalledTimes(2);
    expect(mockForgetOpenPasskey).toHaveBeenCalledTimes(2);
  });

  it("forgets the code of the last error that showed the general sentence, so the next wallet's diagnostic does not carry it", () => {
    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
    // AddressConflict has no text of its own: it shows the general sentence and is kept for the next diagnostic.
    passkeyErrorMessage({ statusCode: 409, code: 'AddressConflict', message: 'AddressConflict' });
    expect(lastUnshownErrorCode()).toBe('AddressConflict');

    lockOpenPasskey();

    expect(lastUnshownErrorCode()).toBeUndefined();
  });
});
