const mockClearChartCache = jest.fn();
const mockLogout = jest.fn();
const mockIdleLocks: { options: { delay: number; onIdle: () => void }; stop: jest.Mock }[] = [];
const mockTabLocks: {
  acquire: jest.Mock;
  takeOver: jest.Mock;
  release: jest.Mock;
  lost: (() => void)[];
}[] = [];
let mockAcquire: () => Promise<'acquired' | 'busy'> = async () => 'acquired';

jest.mock('../components/home/wallet/passkey-chart', () => ({
  clearChartCache: () => mockClearChartCache(),
}));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ logout: (session: unknown) => mockLogout(session) }),
}));
jest.mock('@dfx.swiss/wallet', () => ({
  IdleLock: function IdleLock(options: { delay: number; onIdle: () => void }) {
    const lock = { options, stop: jest.fn() };
    mockIdleLocks.push(lock);
    return lock;
  },
  TabLock: function TabLock() {
    const lock = {
      lost: [] as (() => void)[],
      acquire: jest.fn(() => mockAcquire()),
      takeOver: jest.fn(),
      release: jest.fn(),
      onLost(callback: () => void) {
        lock.lost.push(callback);
      },
    };
    mockTabLocks.push(lock);
    return lock;
  },
}));

import {
  holdWalletLock,
  lockWallet,
  startWalletGuards,
  WALLET_IDLE_MINUTES,
  WALLET_IDLE_MS,
} from '../components/home/wallet/passkey-guard';
import { getWalletLockReason, setWalletLockReason } from '../components/home/wallet/passkey-lock';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

function openSession(token = 'wallet-token'): OpenPasskey & { keys: { wipe: jest.Mock } } {
  const session = {
    token,
    bitcoinNetwork: 'regtest' as const,
    keys: { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>,
  };
  setOpenPasskey(session);
  return session as OpenPasskey & { keys: { wipe: jest.Mock } };
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('passkey wallet guards', () => {
  beforeEach(() => {
    mockIdleLocks.length = 0;
    mockTabLocks.length = 0;
    mockLogout.mockReset().mockResolvedValue(undefined);
    mockAcquire = async () => 'acquired';
    setOpenPasskey(undefined);
    setWalletLockReason(undefined);
  });

  it('locks after 15 minutes without activity (decision E-07)', () => {
    expect(WALLET_IDLE_MINUTES).toBe(15);
    expect(WALLET_IDLE_MS).toBe(15 * 60 * 1000);
  });

  it('locks the open wallet, ends its wallet-api session and names the reason', () => {
    const session = openSession();
    lockWallet('signed-out');
    expect(session.keys.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(getWalletLockReason()).toBe('signed-out');
    expect(mockLogout).toHaveBeenCalledWith(session);
  });

  it('keeps the lock when wallet-api cannot be reached', async () => {
    openSession();
    mockLogout.mockRejectedValueOnce(new Error('offline'));
    lockWallet('idle');
    await settle();
    expect(getOpenPasskey()).toBeUndefined();
    expect(getWalletLockReason()).toBe('idle');
  });

  it('does nothing without an open wallet', () => {
    lockWallet('idle');
    expect(mockLogout).not.toHaveBeenCalled();
    expect(getWalletLockReason()).toBeUndefined();
  });

  it('waits for a running payment and locks once the last hold ends', () => {
    const session = openSession();
    const first = holdWalletLock();
    const second = holdWalletLock();
    lockWallet('idle');
    expect(getOpenPasskey()).toBe(session);
    first();
    // Releasing twice counts once.
    first();
    expect(getOpenPasskey()).toBe(session);
    second();
    expect(getOpenPasskey()).toBeUndefined();
    expect(getWalletLockReason()).toBe('idle');
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('drops a waiting lock when another session is open by the end of the payment', () => {
    openSession('first');
    const release = holdWalletLock();
    lockWallet('other-tab');
    const next = openSession('second');
    release();
    expect(getOpenPasskey()).toBe(next);
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('ends a payment hold without a waiting lock quietly', () => {
    const session = openSession();
    holdWalletLock()();
    expect(getOpenPasskey()).toBe(session);
  });

  it('starts the idle lock with 15 minutes and locks when it fires', async () => {
    const session = openSession();
    const onTab = jest.fn();
    startWalletGuards(onTab);
    await settle();
    expect(onTab).toHaveBeenCalledWith('held');
    expect(mockIdleLocks[0].options.delay).toBe(WALLET_IDLE_MS);
    mockIdleLocks[0].options.onIdle();
    expect(session.keys.wipe).toHaveBeenCalledTimes(1);
    expect(getWalletLockReason()).toBe('idle');
  });

  it('reports another tab that holds the wallet, and takes it over with Use here', async () => {
    openSession();
    mockAcquire = async () => 'busy';
    const onTab = jest.fn();
    const guards = startWalletGuards(onTab);
    await settle();
    expect(onTab).toHaveBeenLastCalledWith('elsewhere');
    guards.takeOver();
    expect(mockTabLocks[0].takeOver).toHaveBeenCalledTimes(1);
    expect(onTab).toHaveBeenLastCalledWith('held');
  });

  it('locks when another tab takes the wallet over', async () => {
    const session = openSession();
    startWalletGuards(jest.fn());
    await settle();
    mockTabLocks[0].lost.forEach((handler) => handler());
    expect(session.keys.wipe).toHaveBeenCalledTimes(1);
    expect(getWalletLockReason()).toBe('other-tab');
  });

  it('stops both locks and ignores what they report afterwards', async () => {
    const session = openSession();
    let answer: (value: 'acquired' | 'busy') => void = () => undefined;
    mockAcquire = () => new Promise((resolve) => (answer = resolve));
    const onTab = jest.fn();
    const guards = startWalletGuards(onTab);
    guards.stop();
    expect(mockIdleLocks[0].stop).toHaveBeenCalledTimes(1);
    expect(mockTabLocks[0].release).toHaveBeenCalledTimes(1);
    answer('acquired');
    await settle();
    mockTabLocks[0].lost.forEach((handler) => handler());
    expect(onTab).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toBe(session);
  });
});
