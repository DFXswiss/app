import { IdleLock, TabLock } from '@dfx.swiss/wallet';
import { lockOpenPasskey, type WalletLockReason } from './passkey-lock';
import { getOpenPasskey, type OpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';

// Product owner decision E-07 (2026-12-04): the wallet locks after 15 minutes without activity; then the
// passkey is needed again. E-08: no extra passkey per payment, the lock is the protection.
export const WALLET_IDLE_MINUTES = 15;
export const WALLET_IDLE_MS = WALLET_IDLE_MINUTES * 60_000;

// Whether this tab holds the wallet (one open wallet per browser, the package's TabLock), or another tab does.
export type WalletTabState = 'held' | 'elsewhere';

export interface WalletGuards {
  // "Use here": takes the wallet from the other tab, which locks itself.
  takeOver(): void;
  stop(): void;
}

// A payment that is being signed and submitted holds every lock off, so a payment never stops half way:
// a lock asked for meanwhile waits until the last hold ends, and then applies only if the same session is
// still open. Confirming the review starts the hold, the end of the payment ends it.
let holds = 0;
let deferred: { reason: WalletLockReason; session: OpenPasskey } | undefined;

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
    if (getOpenPasskey() === session) lockWallet(reason);
  };
}

// Locks the open wallet and ends its wallet-api session. The lock happens at once, also without network;
// a sign-out that does not reach wallet-api leaves a session that ends with its 12-hour lifetime.
export function lockWallet(reason: WalletLockReason): void {
  const session = getOpenPasskey();
  if (!session) return;
  if (holds > 0) {
    deferred = { reason, session };
    return;
  }
  lockOpenPasskey(reason);
  createWalletClient()
    .logout(session)
    .catch(() => undefined);
}

// Starts the idle lock and the tab lock of an open wallet. `onTab` hears whether this tab holds the wallet.
export function startWalletGuards(onTab: (state: WalletTabState) => void): WalletGuards {
  let stopped = false;
  const idle = new IdleLock({ delay: WALLET_IDLE_MS, onIdle: () => lockWallet('idle') });
  const tab = new TabLock();
  tab.onLost(() => {
    if (!stopped) lockWallet('other-tab');
  });
  void tab.acquire().then((result) => {
    if (!stopped) onTab(result === 'acquired' ? 'held' : 'elsewhere');
  });
  return {
    takeOver: () => {
      tab.takeOver();
      onTab('held');
    },
    stop: () => {
      stopped = true;
      idle.stop();
      tab.release();
    },
  };
}
