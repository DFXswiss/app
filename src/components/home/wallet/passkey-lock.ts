import { clearChartCache } from './passkey-chart';
import { resetUnshownErrorCode } from './passkey-error-text';
import { dropWalletDisplay, getWalletDisplay } from './passkey-offline';
import { clearPortfolioCache } from './passkey-portfolio';
import { forgetOpenPasskey, forgetRestoredEntry } from './passkey-reload';
import { getOpenPasskey, setOpenPasskey, wipeImports } from './passkey-session';

// Why the wallet of this tab was locked last, for the sentence on the login form: after the idle time
// (WALLET_IDLE_MINUTES), because another tab took the wallet over, or because the user signed out. A lock
// without a reason (a DFX logout, "Use another passkey") shows none. The next login clears it.
export type WalletLockReason = 'idle' | 'other-tab' | 'signed-out';

let lockReason: WalletLockReason | undefined;
// How the payment ended that a lock stopped between its confirmation and its last signature (/wallet/ultra): its page is
// gone with the session, so the login form says it beside the reason of the lock.
let endedPayment: string | undefined;
// The wallet of this tab was closed since its last login, with or without a reason.
let walletClosed = false;
const reasonListeners = new Set<() => void>();

export function getWalletLockReason(): WalletLockReason | undefined {
  return lockReason;
}

// Whether the wallet of this tab was locked or signed out since its last login, also by a lock without a reason: the
// next opening of /wallet then opens no passkey prompt by itself (loginStart of connect-passkey.tsx).
export function walletClosedInTab(): boolean {
  return walletClosed;
}

// The wallet closed without lockOpenPasskey ("Use another passkey", a blocked passkey).
export function markWalletClosed(): void {
  walletClosed = true;
}

export function getEndedPayment(): string | undefined {
  return endedPayment;
}

/** `sentence` is a text of the catalog; undefined when the next payment starts. A login forgets it as well. */
export function setEndedPayment(sentence: string | undefined): void {
  if (endedPayment === sentence) return;
  endedPayment = sentence;
  reasonListeners.forEach((listener) => listener());
}

export function setWalletLockReason(next: WalletLockReason | undefined): void {
  walletClosed = next !== undefined;
  setEndedPayment(undefined);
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
  if (open) {
    setWalletLockReason(reason);
    markWalletClosed();
  }
  // After a take-over by another tab, that tab may keep its own new session for a reload by now: only the entry of
  // this tab's session goes.
  void forgetOpenPasskey(reason === 'other-tab' ? open?.token : undefined);
}

// Locks the offline view of a kept wallet (switch walletOfflineView: a restore that could not reach wallet-api shows
// the display copy without an open session): the copy goes from memory, the login form shows `reason`, the reload
// marker of that entry goes at once, and only the reload entry the copy was read from is removed with its copy and its
// session ended, so an entry (and a marker) another tab kept meanwhile stays. Without such a view it does nothing. A lock
// without a reason (a page that goes into the back/forward cache) shows no sentence.
export function lockOfflineView(reason?: WalletLockReason): void {
  const shown = getWalletDisplay();
  if (shown?.entry === undefined) return;
  dropWalletDisplay();
  setWalletLockReason(reason);
  void forgetRestoredEntry(shown.entry, shown.end);
}
