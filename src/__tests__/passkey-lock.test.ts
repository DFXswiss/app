const mockClearChartCache = jest.fn();
jest.mock('../components/home/wallet/passkey-chart', () => ({
  clearChartCache: () => mockClearChartCache(),
}));

import {
  getWalletLockReason,
  lockOpenPasskey,
  setWalletLockReason,
  subscribeWalletLockReason,
} from '../components/home/wallet/passkey-lock';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

describe('lockOpenPasskey', () => {
  beforeEach(() => {
    mockClearChartCache.mockClear();
    setOpenPasskey(undefined);
    setWalletLockReason(undefined);
  });

  it('records why the wallet was locked, and a lock without a reason clears it', () => {
    const heard = jest.fn();
    const unsubscribe = subscribeWalletLockReason(heard);
    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });

    lockOpenPasskey('idle');
    expect(getWalletLockReason()).toBe('idle');
    expect(heard).toHaveBeenCalledTimes(1);

    // The same reason again tells nobody.
    setWalletLockReason('idle');
    expect(heard).toHaveBeenCalledTimes(1);

    // A later lock without an open wallet (the DFX logout after Sign out) keeps the sentence.
    lockOpenPasskey();
    expect(getWalletLockReason()).toBe('idle');
    expect(heard).toHaveBeenCalledTimes(1);

    // A lock of an open wallet without a reason (DFX logout, "Use another passkey") clears it.
    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
    lockOpenPasskey();
    expect(getWalletLockReason()).toBeUndefined();
    expect(heard).toHaveBeenCalledTimes(2);

    unsubscribe();
    setWalletLockReason('signed-out');
    expect(heard).toHaveBeenCalledTimes(2);
    expect(getWalletLockReason()).toBe('signed-out');
  });

  it('wipes the key ring, closes the session and drops the cached chart', () => {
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
  });
});
