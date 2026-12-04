import { IdleLock, TabLock } from '@dfx.swiss/wallet';
import { lockOpenPasskey, type WalletLockReason } from './passkey-lock';
import { getOpenPasskey, sameSession, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';

// Product owner decision E-07 (2026-12-04): the wallet locks after 15 minutes without activity; then the
// passkey is needed again. E-08: no extra passkey per payment, the lock is the protection.
export const WALLET_IDLE_MINUTES = 15;
export const WALLET_IDLE_MS = WALLET_IDLE_MINUTES * 60_000;

// A payment that is being signed and submitted holds every lock off, so a payment never stops half way:
// a lock asked for meanwhile waits until the last hold ends, and then applies only if the same session is
// still open. Confirming the review starts the hold, the end of the payment ends it.
let holds = 0;
let deferred: { reason?: WalletLockReason; session: OpenPasskey } | undefined;

export function holdWalletLock(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    if (holds > 0 || !deferred) return;
    const { reason, session } = deferred;
    deferred = undefined;
    if (sameSession(getOpenPasskey(), session)) lockWallet(reason);
  };
}

// Locks the open wallet: wipes its key ring and closes the session; the guards below then end it on
// wallet-api. `reason` is the sentence of the login form (none for a lock the user did not cause).
export function lockWallet(reason?: WalletLockReason): void {
  const session = getOpenPasskey();
  if (!session) return;
  if (holds > 0) {
    deferred = { reason, session };
    return;
  }
  lockOpenPasskey(reason);
}

// One open wallet per browser (the package's TabLock). This tab claims the wallet before a login or a
// registration, so a second tab never derives the keys while another tab holds the wallet.
let tab: TabLock | undefined;
let claimed = false;

function walletTab(): TabLock {
  if (!tab) {
    tab = new TabLock();
    tab.onLost(() => {
      claimed = false;
      lockWallet('other-tab');
    });
  }
  return tab;
}

export async function claimWalletTab(): Promise<'acquired' | 'busy'> {
  if (claimed) return 'acquired';
  const result = await walletTab().acquire();
  claimed = result === 'acquired';
  return result;
}

// "Use here": takes the wallet from the other tab, which locks itself.
export function takeOverWalletTab(): void {
  claimed = true;
  walletTab().takeOver();
}

// Gives the claim back when no wallet is open in this tab (a login that failed or was cancelled, a lock).
export function releaseWalletTab(): void {
  if (getOpenPasskey() || !claimed) return;
  claimed = false;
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
    if (open) {
      createWalletClient()
        .logout(open)
        .catch(() => undefined);
    }
    idle?.stop();
    idle = undefined;
    open = next;
    if (next) idle = new IdleLock({ delay: WALLET_IDLE_MS, onIdle: () => lockWallet('idle') });
    else releaseWalletTab();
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
