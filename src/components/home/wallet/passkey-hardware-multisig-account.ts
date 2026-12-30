import type { WalletUltraAccount } from '@dfx.swiss/core';
import { useEffect, useRef, useState } from 'react';
import { useLiveVersion } from './passkey-live';
import { getOpenPasskey, sameSession, type OpenPasskey } from './passkey-session';
import { useWalletFeature } from './passkey-wallet-features';
import { createWalletClient } from './wallet-client';
import type { KeySet } from './passkey-hardware-multisig-api';

/** The own-key wallets of the open session, as wallet-api's Ultra account view answers them. */
export interface OwnKeys {
  /**
   * wallet-api knows key sets of the user's own keys: its config reports `ultra` and the answer carries `ownKeys`. Without
   * it the page is the one before these wallets, without an error and without a request to a route of a key set.
   */
  offered: boolean;
  wallets: KeySet[];
  unresolved: WalletUltraAccount['unresolvedPayment'];
  /** The last load failed; what is shown is from the one before. */
  failed: boolean;
  /** Reads the account view now. */
  load(): Promise<WalletUltraAccount>;
}

/**
 * Loads the account view on opening the page, on every change wallet-api reports (passkey-live.ts) and on `load`. The desk
 * runs the live updates of the session itself.
 */
export function useOwnKeys(session: OpenPasskey, online: boolean): OwnKeys {
  const ultra = useWalletFeature('ultra');
  const live = useLiveVersion();
  // Answers that overtake each other: one counts unless an answer that was asked for later is shown already.
  const order = useRef({ asked: 0, shown: 0 });
  const [view, setView] = useState<{ token: string; account?: WalletUltraAccount; failed: boolean }>();
  const { token } = session;

  async function load(): Promise<WalletUltraAccount> {
    const own = ++order.current.asked;
    const show = (next: { account?: WalletUltraAccount; failed: boolean }) => {
      if (!sameSession(getOpenPasskey(), session) || own < order.current.shown) return;
      order.current.shown = own;
      setView((before) => ({ token, account: before?.token === token ? before.account : undefined, ...next }));
    };
    try {
      const account = await createWalletClient().ultraAccount(session);
      show({ account, failed: false });
      return account;
    } catch (error) {
      show({ failed: true });
      throw error;
    }
  }

  useEffect(() => {
    if (ultra && online) load().catch(() => undefined);
  }, [token, ultra, online, live]);

  // The answer of another session is never shown in this one.
  const account = view?.token === token ? view.account : undefined;
  return {
    offered: ultra && account?.ownKeys === true,
    wallets: account?.wallets ?? [],
    unresolved: account?.unresolvedPayment,
    failed: view?.token === token && view.failed,
    load,
  };
}
