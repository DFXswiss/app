import { clearChartCache } from './passkey-chart';
import { getOpenPasskey, setOpenPasskey } from './passkey-session';

// Why the wallet of this tab was locked last, for the sentence on the login form: after the idle time
// (WALLET_IDLE_MINUTES), because another tab took the wallet over, or because the user signed out. A lock
// without a reason (a DFX logout, "Use another passkey") shows none. The next login clears it.
export type WalletLockReason = 'idle' | 'other-tab' | 'signed-out';

let lockReason: WalletLockReason | undefined;
const reasonListeners = new Set<() => void>();

export function getWalletLockReason(): WalletLockReason | undefined {
  return lockReason;
}

export function setWalletLockReason(next: WalletLockReason | undefined): void {
  if (lockReason === next) return;
  lockReason = next;
  reasonListeners.forEach((listener) => listener());
}

export function subscribeWalletLockReason(listener: () => void): () => void {
  reasonListeners.add(listener);
  return () => {
    reasonListeners.delete(listener);
  };
}

// Locks the passkey wallet of this tab: wipes its key ring, drops the data key of a password wallet, and drops the
// session and the cached chart, the way "Use another passkey" does. A DFX logout calls it (WalletContextProvider),
// so Back after a logout cannot show an unlocked desk or sign a payment without the passkey. `reason` is shown on
// the login form. A lock without an open wallet (the DFX logout that follows Sign out) keeps the sentence of the
// lock before it.
export function lockOpenPasskey(reason?: WalletLockReason): void {
  const open = getOpenPasskey();
  open?.keys?.wipe();
  open?.password?.lock();
  clearChartCache();
  setOpenPasskey(undefined);
  if (open) setWalletLockReason(reason);
}
