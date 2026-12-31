import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { liveVersionPolled, noteNews, useLiveVersion, usePasskeyLiveUpdates } from './passkey-live';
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
// /sell/info and the fiat balance page). Inside the wallet they run already; both share one stream.

export type LoadPayment = (txid: string) => Promise<WalletBitcoinOutgoing | undefined>;

// The payment, or a version that took its place, is in a block: there is nothing more to follow.
function isSettled(payment: WalletBitcoinOutgoing | undefined): boolean {
  return payment?.status === 'confirmed' || payment?.status === 'replaced';
}

/**
 * wallet-api's row of the submitted payment `txid` (undefined: no payment to follow). It is read at once, with every
 * live update, and when the browser is online again; while it is offline nothing is read. The live updates run until the
 * payment is settled. An answer without the payment, or none, keeps the last known row. `load` never rejects.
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
    if (txid === undefined || !online) return undefined;
    let stopped = false;
    const polled = liveVersionPolled();
    void loader.current(txid).then((payment) => {
      if (stopped || payment === undefined) return;
      noteNews(news, payment.status, polled);
      setSeen(payment);
    });
    return () => {
      stopped = true;
    };
  }, [txid, version, online]);

  return shown;
}
