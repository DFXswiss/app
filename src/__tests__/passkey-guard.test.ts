const mockClearChartCache = jest.fn();
const mockLogout = jest.fn();
const mockIdleLocks: { options: { delay: number; onIdle: () => void }; stop: jest.Mock }[] = [];
const mockTabLocks: {
  args: unknown[];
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
  TabLock: function TabLock(...args: unknown[]) {
    const lock = {
      args,
      lost: [] as (() => void)[],
      acquire: jest.fn(() => mockAcquire()),
      takeOver: jest.fn(async () => undefined),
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

type Offline = typeof import('../components/home/wallet/passkey-offline');
type FeatureFlagsModule = typeof import('../config/feature-flags');

// As load(), with the display copy of the offline view of the same module state and the switch walletOfflineView on
// in that state, whatever src/config/features/ holds.
function loadWithOffline(): { guard: Guard; session: Session; lock: Lock; offline: Offline } {
  let loaded: { guard: Guard; session: Session; lock: Lock; offline: Offline } | undefined;
  jest.isolateModules(() => {
    jest.requireActual<FeatureFlagsModule>('../config/feature-flags').FeatureFlags.walletOfflineView = true;
    loaded = {
      guard: jest.requireActual<Guard>('../components/home/wallet/passkey-guard'),
      session: jest.requireActual<Session>('../components/home/wallet/passkey-session'),
      lock: jest.requireActual<Lock>('../components/home/wallet/passkey-lock'),
      offline: jest.requireActual<Offline>('../components/home/wallet/passkey-offline'),
    };
  });
  return loaded as { guard: Guard; session: Session; lock: Lock; offline: Offline };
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

    // TabLock takes the browser's Web Locks itself and gives back a Use here grant that arrives after the claim
    // ended (DFXswiss/packages#309), so the guard hands it no lock manager of its own.
    it("leaves TabLock on the browser's own Web Locks", async () => {
      const { guard } = load();
      await guard.claimWalletTab();
      expect(mockTabLocks[0].args).toEqual([]);
    });

    it('gives the claim back right after a Use here whose ceremony ended at once', async () => {
      const { guard } = load();
      guard.takeOverWalletTab();
      await guard.claimWalletTab();
      guard.releaseWalletTab();
      expect(mockTabLocks[0].takeOver).toHaveBeenCalledTimes(1);
      expect(mockTabLocks[0].release).toHaveBeenCalledTimes(1);
      expect(guard.holdsWalletTab()).toBe(false);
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

    // Switch walletOfflineView: the offline view of a kept wallet (a restore that could not reach wallet-api shows the
    // display copy without a session) locks after the same idle time; the lock removes the entry and the copy.
    describe('the offline view of a kept wallet', () => {
      const display = {
        v: 3 as const,
        accountId: 'account-1',
        syncedAt: 1,
        currency: 'CHF' as const,
        network: 'regtest' as const,
      };

      it('runs the idle lock while the copy shows and locks with the reason idle when it fires', () => {
        const { guard, offline, lock } = loadWithOffline();
        const uninstall = guard.installWalletGuards();
        offline.showWalletDisplay({ entry: 'entry-token', end: 1, display });
        expect(mockIdleLocks).toHaveLength(1);
        expect(mockIdleLocks[0].options.delay).toBe(guard.WALLET_IDLE_MS);
        // Another copy of the same kind starts no second lock.
        offline.showWalletDisplay({ entry: 'entry-token', end: 1, display: { ...display, syncedAt: 2 } });
        expect(mockIdleLocks).toHaveLength(1);

        mockIdleLocks[0].options.onIdle();
        expect(offline.getWalletDisplay()).toBeUndefined();
        expect(lock.getWalletLockReason()).toBe('idle');
        expect(mockIdleLocks[0].stop).toHaveBeenCalledTimes(1);
        uninstall();
      });

      it('stops it when a session opens, and runs none for the copy of an open session', () => {
        const { guard, offline, session: store } = loadWithOffline();
        const uninstall = guard.installWalletGuards();
        offline.showWalletDisplay({ entry: 'entry-token', end: 1, display });
        store.setOpenPasskey(session());
        expect(mockIdleLocks[0].stop).toHaveBeenCalledTimes(1);
        // The session's own idle lock runs; its copy (with its token) starts no second one.
        expect(mockIdleLocks).toHaveLength(2);
        offline.showWalletDisplay({ token: 'wallet-token', display });
        expect(mockIdleLocks).toHaveLength(2);
        uninstall();
      });

      // Another tab's restore of the same entry would open the wallet beside this view, and this view's idle lock would
      // then remove the entry that tab uses: the view holds the tab like an open wallet.
      it('keeps the claim of the tab while the view shows, and gives it back when the view ends', async () => {
        const { guard, offline } = loadWithOffline();
        const uninstall = guard.installWalletGuards();
        // The restore that found wallet-api unreachable claimed the tab, showed the view and ended.
        await guard.claimWalletTab();
        offline.showWalletDisplay({ entry: 'entry-token', end: 1, display });
        guard.releaseWalletTab();
        expect(guard.holdsWalletTab()).toBe(true);
        expect(mockTabLocks[0].release).not.toHaveBeenCalled();
        // Sign out or the idle lock end the view: the tab goes back.
        offline.dropWalletDisplay();
        expect(guard.holdsWalletTab()).toBe(false);
        expect(mockTabLocks[0].release).toHaveBeenCalledTimes(1);
        uninstall();
      });

      it('ends the view when another tab takes the wallet over, without touching the entry that tab uses', async () => {
        const { guard, offline, lock, session: store } = loadWithOffline();
        const uninstall = guard.installWalletGuards();
        await guard.claimWalletTab();
        offline.showWalletDisplay({ entry: 'entry-token', end: 1, display });
        guard.releaseWalletTab();
        const forget = jest.spyOn(lock, 'lockOfflineView');
        mockTabLocks[0].lost.forEach((lost) => lost());
        expect(offline.getWalletDisplay()).toBeUndefined();
        expect(lock.getWalletLockReason()).toBe('other-tab');
        expect(guard.holdsWalletTab()).toBe(false);
        // Its idle lock stops: it can no longer remove the entry the other tab opened.
        expect(mockIdleLocks[0].stop).toHaveBeenCalledTimes(1);
        expect(forget).not.toHaveBeenCalled();
        expect(store.getOpenPasskey()).toBeUndefined();
        // No release: the other tab holds the lock now.
        expect(mockTabLocks[0].release).not.toHaveBeenCalled();
        uninstall();
      });

      it('stops it when the copy is dropped or the guards are uninstalled', () => {
        const { guard, offline } = loadWithOffline();
        const uninstall = guard.installWalletGuards();
        offline.showWalletDisplay({ entry: 'entry-token', end: 1, display });
        offline.dropWalletDisplay();
        expect(mockIdleLocks[0].stop).toHaveBeenCalledTimes(1);
        offline.showWalletDisplay({ entry: 'entry-token', end: 1, display });
        uninstall();
        expect(mockIdleLocks[1].stop).toHaveBeenCalledTimes(1);
      });
    });
  });

  // Switch walletPasskeyOnOpen: a return through the back/forward cache is an opening, so a page that goes into that
  // cache locks the open wallet and the offline view first (pagehide with `persisted`).
  describe('the back/forward cache', () => {
    const display = {
      v: 3 as const,
      accountId: 'account-1',
      syncedAt: 1,
      currency: 'CHF' as const,
      network: 'regtest' as const,
    };
    const hide = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));

    // As loadWithOffline(), with the switch walletPasskeyOnOpen as `on` (and walletReload as `reload`) in that module
    // state.
    function loadWith(on: boolean, reload = true): ReturnType<typeof loadWithOffline> {
      let loaded: ReturnType<typeof loadWithOffline> | undefined;
      jest.isolateModules(() => {
        const flags = jest.requireActual<FeatureFlagsModule>('../config/feature-flags').FeatureFlags;
        flags.walletOfflineView = true;
        flags.walletPasskeyOnOpen = on;
        flags.walletReload = reload;
        loaded = {
          guard: jest.requireActual<Guard>('../components/home/wallet/passkey-guard'),
          session: jest.requireActual<Session>('../components/home/wallet/passkey-session'),
          lock: jest.requireActual<Lock>('../components/home/wallet/passkey-lock'),
          offline: jest.requireActual<Offline>('../components/home/wallet/passkey-offline'),
        };
      });
      return loaded as ReturnType<typeof loadWithOffline>;
    }

    it('locks the open wallet without a sentence when the page goes into the cache, not when it is unloaded', () => {
      const { guard, session: store, lock } = loadWith(true);
      const uninstall = guard.installWalletGuards();
      const open = session();
      store.setOpenPasskey(open);
      hide(false);
      expect(store.getOpenPasskey()).toBe(open);

      // Even while a payment holds every other lock: the page is frozen, nothing of it runs on.
      guard.holdWalletLock();
      hide(true);
      expect(open.keys.wipe).toHaveBeenCalledTimes(1);
      expect(store.getOpenPasskey()).toBeUndefined();
      expect(lock.getWalletLockReason()).toBeUndefined();
      uninstall();
    });

    it('locks the offline view of a kept wallet, without a sentence', () => {
      const { guard, offline, lock } = loadWith(true);
      const uninstall = guard.installWalletGuards();
      offline.showWalletDisplay({ entry: 'entry-token', end: 1, display });
      hide(true);
      expect(offline.getWalletDisplay()).toBeUndefined();
      expect(lock.getWalletLockReason()).toBeUndefined();
      uninstall();
    });

    // walletReload off keeps nothing, but the lock at the back/forward cache depends only on walletPasskeyOnOpen.
    it('locks the open wallet also while the switch walletReload is off', () => {
      const { guard, session: store } = loadWith(true, false);
      const uninstall = guard.installWalletGuards();
      const open = session();
      store.setOpenPasskey(open);
      hide(true);
      expect(open.keys.wipe).toHaveBeenCalledTimes(1);
      expect(store.getOpenPasskey()).toBeUndefined();
      uninstall();
    });

    it('does nothing without an open wallet or view', () => {
      const { guard, offline, session: store } = loadWith(true);
      const uninstall = guard.installWalletGuards();
      hide(true);
      expect(store.getOpenPasskey()).toBeUndefined();
      expect(offline.getWalletDisplay()).toBeUndefined();
      uninstall();
    });

    it('keeps the wallet open while the switch is off, and after the guards were removed', () => {
      const off = loadWith(false);
      const uninstallOff = off.guard.installWalletGuards();
      const open = session();
      off.session.setOpenPasskey(open);
      hide(true);
      expect(off.session.getOpenPasskey()).toBe(open);
      uninstallOff();

      const on = loadWith(true);
      on.guard.installWalletGuards()();
      const kept = session('kept-token');
      on.session.setOpenPasskey(kept);
      hide(true);
      expect(on.session.getOpenPasskey()).toBe(kept);
    });

    it('listens to pagehide only while the switch is on, so with it off nothing of this runs', () => {
      const added = jest.spyOn(window, 'addEventListener');
      const removed = jest.spyOn(window, 'removeEventListener');
      // The guards' own listener; passkey-reload.ts, which the module state loads as well, has one of its own.
      const pagehide = (spy: jest.SpyInstance) =>
        spy.mock.calls.filter(
          ([type, listener]) =>
            type === 'pagehide' && (listener as { name?: string }).name === 'lockForBackForwardCache',
        );
      try {
        const off = loadWith(false);
        off.guard.installWalletGuards()();
        expect(pagehide(added)).toHaveLength(0);

        const on = loadWith(true);
        const uninstall = on.guard.installWalletGuards();
        expect(pagehide(added)).toHaveLength(1);
        uninstall();
        expect(pagehide(removed).map(([, listener]) => listener)).toContain(pagehide(added)[0][1]);
      } finally {
        added.mockRestore();
        removed.mockRestore();
      }
    });
  });

  // A sign-in that replaces another session's entry ends that session only once the longest payment hold is over
  // (passkey-reload.ts, switch walletPasskeyOnOpen): the two delays stay equal.
  it('waits as long before ending a replaced session as a payment may hold the lock off', () => {
    const reload = jest.requireActual<typeof import('../components/home/wallet/passkey-reload')>(
      '../components/home/wallet/passkey-reload',
    );
    expect(reload.REPLACED_SESSION_DELAY_MS).toBe(load().guard.MAX_LOCK_DELAY_MS);
  });
});
