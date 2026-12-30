import type { WalletBitcoinOutgoingStatus } from '@dfx.swiss/core';
import { useEffect, useRef, useState } from 'react';
import { useLiveVersion } from './passkey-live';
import { useOnline } from './passkey-offline';
import { loadPasskeyPaymentStatus } from './passkey-spendable';
import { isRefusedStatus, refusedAfterSubmit } from './passkey-submit';

// A submit wallet-api accepted says that it took the payment, not that the Bitcoin network did: wallet-api hands the
// payment to the network on its own and names the outcome in the payment's row of the account answer. A page that shows
// a payment as sent follows that row here and ends the payment when wallet-api names it refused.

export const PAYMENT_STATUS_MIN_MS = 2_000;
export const PAYMENT_STATUS_MAX_MS = 30_000;

export type LoadPaymentStatus = (txid: string) => Promise<WalletBitcoinOutgoingStatus | undefined>;

/**
 * wallet-api's status of the submitted payment `txid` (undefined: no payment to follow). It is read at once, with every
 * live update of the wallet, and, while wallet-api has not named an outcome yet, again after 2 s, 4 s, 8 s ... up to
 * every 30 s: a page outside the wallet has no live updates. While the browser is offline nothing is read. An answer
 * without the payment, or none, keeps the last known status. `onRefused` gets a refusal (refusedAfterSubmit); the page
 * then stops following the payment by passing no `txid`. `load` never rejects.
 */
export function useSubmittedPaymentStatus(
  txid: string | undefined,
  onRefused: (error: Error) => void,
  load: LoadPaymentStatus = loadPasskeyPaymentStatus,
): WalletBitcoinOutgoingStatus | undefined {
  const version = useLiveVersion();
  const online = useOnline();
  const [seen, setSeen] = useState<{ txid: string; status: WalletBitcoinOutgoingStatus }>();
  const callbacks = useRef({ onRefused, load });
  callbacks.current = { onRefused, load };

  // A payment that is no longer followed leaves no status behind: a new payment can have the same transaction ID.
  useEffect(() => () => setSeen(undefined), [txid]);

  useEffect(() => {
    if (txid === undefined || !online) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (delay: number): Promise<void> => {
      const status = await callbacks.current.load(txid);
      if (stopped) return;
      if (status !== undefined) setSeen({ txid, status });
      if (isRefusedStatus(status)) callbacks.current.onRefused(refusedAfterSubmit(status));
      else if (status === undefined || status === 'queued')
        timer = setTimeout(() => void read(Math.min(delay * 2, PAYMENT_STATUS_MAX_MS)), delay);
    };
    void read(PAYMENT_STATUS_MIN_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [txid, version, online]);

  return seen !== undefined && seen.txid === txid ? seen.status : undefined;
}
