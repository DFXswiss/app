import type { WalletDestination } from '@dfx.swiss/core';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import { readScannedFixedInvoice } from './passkey-scanned-destination';

// The payment of a scanned invoice with its own amount is prepared beside wallet-api's destination check, not after it:
// the device reads the invoice and its amount in the scanned text itself, and the package checks that text again before
// it creates anything (`scanned` of the send). The send page (passkey-transfer.tsx) starts it with the check, cancels it
// when the check fails, refuses the text or names anything else, and opens the payment (passkey-spark-send.tsx), where
// alone it can be confirmed, only with an answer that matches the scan.

// `cancelSend` of useSparkWallet: ends a send before the yes, frees the page at once and closes the send unsigned once
// it is prepared. Optional while a release of @dfx.swiss/react without it is installed.
export type CancellingWallet = SparkWalletInterface & { cancelSend?: () => void };

/**
 * Starts the payment of `scanned` and answers what cancels it. Undefined, with nothing started, for every text that
 * readScannedFixedInvoice names no invoice for, with a package that cannot cancel, and while the wallet does not run or is still on another
 * send: the payment then starts from its view, after the check.
 */
export function startSparkSendAhead(wallet: SparkWalletInterface, scanned: string): (() => void) | undefined {
  const { cancelSend } = wallet as CancellingWallet;
  if (!cancelSend || wallet.session.status !== 'running' || wallet.sending.stage !== 'idle') return undefined;
  const invoice = readScannedFixedInvoice(scanned);
  if (invoice === undefined) return undefined;
  void wallet.send({ destination: invoice, scanned });
  return () => {
    cancelSend();
    // One that failed already is cleared, so no later view shows it.
    wallet.resetSend();
  };
}

// The destination answers whose payment was started ahead, and whether their view has taken that payment over as its
// own: from then on leaving the view cancels it, until then the send page does.
const aheadAnswers = new WeakMap<WalletDestination, boolean>();

export function markSparkSendAhead(answer: WalletDestination): void {
  aheadAnswers.set(answer, false);
}

/** The mounted view of `answer` takes the payment started ahead over. */
export function takeSparkSendAhead(answer: WalletDestination): void {
  if (aheadAnswers.has(answer)) aheadAnswers.set(answer, true);
}

/**
 * Whether no view took the payment started ahead for `answer` over (Lightning went off while the check ran). Its mark is
 * then removed, so a view that opens later starts the payment itself.
 */
export function dropUntakenSparkSendAhead(answer: WalletDestination): boolean {
  return aheadAnswers.get(answer) === false && aheadAnswers.delete(answer);
}

export function sparkSendStartedAhead(answer: WalletDestination): boolean {
  return aheadAnswers.has(answer);
}
