import { jwtDecode } from 'jwt-decode';
import { useEffect } from 'react';
import { FeatureFlags } from '../../config/feature-flags';
import { storageGet } from '../../util/safe-storage';
import { discoverInjectedWallets, InjectedWallet } from '../../util/wallet-login/injected-wallets';
import { getAccounts } from './injected-rpc';
import { beginInjectedWalletRestore, pinnedInjectedWallet, RestoreResult } from './injected-provider';

// How long a wallet may take to name the accounts it already shares with this page (no window opens for that).
export const RESTORE_READ_MS = 10_000;
const DISCOVERY_MS = 5_000;
const SESSION_KEY = 'dfx.authenticationToken';

function sharedAccounts(wallet: InjectedWallet): Promise<string[]> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), RESTORE_READ_MS);
    getAccounts(wallet.provider).then(
      (accounts) => {
        clearTimeout(timer);
        resolve(Array.isArray(accounts) ? accounts : []);
      },
      () => {
        clearTimeout(timer);
        resolve([]);
      },
    );
  });
}

/**
 * The wallet of a session that outlived a reload. Exactly one browser wallet that already shares the session's address
 * with this page is that wallet. With no browser wallet or only one installed nothing is ambiguous, and the requests go
 * to `window.ethereum` as before (`undefined`). Every other case - several wallets share the address (one seed in two
 * extensions), or several are installed and none shares it - is `ambiguous`: the order in which the wallets announced
 * themselves, or which of them holds `window.ethereum`, never decides. Nothing is stored on the device for this.
 */
export async function restoreInjectedWallet(address: string, signal: AbortSignal): Promise<RestoreResult> {
  const wallets = await discoverInjectedWallets({ waitMs: DISCOVERY_MS, signal });
  const accounts = await Promise.all(wallets.map(sharedAccounts));
  if (signal.aborted) return undefined;

  const matches = wallets.filter((_, i) => accounts[i].some((a) => a.toLowerCase() === address.toLowerCase()));
  if (matches.length === 1) return matches[0];
  return wallets.length > 1 ? 'ambiguous' : undefined;
}

// The address of the stored DFX session: the `address` claim of the access token the SDK keeps (dfx.authenticationToken).
export function sessionAddress(): string | undefined {
  const token = storageGet('localStorage', SESSION_KEY);
  if (!token) return undefined;
  try {
    const address = jwtDecode<{ address?: unknown }>(token).address;
    return typeof address === 'string' && address ? address : undefined;
  } catch {
    return undefined;
  }
}

export function useInjectedWalletRestore(isActive: boolean): void {
  useEffect(() => {
    const address = sessionAddress();
    if (!FeatureFlags.walletLoginResilience || !isActive || !address || pinnedInjectedWallet()) return;

    const controller = new AbortController();
    beginInjectedWalletRestore(restoreInjectedWallet(address, controller.signal));
    return () => controller.abort();
  }, [isActive]);
}
