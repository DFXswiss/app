import { IdleLock, TabLock, type LockManagerLike } from '@dfx.swiss/wallet';
import { lockOpenPasskey, type WalletLockReason } from './passkey-lock';
import { getOpenPasskey, sameSession, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';

// Product owner decision E-07 (2026-12-04): the wallet locks after 15 minutes without activity; then the
// passkey is needed again. E-08: no extra passkey per payment, the lock is the protection.
export const WALLET_IDLE_MINUTES = 15;
export const WALLET_IDLE_MS = WALLET_IDLE_MINUTES * 60_000;

// A payment that is being signed and submitted holds every lock off, so a payment never stops half way:
// a lock asked for meanwhile waits until the last hold ends, and then applies only if the same session is
// still open. Confirming the review starts the hold, the end of the payment ends it. A payment that never
// ends (a request that hangs) holds the lock off for MAX_LOCK_DELAY_MS at most.
export const MAX_LOCK_DELAY_MS = 2 * 60_000;

let holds = 0;
let deferred: { reason?: WalletLockReason; session: OpenPasskey } | undefined;
let deferredTimer: ReturnType<typeof setTimeout> | undefined;

function applyDeferredLock(): void {
  clearTimeout(deferredTimer);
  deferredTimer = undefined;
  const waiting = deferred;
  deferred = undefined;
  if (waiting && sameSession(getOpenPasskey(), waiting.session)) lockOpenPasskey(waiting.reason);
}

export function holdWalletLock(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    if (holds === 0) applyDeferredLock();
  };
}

// Locks the open wallet: wipes its key ring and closes the session; the guards below then end it on
// wallet-api. `reason` is the sentence of the login form (none for a lock the user did not cause).
export function lockWallet(reason?: WalletLockReason): void {
  const session = getOpenPasskey();
  if (!session) return;
  if (holds > 0) {
    deferred = { reason, session };
    deferredTimer ??= setTimeout(applyDeferredLock, MAX_LOCK_DELAY_MS);
    return;
  }
  lockOpenPasskey(reason);
}

// Ends a wallet-api session that will not be used (any more); a failure leaves a session that ends with its
// 12-hour lifetime.
export function endWalletSession(session: OpenPasskey): void {
  createWalletClient()
    .logout(session)
    .catch(() => undefined);
}

// One open wallet per browser (the package's TabLock). This tab claims the wallet before a login or a
// registration, so a second tab never derives the keys while another tab holds the wallet. Each ceremony
// counts its claim; the lock goes back only when no ceremony runs and no wallet is open in this tab.
let tab: TabLock | undefined;
let claimed = false;
let ceremonies = 0;
let pendingAcquire: Promise<'acquired' | 'busy'> | undefined;

// "Use here" starts its ceremony at once (the passkey prompt needs the click), before the browser grants the
// taken-over lock. TabLock's release() before that grant does nothing, so the grant would keep the lock in this
// tab for good and every later claim would answer busy. The browser's lock manager is handed to TabLock through
// this wrapper: a grant of "Use here" that arrives after this tab gave the wallet back ends at once.
let takeOverPending = false;
let releasedBeforeGrant = false;

function walletLocks(): LockManagerLike | undefined {
  // Browsers without Web Locks (and jsdom) have none; TabLock then treats every claim as granted.
  const locks = navigator.locks as LockManager | undefined;
  if (!locks) return undefined;
  return {
    request: async (name, options, callback) => {
      await locks.request(name, options as LockOptions, async (lock) => {
        if (options.steal) {
          takeOverPending = false;
          if (releasedBeforeGrant) {
            releasedBeforeGrant = false;
            return;
          }
        }
        await callback(lock);
      });
      return undefined;
    },
  };
}

function walletTab(): TabLock {
  if (!tab) {
    tab = new TabLock(walletLocks());
    tab.onLost(() => {
      claimed = false;
      lockWallet('other-tab');
    });
  }
  return tab;
}

// Claims the wallet for one ceremony; every 'acquired' is given back with releaseWalletTab when the ceremony
// ends. Ceremonies that start at the same time share one request for the lock.
export async function claimWalletTab(): Promise<'acquired' | 'busy'> {
  if (!claimed) {
    pendingAcquire ??= walletTab()
      .acquire()
      .finally(() => {
        pendingAcquire = undefined;
      });
    const result = await pendingAcquire;
    // "Use here" may have claimed the wallet while the request ran.
    if (result === 'busy' && !claimed) return 'busy';
    claimed = true;
  }
  ceremonies += 1;
  return 'acquired';
}

// Whether this tab still holds the wallet; another tab's "Use here" can take it during a running ceremony.
export function holdsWalletTab(): boolean {
  return claimed;
}

// "Use here": takes the wallet from the other tab, which locks itself.
export function takeOverWalletTab(): void {
  claimed = true;
  takeOverPending = true;
  releasedBeforeGrant = false;
  walletTab().takeOver();
}

// Ends the claim of one ceremony. The lock goes back when no other ceremony runs and no wallet is open here.
export function releaseWalletTab(): void {
  if (ceremonies > 0) ceremonies -= 1;
  releaseUnusedWalletTab();
}

function releaseUnusedWalletTab(): void {
  if (ceremonies > 0 || getOpenPasskey() || !claimed) return;
  claimed = false;
  if (takeOverPending) releasedBeforeGrant = true;
  walletTab().release();
}

// The guards of the open wallet, for every page of this tab: the idle lock runs while a session is open,
// and a session that ends (lock, Sign out, "Use another passkey", DFX logout, a newer login) is ended on
// wallet-api as well. A sign-out that does not reach wallet-api leaves a session that ends with its 12-hour
// lifetime. Installed once, when the wallet entry loads; a session can only open through it.
let installed: (() => void) | undefined;

export function installWalletGuards(): () => void {
  if (installed) return installed;
  let open: OpenPasskey | undefined;
  let idle: IdleLock | undefined;
  const sync = (): void => {
    const next = getOpenPasskey();
    if (next?.token === open?.token) {
      open = next;
      return;
    }
    if (open) endWalletSession(open);
    idle?.stop();
    idle = undefined;
    open = next;
    if (next) idle = new IdleLock({ delay: WALLET_IDLE_MS, onIdle: () => lockWallet('idle') });
    else releaseUnusedWalletTab();
  };
  sync();
  const unsubscribe = subscribeOpenPasskey(sync);
  installed = () => {
    unsubscribe();
    idle?.stop();
    installed = undefined;
  };
  return installed;
}
