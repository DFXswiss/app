import type { WalletUltraAccount } from '@dfx.swiss/core';
import { useEffect, useRef, useState } from 'react';
import { useLiveVersion } from './passkey-live';
import { getOpenPasskey, sameSession, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';
import { useWalletFeature } from './passkey-wallet-features';
import { createWalletClient } from './wallet-client';
import { coded, errorCode, type KeySet } from './passkey-hardware-multisig-api';

/** wallet-api names other keys for a wallet than this tab knows of it. */
export const KEYS_CHANGED =
  'DFX named other keys for a multisig wallet than before. This wallet is not shown and sends nothing. Your coins belong to the keys on your wallet sheet.';

// The descriptor of each key set by its id, as this tab knows it in the open session: the one it registered, else the one
// of the first answer that listed the id. In memory only, and gone with the session.
let expected: { token: string; descriptors: Map<string, string> } | undefined;
subscribeOpenPasskey(() => {
  if (expected?.token !== getOpenPasskey()?.token) expected = undefined;
});

function expectedDescriptors(token: string): Map<string, string> {
  if (expected?.token !== token) expected = { token, descriptors: new Map() };
  return expected.descriptors;
}

/** Registers a key set at wallet-api, with its proof or without, and keeps its descriptor for every later answer. */
export async function registerKeySet(
  session: OpenPasskey,
  descriptor: string,
  ...proof: [] | [Parameters<ReturnType<typeof createWalletClient>['ultraRegister']>[2]]
): Promise<string> {
  const { id } = await createWalletClient().ultraRegister(session, descriptor, ...proof);
  if (sameSession(getOpenPasskey(), session)) expectedDescriptors(session.token).set(id, descriptor);
  return id;
}

// The account without the key sets whose keys are not the known ones, and the ids of those. A device would take another
// set of keys as a new wallet, and its address would fit that set.
function checkKeys(token: string, account: WalletUltraAccount): { account: WalletUltraAccount; changed: string[] } {
  const descriptors = expectedDescriptors(token);
  const changed: string[] = [];
  const wallets = account.wallets.filter(({ id, descriptor }) => {
    if (!descriptors.has(id)) descriptors.set(id, descriptor);
    if (descriptors.get(id) === descriptor) return true;
    changed.push(id);
    return false;
  });
  return { account: { ...account, wallets }, changed };
}

/** The own-key wallets of the open session, as wallet-api's Ultra account view answers them. */
export interface OwnKeys {
  /**
   * wallet-api knows key sets of the user's own keys: its config reports `ultra` and the answer carries `ownKeys`. Without
   * it the page is the one before these wallets, without an error and without a request to a route of a key set.
   */
  offered: boolean;
  wallets: KeySet[];
  /** The ids wallet-api names other keys for than before ({@link KEYS_CHANGED}); `wallets` holds none of them. */
  changed: string[];
  /** The last load failed; what is shown is from the one before. */
  failed: boolean;
  /** Reads the account view now; its answer holds no wallet of `changed` either. */
  load(): Promise<WalletUltraAccount>;
}

// What the loads of one session found: the last answer, or that wallet-api has no such answer for this account.
interface View {
  token: string;
  account?: WalletUltraAccount;
  changed?: string[];
  missing: boolean;
  failed: boolean;
}

// wallet-api has no own-key wallets for this account: no such route or account, or its feature is off. That is an answer.
function isWithdrawn(error: unknown): boolean {
  return (error as { statusCode?: unknown }).statusCode === 404 || errorCode(error) === 'WalletFeatureDisabled';
}

/**
 * Loads the account view on opening the page, on every change wallet-api reports (passkey-live.ts) and on `load`. The desk
 * runs the live updates of the session itself. A wallet-api that has no own-key wallets (an answer without `ownKeys`, its
 * 404, or its feature switched off) is not asked again by itself while the page is open, and takes back what an answer
 * before it offered; a load that failed for another reason says nothing about that and is repeated with the next change.
 * Nothing is asked for a session that is no longer the open one.
 */
export function useOwnKeys(session: OpenPasskey, online: boolean): OwnKeys {
  const ultra = useWalletFeature('ultra');
  const live = useLiveVersion();
  // Answers that overtake each other: one counts unless an answer that was asked for later is shown already.
  const order = useRef({ asked: 0, shown: 0 });
  const [view, setView] = useState<View>();
  const { token } = session;

  async function load(): Promise<WalletUltraAccount> {
    const open = () => sameSession(getOpenPasskey(), session);
    if (!open()) throw coded('sign-check-refused');
    const own = ++order.current.asked;
    const show = (next: Omit<View, 'token'>) => {
      if (!open() || own < order.current.shown) return;
      order.current.shown = own;
      setView((before) => ({ ...(before?.token === token && before), token, ...next }));
    };
    let answer: WalletUltraAccount;
    try {
      answer = await createWalletClient().ultraAccount(session);
    } catch (error) {
      show(
        isWithdrawn(error)
          ? { account: undefined, changed: undefined, missing: true, failed: true }
          : { missing: false, failed: true },
      );
      throw error;
    }
    // Of a session that has ended meanwhile nothing is known any more, and nothing is asked for.
    if (!open()) throw coded('sign-check-refused');
    const { account, changed } = checkKeys(token, answer);
    show({ account, changed, missing: false, failed: false });
    return account;
  }

  // The answer of another session is never shown in this one.
  const shown = view?.token === token ? view : undefined;
  const account = shown?.account;
  const absent = account ? account.ownKeys !== true : shown?.missing === true;

  useEffect(() => {
    if (ultra && online && !absent) load().catch(() => undefined);
  }, [token, ultra, online, live]);

  return {
    offered: ultra && account?.ownKeys === true,
    wallets: account?.wallets ?? [],
    changed: shown?.changed ?? [],
    failed: shown?.failed === true,
    load,
  };
}
