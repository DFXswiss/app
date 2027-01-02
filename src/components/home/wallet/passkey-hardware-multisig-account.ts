import type { WalletUltraAccount } from '@dfx.swiss/core';
import { useEffect, useRef, useState } from 'react';
import { LIVE_BACKOFF_MAX_MS, LIVE_BACKOFF_MIN_MS, liveVersionPolled, noteNews, useLiveVersion } from './passkey-live';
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
  /**
   * Reads the account view now for a change whose moment the page knows by itself. A read that fails is repeated as the
   * one of a live update is ({@link ownKeysRetryDelay}), also when the view that asked is closed; `failed` says so.
   */
  loadUntilAnswered(): void;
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

// The news of an answer that takes the own-key wallets back (isWithdrawn); no account view reads like it.
const WITHDRAWN = '';

/** The wait before the read of a change is repeated after its `failures`-th failure in a row: 1 s, 2 s, 4 s … 30 s. */
export function ownKeysRetryDelay(failures: number): number {
  return Math.min(LIVE_BACKOFF_MAX_MS, LIVE_BACKOFF_MIN_MS * 2 ** (failures - 1));
}

// When wallet-api last compared a key set with the chain: these times move without any news of the wallet, and no
// own-key view shows them, so they are no change the safety poll finds.
const COMPARE_TIMES = new Set(['syncedAt', 'scannedAt']);

// What the reads of one session have answered so far. Answers overtake each other, so each kind keeps its own order.
interface Answers {
  token: string;
  asked: number;
  // The newest read that is shown, whatever it answered.
  shown: number;
  // The newest read whose account is shown.
  account: number;
  // That read failed without an answer: the account on the screen is of a read before it.
  failed: boolean;
  // The account as wallet-api last answered it, to tell a change from the same answer once more (noteNews).
  news: { current: string | undefined };
}

function noAnswers(token: string): Answers {
  return { token, asked: 0, shown: 0, account: 0, failed: false, news: { current: undefined } };
}

/**
 * Loads the account view on opening the page, on every change wallet-api reports (passkey-live.ts) and on `load`. The desk
 * runs the live updates of the session itself. A wallet-api that has no own-key wallets (an answer without `ownKeys`, its
 * 404, or its feature switched off) is not asked again by itself while the page is open, and takes back what an answer
 * before it offered. A read of a change that failed for another reason is repeated by itself ({@link ownKeysRetryDelay})
 * until one answers, the session ends, the internet is lost or the page closes: the news of that change never waits for
 * the next one. The same holds for a change whose moment the page knows by itself (`loadUntilAnswered`).
 * Of answers that overtake each other the newest account stays, also when a read asked after it failed.
 * A change that the safety poll finds while the stream is down is logged as a defect of the event path, also the one that
 * takes the shown account away (wallet-api's 404 or its feature switched off).
 * Nothing is asked for a session that is no longer the open one.
 */
export function useOwnKeys(session: OpenPasskey, online: boolean): OwnKeys {
  const ultra = useWalletFeature('ultra');
  const live = useLiveVersion();
  const { token } = session;
  const answers = useRef<Answers>(noAnswers(token));
  if (answers.current.token !== token) answers.current = noAnswers(token);
  const [view, setView] = useState<View>();
  // How often a view asked for a read of its own that is repeated until it is answered.
  const [wanted, setWanted] = useState(0);

  async function read(polled: boolean): Promise<WalletUltraAccount> {
    const open = () => sameSession(getOpenPasskey(), session);
    if (!open()) throw coded('sign-check-refused');
    const order = answers.current;
    const own = ++order.asked;
    const show = (next: Partial<Omit<View, 'token'>>) =>
      setView((before) => ({ missing: false, failed: false, ...(before?.token === token && before), token, ...next }));
    let answer: WalletUltraAccount;
    try {
      answer = await createWalletClient().ultraAccount(session);
    } catch (error) {
      // An answer that was asked for later is shown already: this failure says nothing about it.
      if (open() && own > order.shown) {
        order.shown = own;
        order.failed = !isWithdrawn(error);
        if (!order.failed) {
          // That wallet-api has no own-key wallets is an answer: no account of a read before it comes back. Where it
          // takes an account off the screen that no event took off, the safety poll found the change.
          noteNews(order.news, WITHDRAWN, polled);
          order.news.current = undefined;
          order.account = own;
          show({ account: undefined, changed: undefined, missing: true, failed: true });
        } else {
          show({ missing: false, failed: true });
        }
      }
      throw error;
    }
    // Of a session that has ended meanwhile nothing is known any more, and nothing is asked for.
    if (!open()) throw coded('sign-check-refused');
    const { account, changed } = checkKeys(token, answer);
    // The account of a read that was asked for later is shown already.
    if (own < order.account) return account;
    const news = JSON.stringify(answer, (key, value: unknown) => (COMPARE_TIMES.has(key) ? undefined : value));
    noteNews(order.news, news, polled);
    order.account = own;
    // A read that was asked for after this one failed: its failure still stands, with this account under it.
    if (own > order.shown) {
      order.shown = own;
      order.failed = false;
    }
    show({ account, changed, missing: false, failed: order.failed });
    return account;
  }

  const load = (): Promise<WalletUltraAccount> => read(false);

  // The answer of another session is never shown in this one.
  const shown = view?.token === token ? view : undefined;
  const account = shown?.account;
  const absent = account ? account.ownKeys !== true : shown?.missing === true;

  const liveSeen = useRef(live);
  useEffect(() => {
    // Only the version the safety poll raised makes a read of the poll; opening the page, a new session or a view that
    // asks does not.
    const polled = liveSeen.current !== live && liveVersionPolled();
    liveSeen.current = live;
    if (!ultra || !online || absent) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const attempt = (): void => {
      timer = undefined;
      // A read of somebody else (the send, Try again) has answered meanwhile: nothing is left to repeat.
      if (failures > 0 && !answers.current.failed) return;
      read(polled).catch((error: unknown) => {
        if (stopped || isWithdrawn(error) || errorCode(error) === 'sign-check-refused') return;
        failures += 1;
        timer = setTimeout(attempt, ownKeysRetryDelay(failures));
      });
    };
    attempt();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [token, ultra, online, live, wanted]);

  return {
    offered: ultra && account?.ownKeys === true,
    wallets: account?.wallets ?? [],
    changed: shown?.changed ?? [],
    failed: shown?.failed === true,
    load,
    loadUntilAnswered: () => setWanted((count) => count + 1),
  };
}
