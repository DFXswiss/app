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
const mockForgetRestoredEntry = jest.fn();
jest.mock('../components/home/wallet/passkey-reload', () => ({
  forgetOpenPasskey: (token?: string) => mockForgetOpenPasskey(token),
  forgetRestoredEntry: (token: string, end: number) => mockForgetRestoredEntry(token, end),
}));

import { chooseContact, chosenContact } from '../components/home/wallet/passkey-contact-choice';
import {
  getEndedPayment,
  getWalletLockReason,
  lockOfflineView,
  lockOpenPasskey,
  markWalletClosed,
  setEndedPayment,
  setWalletLockReason,
  subscribeWalletLockReason,
  walletClosedInTab,
} from '../components/home/wallet/passkey-lock';
import { dropWalletDisplay, getWalletDisplay, showWalletDisplay } from '../components/home/wallet/passkey-offline';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { FeatureFlags } from '../config/feature-flags';

describe('lockOpenPasskey', () => {
  beforeEach(() => {
    mockClearChartCache.mockClear();
    mockClearPortfolioCache.mockClear();
    mockForgetOpenPasskey.mockClear();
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

  it('knows that the wallet closed in this tab, also by a lock without a reason, until the next login', () => {
    // A DFX logout without an open wallet closes none.
    lockOpenPasskey();
    expect(walletClosedInTab()).toBe(false);

    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
    lockOpenPasskey();
    expect(getWalletLockReason()).toBeUndefined();
    expect(walletClosedInTab()).toBe(true);

    // The next login clears it (openSession of connect-passkey.tsx).
    setWalletLockReason(undefined);
    expect(walletClosedInTab()).toBe(false);
    markWalletClosed();
    expect(walletClosedInTab()).toBe(true);
    setWalletLockReason(undefined);
    setWalletLockReason('idle');
    expect(walletClosedInTab()).toBe(true);
  });

  // How a payment ended that the lock stopped: said beside the reason of that lock, never beside a later one.
  it('keeps the sentence of the payment a lock ended until the next login or the next lock', () => {
    const heard = jest.fn();
    const unsubscribe = subscribeWalletLockReason(heard);
    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
    lockOpenPasskey('idle');
    setEndedPayment('It ended.');
    expect(getEndedPayment()).toBe('It ended.');
    expect(heard).toHaveBeenCalledTimes(2);
    setEndedPayment('It ended.');
    expect(heard).toHaveBeenCalledTimes(2);
    // The logout that follows without an open wallet keeps both sentences.
    lockOpenPasskey();
    expect(getEndedPayment()).toBe('It ended.');

    setWalletLockReason(undefined);
    expect(getEndedPayment()).toBeUndefined();
    setEndedPayment('It ended.');
    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
    lockOpenPasskey('signed-out');
    expect(getEndedPayment()).toBeUndefined();
    unsubscribe();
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
    expect(mockForgetOpenPasskey).toHaveBeenCalledWith(undefined);
  });

  it.each([undefined, 'idle', 'signed-out', 'other-tab'] as const)(
    'forgets the contact chosen for a payment (reason: %s)',
    (reason) => {
      setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
      chooseContact('token', { name: 'Anna', address: 'bc1q' });
      lockOpenPasskey(reason);
      expect(chosenContact('token')).toBeUndefined();
    },
  );

  // Another tab took the wallet over and may keep its own new session for a reload by now: this tab removes only
  // the entry of its own session.
  it('removes only the own kept session when another tab took the wallet over', () => {
    setOpenPasskey({ token: 'own-token', bitcoinNetwork: 'regtest' });
    lockOpenPasskey('other-tab');
    expect(mockForgetOpenPasskey).toHaveBeenCalledWith('own-token');

    // Without an open wallet there is no own session to name: everything kept goes.
    lockOpenPasskey('other-tab');
    expect(mockForgetOpenPasskey).toHaveBeenLastCalledWith(undefined);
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

// Switch walletOfflineView: the offline view of a kept wallet shows the display copy without an open session. The cases
// switch it on themselves, whatever src/config/features/ holds.
describe('lockOfflineView', () => {
  const display = {
    v: 2 as const,
    accountId: 'account-1',
    syncedAt: 1,
    currency: 'CHF' as const,
    network: 'regtest' as const,
  };
  const configuredOfflineView = FeatureFlags.walletOfflineView;

  afterAll(() => {
    FeatureFlags.walletOfflineView = configuredOfflineView;
  });

  beforeEach(() => {
    FeatureFlags.walletOfflineView = true;
    mockForgetOpenPasskey.mockClear();
    mockForgetRestoredEntry.mockClear();
    setOpenPasskey(undefined);
    setWalletLockReason(undefined);
    dropWalletDisplay();
  });

  it('drops the copy, shows the reason and removes only the entry the copy was read from, with its marker', () => {
    showWalletDisplay({ entry: 'entry-token', end: 1234, display });
    lockOfflineView('idle');
    expect(getWalletDisplay()).toBeUndefined();
    expect(getWalletLockReason()).toBe('idle');
    expect(mockForgetRestoredEntry).toHaveBeenCalledWith('entry-token', 1234);
    expect(mockForgetOpenPasskey).not.toHaveBeenCalled();
  });

  it('does nothing without such a view, also beside the copy of an open session', () => {
    lockOfflineView('signed-out');
    setOpenPasskey({ token: 'open-token', bitcoinNetwork: 'regtest' });
    showWalletDisplay({ token: 'open-token', display });
    lockOfflineView('signed-out');
    expect(getWalletDisplay()?.token).toBe('open-token');
    expect(getWalletLockReason()).toBeUndefined();
    expect(mockForgetRestoredEntry).not.toHaveBeenCalled();
  });
});
