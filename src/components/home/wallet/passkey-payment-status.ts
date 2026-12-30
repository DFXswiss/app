import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { useEffect, useRef, useState } from 'react';
import { useLiveVersion } from './passkey-live';
import { useOnline } from './passkey-offline';
import { loadPasskeyPayment } from './passkey-spendable';
import { isRefusedStatus, refusedAfterSubmit } from './passkey-submit';

// A submit wallet-api accepted says that it took the payment, not that the Bitcoin network did: wallet-api hands the
// payment to the network on its own and names the outcome in the payment's row of the account answer. A page that shows
// a payment as sent follows that row here and ends the payment when wallet-api names it refused and it never reached the
// network.

export const PAYMENT_STATUS_MIN_MS = 2_000;
export const PAYMENT_STATUS_MAX_MS = 30_000;

export type LoadPayment = (txid: string) => Promise<WalletBitcoinOutgoing | undefined>;

/**
 * wallet-api's row of the submitted payment `txid` (undefined: no payment to follow). It is read at once, with every
 * live update of the wallet, and, while wallet-api has not named an outcome yet, again after 2 s, 4 s, 8 s ... up to
 * every 30 s: a page outside the wallet has no live updates. While the browser is offline nothing is read. An answer
 * without the payment, or none, keeps the last known row. `onRefused` gets the refusal (refusedAfterSubmit) of a payment
 * that never reached the network (`broadcastAt` null); the page then stops following the payment by passing no `txid`.
 * A refused payment the network had taken before is no refusal: only its row says so (sentNotFinal). `load` never
 * rejects.
 */
export function useSubmittedPayment(
  txid: string | undefined,
  onRefused: (error: Error) => void,
  load: LoadPayment = loadPasskeyPayment,
): WalletBitcoinOutgoing | undefined {
  const version = useLiveVersion();
  const online = useOnline();
  const [seen, setSeen] = useState<WalletBitcoinOutgoing>();
  const callbacks = useRef({ onRefused, load });
  callbacks.current = { onRefused, load };

  // A payment that is no longer followed leaves no row behind: a new payment can have the same transaction ID.
  useEffect(() => () => setSeen(undefined), [txid]);

  useEffect(() => {
    if (txid === undefined || !online) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (delay: number): Promise<void> => {
      const payment = await callbacks.current.load(txid);
      if (stopped) return;
      if (payment !== undefined) setSeen(payment);
      if (payment === undefined || payment.status === 'queued')
        timer = setTimeout(() => void read(Math.min(delay * 2, PAYMENT_STATUS_MAX_MS)), delay);
      else if (isRefusedStatus(payment.status) && payment.broadcastAt === null)
        callbacks.current.onRefused(refusedAfterSubmit(payment.status));
    };
    void read(PAYMENT_STATUS_MIN_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [txid, version, online]);

  return seen !== undefined && seen.txid === txid ? seen : undefined;
}
