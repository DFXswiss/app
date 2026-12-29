import type { WalletDestination } from '@dfx.swiss/core';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import { readScannedFixedPayment, type ScannedFixedPayment } from './passkey-scanned-destination';

// The payment a scanned text alone fixes is prepared beside wallet-api's destination check, not after it: the device
// reads the destination and its amount in the scanned text itself, and the package checks that text again before it
// creates anything (`scanned` of the send). The send page (passkey-transfer.tsx) starts it with the check, cancels it
// when the check fails, refuses the text or names anything else, and opens the payment (passkey-spark-send.tsx), where
// alone it can be confirmed, only with an answer that matches the scan.

// `cancelSend` of useSparkWallet: ends a send before the yes, frees the page at once and closes the send unsigned once
// it is prepared. Optional while a release of @dfx.swiss/react without it is installed.
export type CancellingWallet = SparkWalletInterface & { cancelSend?: () => void };

// The networks wallet-api offers; unknown before its config answered.
export type OfferedNetworks = Partial<Record<ScannedFixedPayment['network'], boolean>> | undefined;

/** A payment started beside the check: the network it is paid on and what cancels it. */
export interface SparkAhead {
  network: ScannedFixedPayment['network'];
  cancel: () => void;
}

/**
 * Starts the payment of `scanned` and answers it with what cancels it. Undefined, with nothing started, for every text that
 * readScannedFixedPayment names no payment for or whose network is not offered, with a package that cannot cancel, and
 * while the wallet does not run or is still on another send: the payment then starts from its view, after the check.
 */
export function startSparkSendAhead(
  wallet: SparkWalletInterface,
  scanned: string,
  networks: OfferedNetworks,
): SparkAhead | undefined {
  const { cancelSend } = wallet as CancellingWallet;
  if (!cancelSend || wallet.session.status !== 'running' || wallet.sending.stage !== 'idle') return undefined;
  const payment = readScannedFixedPayment(scanned);
  if (payment === undefined || networks?.[payment.network] !== true) return undefined;
  void wallet.send({ ...payment.request, scanned });
  // Once: the send page and the Spark scope both hold it, and a second call could end a payment started since.
  let cancelled = false;
  const cancel = (): void => {
    if (cancelled) return;
    cancelled = true;
    cancelSend();
    // One that failed already is cleared, so no later view shows it.
    wallet.resetSend();
  };
  return { network: payment.network, cancel };
}

// The destination answers whose payment was started ahead, and whether it still waits for the view that takes it over as
// its own: from then on leaving that view cancels it, until then the send page does. The mark stays, also after a
// cancel, so no view starts the payment of that scan again; it is taken over once, so a later view of the same answer
// does not own it.
const aheadAnswers = new WeakMap<WalletDestination, boolean>();

/** `waiting`: false when the payment was cancelled before the answer, so there is nothing to take over. */
export function markSparkSendAhead(answer: WalletDestination, waiting: boolean): void {
  aheadAnswers.set(answer, waiting);
}

/** The mounted view of `answer` takes the payment started ahead over. */
export function takeSparkSendAhead(answer: WalletDestination): void {
  if (aheadAnswers.has(answer)) aheadAnswers.set(answer, false);
}

/** Whether the payment started ahead for `answer` still waits for the view that takes it over. */
export function sparkSendAheadUntaken(answer: WalletDestination): boolean {
  return aheadAnswers.get(answer) === true;
}

/**
 * Whether no view took the payment started ahead for `answer` over (Lightning went off while the check ran). None does
 * from then on: a view that opens later offers Continue.
 */
export function releaseUntakenSparkSendAhead(answer: WalletDestination): boolean {
  const untaken = sparkSendAheadUntaken(answer);
  takeSparkSendAhead(answer);
  return untaken;
}

export function sparkSendStartedAhead(answer: WalletDestination): boolean {
  return aheadAnswers.has(answer);
}
