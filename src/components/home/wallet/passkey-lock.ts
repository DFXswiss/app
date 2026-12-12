import { clearChartCache } from './passkey-chart';
import { resetUnshownErrorCode } from './passkey-error-text';
import { clearPortfolioCache } from './passkey-portfolio';
import { forgetOpenPasskey } from './passkey-reload';
import { getOpenPasskey, setOpenPasskey, wipeImports } from './passkey-session';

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
// session, the cached chart and portfolio and the code of the last error that showed the general sentence, the way
// "Use another passkey" does. A DFX logout calls it (WalletContextProvider), so Back after a logout cannot show an
// unlocked desk or sign a payment without the passkey, and the next wallet's diagnostic does not carry this wallet's
// error code. It also removes what this browser kept for a reload (passkey-reload.ts) and ends that session on
// wallet-api, also when this page never opened the wallet: the next load asks for the passkey again. `reason` is
// shown on the login form. A lock without an open wallet (the DFX logout that follows Sign out) keeps the sentence of
// the lock before it.
export function lockOpenPasskey(reason?: WalletLockReason): void {
  const open = getOpenPasskey();
  open?.keys?.wipe();
  open?.wallets?.wipe();
  open?.password?.lock();
  // Opened imported seeds and the passkey's slot key go too (M-03 part B).
  wipeImports(open?.imports);
  clearChartCache();
  clearPortfolioCache();
  resetUnshownErrorCode();
  setOpenPasskey(undefined);
  if (open) setWalletLockReason(reason);
  // After a take-over by another tab, that tab may keep its own new session for a reload by now: only the entry of
  // this tab's session goes.
  void forgetOpenPasskey(reason === 'other-tab' ? open?.token : undefined);
}
