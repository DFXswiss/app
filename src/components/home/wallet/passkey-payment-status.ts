import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  liveReadRefused,
  liveRetryDelay,
  liveVersionPolled,
  noteNews,
  useLiveVersion,
  usePasskeyLiveUpdates,
} from './passkey-live';
import { useOnline } from './passkey-offline';
import { getOpenPasskey, subscribeOpenPasskey } from './passkey-session';
import { loadPasskeyPayment } from './passkey-spendable';

// A submit wallet-api accepted says that it took the payment, not that the Bitcoin network did: wallet-api hands the
// payment to the network on its own and names the outcome in the payment's row of the account answer. A page that shows
// a payment as sent follows that row here. A refusal in it never ends the payment on the page: it can still be confirmed
// (sentNotFinal of passkey-submit.ts).
//
// No timer brings the news (CONTRIBUTING.md, "Hard rule: every event reaches the user in under one second"): wallet-api
// announces every change of a payment's status on the event stream of its account, and this hook runs the live updates of
// the open session (passkey-live.ts) while it follows a payment, so also on the pages outside the wallet (/sell,
// /sell/info and the fiat balance page). Inside the wallet they run already; both share one stream. A read that fails is
// repeated until it succeeds: what was announced is delivered without a further event.

// Rejects when wallet-api gives no answer; undefined is an answer that does not name the payment.
export type LoadPayment = (txid: string) => Promise<WalletBitcoinOutgoing | undefined>;

// The payment, or a version that took its place, is in a block: there is nothing more to follow.
function isSettled(payment: WalletBitcoinOutgoing | undefined): boolean {
  return payment?.status === 'confirmed' || payment?.status === 'replaced';
}

/**
 * wallet-api's row of the submitted payment `txid` (undefined: no payment to follow). It is read at once, with every
 * live update, and when the browser is online again; while it is offline nothing is read. The live updates run until the
 * payment is settled. An answer without the payment, or none, keeps the last known row.
 */
export function useSubmittedPayment(
  txid: string | undefined,
  load: LoadPayment = loadPasskeyPayment,
): WalletBitcoinOutgoing | undefined {
  const version = useLiveVersion();
  const online = useOnline();
  const token = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey)?.token;
  const [seen, setSeen] = useState<WalletBitcoinOutgoing>();
  const news = useRef<string | undefined>(undefined);
  const versionSeen = useRef(version);
  // A read other than the safety poll's was due and has not succeeded yet.
  const undelivered = useRef(false);
  const loader = useRef(load);
  loader.current = load;

  const shown = seen !== undefined && seen.txid === txid ? seen : undefined;
  usePasskeyLiveUpdates(txid === undefined || isSettled(shown) ? undefined : token);

  // A payment that is no longer followed leaves nothing behind: a new payment can have the same transaction ID.
  useEffect(
    () => () => {
      news.current = undefined;
      setSeen(undefined);
    },
    [txid],
  );

  useEffect(() => {
    // Only a new version of the safety poll makes this its read, not an older one still named when the browser is online
    // again, and not while a read an event asked for is still to be repeated.
    const polled = versionSeen.current !== version && liveVersionPolled() && !undelivered.current;
    versionSeen.current = version;
    if (txid === undefined || !online) return undefined;
    if (!polled) undelivered.current = true;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = (failures: number): void => {
      loader.current(txid).then(
        (payment) => {
          if (stopped) return;
          undelivered.current = false;
          if (payment === undefined) return;
          noteNews(news, payment.status, polled);
          setSeen(payment);
        },
        (error: unknown) => {
          // The safety poll announced nothing: its next load or the stream's return reads again.
          if (stopped || polled || isSettled(shown) || liveReadRefused(error)) return;
          retry = setTimeout(() => read(failures + 1), liveRetryDelay(failures));
        },
      );
    };
    read(0);
    // Left, offline, or replaced by a newer read.
    return () => {
      stopped = true;
      clearTimeout(retry);
    };
  }, [txid, version, online]);

  return shown;
}
