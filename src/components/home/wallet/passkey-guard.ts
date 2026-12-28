import { IdleLock, TabLock } from '@dfx.swiss/wallet';
import { lockOfflineView, lockOpenPasskey, setWalletLockReason, type WalletLockReason } from './passkey-lock';
import { dropWalletDisplay, getWalletDisplay, subscribeWalletDisplay } from './passkey-offline';
import { passkeyOnOpen } from './passkey-opening';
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

// TabLock uses the browser's Web Locks (none in browsers without them, where every claim counts as granted). "Use
// here" starts its ceremony at once (the passkey prompt needs the click), before the browser grants the taken-over
// lock; when that ceremony ends first, TabLock gives the late grant back itself (DFXswiss/packages#309).
function walletTab(): TabLock {
  if (!tab) {
    tab = new TabLock();
    tab.onLost(() => {
      claimed = false;
      // The offline view of a kept wallet ends without touching its entry: the other tab uses that entry now.
      if (restoredView()) {
        dropWalletDisplay();
        setWalletLockReason('other-tab');
      }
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
  void walletTab().takeOver();
}

// Ends the claim of one ceremony. The lock goes back when no other ceremony runs and no wallet is open here.
export function releaseWalletTab(): void {
  if (ceremonies > 0) ceremonies -= 1;
  releaseUnusedWalletTab();
}

// The offline view of a kept wallet shows (switch walletOfflineView): a restore found wallet-api unreachable and shows
// the display copy of the kept entry without an open session.
function restoredView(): boolean {
  return getOpenPasskey() === undefined && getWalletDisplay()?.entry !== undefined;
}

// The offline view of a kept wallet holds the tab like an open wallet: another tab's restore of the same entry shows
// "Your wallet is open in another tab." instead of opening it beside the view, and its "Use here" ends the view here.
function releaseUnusedWalletTab(): void {
  if (ceremonies > 0 || getOpenPasskey() || restoredView() || !claimed) return;
  claimed = false;
  walletTab().release();
}

// The guards of the open wallet, for every page of this tab: the idle lock runs while a session is open,
// and a session that ends (lock, Sign out, "Use another passkey", DFX logout, a newer login) is ended on
// wallet-api as well. A sign-out that does not reach wallet-api leaves a session that ends with its 12-hour
// lifetime. Installed once, when the wallet entry loads; a session can only open through it.
// The offline view of a kept wallet (switch walletOfflineView: a restore found wallet-api unreachable and shows the
// display copy without an open session) has the same idle lock: after WALLET_IDLE_MS without activity it locks with
// the reason `idle`, which removes the reload entry the copy was read from and the copy (lockOfflineView), so the data
// do not stay visible.
let installed: (() => void) | undefined;

// Switch walletPasskeyOnOpen (owner order of 2026-12-15): a return through the back/forward cache is an opening and asks
// for the passkey. A page that goes into that cache therefore locks the open wallet (without a sentence, and without
// waiting for a payment: the page is frozen) and the offline view of a kept wallet before the browser keeps it;
// passkey-reload.ts removes the entry and ends its session, and connect-passkey.tsx leaves its password step. Listened
// to only while the switch is on when the guards are installed, as passkey-reload.ts does: with it off nothing of this
// runs.
function lockForBackForwardCache(event: PageTransitionEvent): void {
  if (!event.persisted) return;
  if (getOpenPasskey()) lockOpenPasskey();
  else if (restoredView()) lockOfflineView();
}

export function installWalletGuards(): () => void {
  if (installed) return installed;
  if (passkeyOnOpen()) window.addEventListener('pagehide', lockForBackForwardCache);
  let open: OpenPasskey | undefined;
  let idle: IdleLock | undefined;
  let offlineIdle: IdleLock | undefined;
  const syncOffline = (): void => {
    const restored = restoredView();
    if (restored && !offlineIdle) {
      offlineIdle = new IdleLock({ delay: WALLET_IDLE_MS, onIdle: () => lockOfflineView('idle') });
    } else if (!restored && offlineIdle) {
      offlineIdle.stop();
      offlineIdle = undefined;
      // The view ended: its claim of the tab goes back unless a ceremony or an open wallet holds it.
      releaseUnusedWalletTab();
    }
  };
  const sync = (): void => {
    syncOffline();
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
  const unsubscribeDisplay = subscribeWalletDisplay(syncOffline);
  installed = () => {
    window.removeEventListener('pagehide', lockForBackForwardCache);
    unsubscribe();
    unsubscribeDisplay();
    idle?.stop();
    offlineIdle?.stop();
    offlineIdle = undefined;
    installed = undefined;
  };
  return installed;
}
