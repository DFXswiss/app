const mockClearChartCache = jest.fn();
const mockLogout = jest.fn();
const mockIdleLocks: { options: { delay: number; onIdle: () => void }; stop: jest.Mock }[] = [];
type MockLockManager = {
  request: (
    name: string,
    options: { steal?: boolean; ifAvailable?: boolean },
    callback: (lock: unknown) => Promise<void>,
  ) => Promise<unknown>;
};
const mockTabLocks: {
  locks: MockLockManager | undefined;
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
  TabLock: function TabLock(locks?: MockLockManager) {
    const lock = {
      locks,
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

type Guard = typeof import('../components/home/wallet/passkey-guard');
type Session = typeof import('../components/home/wallet/passkey-session');
type Lock = typeof import('../components/home/wallet/passkey-lock');
type OpenPasskey = import('../components/home/wallet/passkey-session').OpenPasskey;

// Every test starts with fresh module state: no hold, no claim, no installed guards.
function load(): { guard: Guard; session: Session; lock: Lock } {
  let loaded: { guard: Guard; session: Session; lock: Lock } | undefined;
  jest.isolateModules(() => {
    loaded = {
      guard: jest.requireActual<Guard>('../components/home/wallet/passkey-guard'),
      session: jest.requireActual<Session>('../components/home/wallet/passkey-session'),
      lock: jest.requireActual<Lock>('../components/home/wallet/passkey-lock'),
    };
  });
  return loaded as { guard: Guard; session: Session; lock: Lock };
}

function session(token = 'wallet-token'): OpenPasskey & { keys: { wipe: jest.Mock } } {
  return {
    token,
    credentialId: 'cred',
    bitcoinNetwork: 'regtest',
    keys: { wipe: jest.fn() } as unknown as NonNullable<OpenPasskey['keys']>,
  } as OpenPasskey & { keys: { wipe: jest.Mock } };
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
  });

  it('locks after 15 minutes without activity (decision E-07)', () => {
    const { guard } = load();
    expect(guard.WALLET_IDLE_MINUTES).toBe(15);
    expect(guard.WALLET_IDLE_MS).toBe(15 * 60 * 1000);
  });

  describe('lockWallet and the payment hold', () => {
    it('locks the open wallet with its reason, and does nothing without one', () => {
      const { guard, session: store, lock } = load();
      guard.lockWallet('idle');
      expect(lock.getWalletLockReason()).toBeUndefined();

      const open = session();
      store.setOpenPasskey(open);
      guard.lockWallet('signed-out');
      expect(open.keys.wipe).toHaveBeenCalledTimes(1);
      expect(store.getOpenPasskey()).toBeUndefined();
      expect(lock.getWalletLockReason()).toBe('signed-out');
    });

    it('waits for a running payment, also when the session object was patched meanwhile', () => {
      const { guard, session: store, lock } = load();
      const open = session();
      store.setOpenPasskey(open);
      const first = guard.holdWalletLock();
      const second = guard.holdWalletLock();
      guard.lockWallet('idle');
      expect(store.getOpenPasskey()).toBe(open);
      // The desk stores the discovered receive index on the same session (a new object, the same token).
      store.updateOpenPasskey(open, { receiveIndex: 3 });
      first();
      // Releasing twice counts once.
      first();
      expect(store.getOpenPasskey()).toMatchObject({ receiveIndex: 3 });
      second();
      expect(store.getOpenPasskey()).toBeUndefined();
      expect(lock.getWalletLockReason()).toBe('idle');
    });

    it('drops a waiting lock when another session is open by the end of the payment', () => {
      const { guard, session: store } = load();
      store.setOpenPasskey(session('first'));
      const release = guard.holdWalletLock();
      guard.lockWallet('other-tab');
      const next = session('second');
      store.setOpenPasskey(next);
      release();
      expect(store.getOpenPasskey()).toBe(next);
    });

    it('ends a hold without a waiting lock quietly', () => {
      const { guard, session: store } = load();
      const open = session();
      store.setOpenPasskey(open);
      guard.holdWalletLock()();
      expect(store.getOpenPasskey()).toBe(open);
    });

    it('applies a waiting lock after two minutes when the payment never ends', () => {
      jest.useFakeTimers();
      try {
        const { guard, session: store, lock } = load();
        const open = session();
        store.setOpenPasskey(open);
        const release = guard.holdWalletLock();
        guard.lockWallet('idle');
        guard.lockWallet('idle');
        jest.advanceTimersByTime(guard.MAX_LOCK_DELAY_MS - 1);
        expect(store.getOpenPasskey()).toBe(open);
        jest.advanceTimersByTime(1);
        expect(open.keys.wipe).toHaveBeenCalledTimes(1);
        expect(lock.getWalletLockReason()).toBe('idle');
        // The late end of the payment changes nothing any more.
        release();
        expect(open.keys.wipe).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('ending a wallet-api session', () => {
    it('signs the session out and ignores a failure', async () => {
      const { guard } = load();
      const open = session();
      guard.endWalletSession(open);
      expect(mockLogout).toHaveBeenCalledWith(open);
      mockLogout.mockRejectedValueOnce(new Error('offline'));
      guard.endWalletSession(open);
      await settle();
      expect(mockLogout).toHaveBeenCalledTimes(2);
    });
  });

  describe('one tab', () => {
    it('claims the wallet once and keeps the claim', async () => {
      const { guard } = load();
      expect(guard.holdsWalletTab()).toBe(false);
      await expect(guard.claimWalletTab()).resolves.toBe('acquired');
      expect(guard.holdsWalletTab()).toBe(true);
      await expect(guard.claimWalletTab()).resolves.toBe('acquired');
      expect(mockTabLocks).toHaveLength(1);
      expect(mockTabLocks[0].acquire).toHaveBeenCalledTimes(1);
    });

    it('reports another tab and asks again next time', async () => {
      const { guard } = load();
      mockAcquire = async () => 'busy';
      await expect(guard.claimWalletTab()).resolves.toBe('busy');
      mockAcquire = async () => 'acquired';
      await expect(guard.claimWalletTab()).resolves.toBe('acquired');
      expect(mockTabLocks[0].acquire).toHaveBeenCalledTimes(2);
    });

    it('shares one lock request between ceremonies and keeps the claim until the last one ends', async () => {
      const { guard } = load();
      let answer: (value: 'acquired' | 'busy') => void = () => undefined;
      mockAcquire = () => new Promise((resolve) => (answer = resolve));
      const first = guard.claimWalletTab();
      const second = guard.claimWalletTab();
      answer('acquired');
      await expect(Promise.all([first, second])).resolves.toEqual(['acquired', 'acquired']);
      expect(mockTabLocks[0].acquire).toHaveBeenCalledTimes(1);
      guard.releaseWalletTab();
      expect(mockTabLocks[0].release).not.toHaveBeenCalled();
      expect(guard.holdsWalletTab()).toBe(true);
      guard.releaseWalletTab();
      expect(mockTabLocks[0].release).toHaveBeenCalledTimes(1);
      expect(guard.holdsWalletTab()).toBe(false);
    });

    it('counts a claim that Use here made while the lock request said busy', async () => {
      const { guard } = load();
      let answer: (value: 'acquired' | 'busy') => void = () => undefined;
      mockAcquire = () => new Promise((resolve) => (answer = resolve));
      const pending = guard.claimWalletTab();
      guard.takeOverWalletTab();
      answer('busy');
      await expect(pending).resolves.toBe('acquired');
      expect(guard.holdsWalletTab()).toBe(true);
    });

    it('takes the wallet over with Use here', async () => {
      const { guard } = load();
      guard.takeOverWalletTab();
      expect(mockTabLocks[0].takeOver).toHaveBeenCalledTimes(1);
      await expect(guard.claimWalletTab()).resolves.toBe('acquired');
      expect(mockTabLocks[0].acquire).not.toHaveBeenCalled();
    });

    it('gives the claim back only when no wallet is open', async () => {
      const { guard, session: store } = load();
      guard.releaseWalletTab();
      await guard.claimWalletTab();
      store.setOpenPasskey(session());
      guard.releaseWalletTab();
      expect(mockTabLocks[0].release).not.toHaveBeenCalled();
      store.setOpenPasskey(undefined);
      guard.releaseWalletTab();
      guard.releaseWalletTab();
      expect(mockTabLocks[0].release).toHaveBeenCalledTimes(1);
    });

    it('locks when another tab takes the wallet over, and claims again afterwards', async () => {
      const { guard, session: store, lock } = load();
      await guard.claimWalletTab();
      const open = session();
      store.setOpenPasskey(open);
      mockTabLocks[0].lost.forEach((handler) => handler());
      expect(guard.holdsWalletTab()).toBe(false);
      expect(open.keys.wipe).toHaveBeenCalledTimes(1);
      expect(lock.getWalletLockReason()).toBe('other-tab');
      await guard.claimWalletTab();
      expect(mockTabLocks[0].acquire).toHaveBeenCalledTimes(2);
    });

    describe('the browser lock manager behind TabLock', () => {
      type Request = { name: string; options: { steal?: boolean }; grant: () => Promise<void> };
      let requests: Request[];

      // A fake navigator.locks: every request waits until the test grants it.
      function installLocks(): void {
        requests = [];
        Object.defineProperty(navigator, 'locks', {
          configurable: true,
          value: {
            request: (name: string, options: { steal?: boolean }, callback: (lock: unknown) => Promise<void>) =>
              new Promise<void>((resolve) => {
                requests.push({ name, options, grant: () => callback({ name }).then(resolve) });
              }),
          },
        });
      }

      afterEach(() => {
        delete (navigator as { locks?: unknown }).locks;
      });

      // What TabLock does with the manager: a callback that holds the lock until it is given back.
      function request(options: { steal?: boolean; ifAvailable?: boolean }): {
        held: jest.Mock;
        done: Promise<unknown>;
      } {
        const held = jest.fn(async () => undefined);
        const done = (mockTabLocks[0].locks as MockLockManager).request('dfx-wallet', options, held);
        return { held, done };
      }

      it('hands TabLock no manager when the browser has no Web Locks', async () => {
        const { guard } = load();
        await guard.claimWalletTab();
        expect(mockTabLocks[0].locks).toBeUndefined();
      });

      it('passes every request through to the browser', async () => {
        installLocks();
        const { guard } = load();
        await guard.claimWalletTab();
        const { held, done } = request({ ifAvailable: true });
        expect(requests).toEqual([expect.objectContaining({ name: 'dfx-wallet', options: { ifAvailable: true } })]);
        await requests[0].grant();
        await expect(done).resolves.toBeUndefined();
        expect(held).toHaveBeenCalledWith({ name: 'dfx-wallet' });
      });

      it('keeps a Use here lock that the browser grants while the claim runs', async () => {
        installLocks();
        const { guard } = load();
        guard.takeOverWalletTab();
        const { held } = request({ steal: true });
        await guard.claimWalletTab();
        await requests[0].grant();
        expect(held).toHaveBeenCalledTimes(1);
        guard.releaseWalletTab();
        expect(mockTabLocks[0].release).toHaveBeenCalledTimes(1);
      });

      // "Use here", then a ceremony that fails before the browser grants the lock: the late grant gives the lock
      // back, so the next claim of this tab is not answered busy by its own lock.
      it('gives back a Use here lock that the browser grants after the claim ended', async () => {
        installLocks();
        const { guard } = load();
        guard.takeOverWalletTab();
        const late = request({ steal: true });
        await guard.claimWalletTab();
        guard.releaseWalletTab();
        expect(mockTabLocks[0].release).toHaveBeenCalledTimes(1);
        await requests[0].grant();
        await expect(late.done).resolves.toBeUndefined();
        expect(late.held).not.toHaveBeenCalled();

        // The next Use here holds its lock again.
        guard.takeOverWalletTab();
        const next = request({ steal: true });
        await requests[1].grant();
        expect(next.held).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('installed guards', () => {
    it('runs the 15-minute idle lock while a session is open and locks when it fires', () => {
      const { guard, session: store, lock } = load();
      const uninstall = guard.installWalletGuards();
      expect(guard.installWalletGuards()).toBe(uninstall);
      expect(mockIdleLocks).toHaveLength(0);
      const open = session();
      store.setOpenPasskey(open);
      expect(mockIdleLocks).toHaveLength(1);
      expect(mockIdleLocks[0].options.delay).toBe(guard.WALLET_IDLE_MS);
      mockIdleLocks[0].options.onIdle();
      expect(open.keys.wipe).toHaveBeenCalledTimes(1);
      expect(lock.getWalletLockReason()).toBe('idle');
      expect(mockIdleLocks[0].stop).toHaveBeenCalledTimes(1);
      uninstall();
    });

    it('ends every closed session on wallet-api and keeps the idle lock across a patch of the same session', async () => {
      const { guard, session: store } = load();
      await guard.claimWalletTab();
      const first = session('first');
      store.setOpenPasskey(first);
      // The login ceremony ends; the open wallet keeps the claim.
      guard.releaseWalletTab();
      expect(mockTabLocks[0].release).not.toHaveBeenCalled();
      const uninstall = guard.installWalletGuards();
      expect(mockIdleLocks).toHaveLength(1);

      store.updateOpenPasskey(first, { receiveIndex: 2 });
      expect(mockIdleLocks).toHaveLength(1);
      expect(mockLogout).not.toHaveBeenCalled();

      // A newer login ("Use another passkey" and log in again) ends the first session.
      const second = session('second');
      store.setOpenPasskey(second);
      expect(mockLogout).toHaveBeenCalledWith(expect.objectContaining({ token: 'first', receiveIndex: 2 }));
      expect(mockIdleLocks[0].stop).toHaveBeenCalledTimes(1);
      expect(mockIdleLocks).toHaveLength(2);

      // Any end of the session (here a DFX logout) ends it on wallet-api and gives the tab back.
      mockLogout.mockRejectedValueOnce(new Error('offline'));
      store.setOpenPasskey(undefined);
      await settle();
      expect(mockLogout).toHaveBeenLastCalledWith(second);
      expect(mockIdleLocks[1].stop).toHaveBeenCalledTimes(1);
      expect(mockTabLocks[0].release).toHaveBeenCalledTimes(1);

      uninstall();
      store.setOpenPasskey(session('third'));
      expect(mockIdleLocks).toHaveLength(2);
      expect(guard.installWalletGuards()).not.toBe(uninstall);
    });

    it('stops the idle lock of an open session when uninstalled', () => {
      const { guard, session: store } = load();
      store.setOpenPasskey(session());
      guard.installWalletGuards()();
      expect(mockIdleLocks[0].stop).toHaveBeenCalledTimes(1);
    });
  });
});
