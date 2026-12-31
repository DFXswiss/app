import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { useEffect, useRef, useState } from 'react';
import { useLiveVersion } from './passkey-live';
import { useOnline } from './passkey-offline';
import { loadPasskeyPayment } from './passkey-spendable';

// A submit wallet-api accepted says that it took the payment, not that the Bitcoin network did: wallet-api hands the
// payment to the network on its own and names the outcome in the payment's row of the account answer. A page that shows
// a payment as sent follows that row here. A refusal in it never ends the payment on the page: it can still be confirmed
// (sentNotFinal of passkey-submit.ts).

// The distances of the reads while wallet-api waits for the network: from the first to the longest.
export const PAYMENT_STATUS_MIN_MS = 2_000;
export const PAYMENT_STATUS_MAX_MS = 30_000;
// A payment the network took or refused can still change (wallet-api sends it again, a block confirms it): it is read
// once a minute. No reads of a page last longer than an hour after the last change it knows, or after the first read
// while wallet-api answers no row; a live update of the wallet, the return of the connection, or opening the page again
// reads it once more.
export const PAYMENT_WATCH_MS = 60_000;
export const PAYMENT_WATCH_BOUND_MS = 60 * 60_000;

export type LoadPayment = (txid: string) => Promise<WalletBitcoinOutgoing | undefined>;

// The states that end the reads: the payment, or a version that took its place, is in a block.
function isSettled(status: WalletBitcoinOutgoing['status']): boolean {
  return status === 'confirmed' || status === 'replaced';
}

/**
 * wallet-api's row of the submitted payment `txid` (undefined: no payment to follow). It is read at once and with every
 * live update of the wallet. A page outside the wallet has no live updates, so it is also read again: after 2 s, 4 s,
 * 8 s ... up to every 30 s while wallet-api waits for the network, then every minute until the payment is settled. In
 * every state the reads end an hour after its last change (without a row: after the first read). While the browser is
 * offline nothing is read. An answer without the payment, or none, keeps the last known row. `load` never rejects.
 */
export function useSubmittedPayment(
  txid: string | undefined,
  load: LoadPayment = loadPasskeyPayment,
): WalletBitcoinOutgoing | undefined {
  const version = useLiveVersion();
  const online = useOnline();
  const [seen, setSeen] = useState<WalletBitcoinOutgoing>();
  // The last state wallet-api named (undefined: none yet) and since when this page knows it.
  const known = useRef<{ status?: WalletBitcoinOutgoing['status']; since: number } | undefined>(undefined);
  const loader = useRef(load);
  loader.current = load;

  // A payment that is no longer followed leaves nothing behind: a new payment can have the same transaction ID.
  useEffect(
    () => () => {
      known.current = undefined;
      setSeen(undefined);
    },
    [txid],
  );

  useEffect(() => {
    if (txid === undefined || !online) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (delay: number): Promise<void> => {
      known.current ??= { since: Date.now() };
      const payment = await loader.current(txid);
      if (stopped) return;
      if (payment !== undefined) {
        setSeen(payment);
        if (known.current.status !== payment.status) known.current = { status: payment.status, since: Date.now() };
      }
      const { status, since } = known.current;
      if (Date.now() - since >= PAYMENT_WATCH_BOUND_MS) return;
      if (status === undefined || status === 'queued') {
        timer = setTimeout(() => void read(Math.min(delay * 2, PAYMENT_STATUS_MAX_MS)), delay);
      } else if (!isSettled(status)) {
        timer = setTimeout(() => void read(delay), PAYMENT_WATCH_MS);
      }
    };
    void read(PAYMENT_STATUS_MIN_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [txid, version, online]);

  return seen !== undefined && seen.txid === txid ? seen : undefined;
}
