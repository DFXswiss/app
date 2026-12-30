import type { SparkWalletPreparedSend } from '@dfx.swiss/core';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import { useEffect, useRef } from 'react';
import {
  PASSKEY_ERROR_FEE_CHANGED,
  PASSKEY_ERROR_NOT_SENT,
  PASSKEY_ERROR_PAYMENT_IN_FLIGHT,
  PASSKEY_ERROR_PAYMENT_MISMATCH,
  passkeyErrorMessage,
  passwordConfirmationText,
} from '../wallet/passkey-error-text';
import { SPARK_UNAVAILABLE, sparkStatusText, type PasskeySpark } from '../wallet/passkey-spark';
import {
  markSparkSendConfirmed,
  PASSKEY_REQUIRED_HINT,
  PASSWORD_REQUIRED_HINT,
  PASSWORD_RESTART,
  preparedShown,
  SPARK_FEE_BINDING,
  SPARK_SEND_INCOMPLETE,
  SPARK_SWAP_EXPLAINED,
  SPARK_SWAP_LIMIT,
  sparkSendEndText,
  sparkSendUnconfirmed,
  TRANSACTION_CONFIRMATION_RESTART,
} from '../wallet/passkey-spark-send';
import { swapMark, withSwapMark } from '../wallet/passkey-swap-support';
import {
  checkBeforeSigning,
  depositDestination,
  depositOf,
  isOrderExpired,
  SwapOrderExpiredError,
} from './wallet-swap-deposit';
import type { SwapConfirmation, SwapDeposit, SwapOrder, SwapPair, SwapPayResult } from './wallet-swap-types';

// The payment of a swap over Lightning or Spark: the wallet's own send of the open Spark session (useSparkWallet), as on
// the send page. wallet-api prepares it, the device checks it, the person confirms the binding amount and fee, the
// device signs. It ends with what the package says; only a payment it knows as not sent may be made again.

type Sending = SparkWalletInterface['sending'];
type Request = Parameters<SparkWalletInterface['send']>[0];

interface Run {
  order: SwapOrder;
  request: Request;
  method: SwapPair['payment'];
  // The package took the send up: from then on another state of the session means that this one is out of sight.
  seen: boolean;
  confirmed: boolean;
  // The stage before the end: a send that failed after the signature may be on its way.
  stage?: string;
  // Why the device declined the prepared payment.
  refusal?: SwapPayResult;
  declined?: boolean;
  resolve: (result: SwapPayResult) => void;
  reject: (error: Error) => void;
}

const failed = (text: string): SwapPayResult => ({ kind: 'failed', text });
const EXPIRED: SwapPayResult = { kind: 'expired' };

const ENDED_STAGES: readonly string[] = ['idle', 'done', 'failed'];
const SIGNED_STAGES: readonly string[] = ['signing', 'following'];
// The package's ends that name a payment that costs or is something else than confirmed: it was not signed.
const FEE_CHANGED_CODES: readonly string[] = ['spark-fee-increased', 'confirmed-payment-changed'];
const NOT_SIGNED_CODES: readonly string[] = [...FEE_CHANGED_CODES, 'spark-swap-changed', 'spark-send-mismatch'];
// wallet-api's word that the invoice of the order ran out.
const INVOICE_EXPIRED = 'SparkInvoiceExpired';

// What the device read of the prepared payment itself.
function preparedDeposit({ destination, amountSat }: SparkWalletPreparedSend): SwapDeposit {
  return destination.kind === 'bolt11'
    ? { method: 'lightning', destination: depositDestination('lightning', destination.invoice), sats: amountSat }
    : { method: 'spark', destination: depositDestination('spark', destination.address), sats: amountSat };
}

// Why a prepared payment is not confirmed; undefined for exactly the payment of the running order.
function refusalOf({ order, method }: Run, prepared: SparkWalletPreparedSend): SwapPayResult | undefined {
  if (!preparedShown(prepared)) return failed(SPARK_SEND_INCOMPLETE);
  const read = preparedDeposit(prepared);
  if (read.method !== method) return failed(PASSKEY_ERROR_PAYMENT_MISMATCH);
  try {
    checkBeforeSigning(order, read);
    return undefined;
  } catch (error) {
    return error instanceof SwapOrderExpiredError ? EXPIRED : failed(PASSKEY_ERROR_PAYMENT_MISMATCH);
  }
}

// How an ended send counts for the swap; undefined when it is not known whether the payment went out.
function resultOf(
  sending: Extract<Sending, { stage: 'done' | 'failed' }>,
  run: Run,
  byPassword: boolean,
): SwapPayResult | undefined {
  if (sending.stage === 'done') {
    const { outcome, mayPayAgain, send } = sending.result;
    if (outcome === 'published' || outcome === 'pending') return { kind: 'sent', paymentId: sending.sendId };
    if (!mayPayAgain) return undefined;
    return outcome === 'expired' ? EXPIRED : failed(sparkSendEndText(send) ?? PASSKEY_ERROR_NOT_SENT);
  }
  const { code } = sending;
  if (run.refusal) return run.refusal;
  if (sparkSendUnconfirmed(sending)) return { kind: 'cancelled' };
  // The invoice is already being paid, or the send ended after the signature without the package's word that it did not.
  if (sending.openSendId !== undefined) return undefined;
  if (SIGNED_STAGES.includes(run.stage ?? '') && !NOT_SIGNED_CODES.includes(code)) return undefined;
  if (code === INVOICE_EXPIRED) return EXPIRED;
  if (code === TRANSACTION_CONFIRMATION_RESTART) return failed(PASSWORD_RESTART);
  if (FEE_CHANGED_CODES.includes(code)) return failed(PASSKEY_ERROR_FEE_CHANGED);
  const password = byPassword ? passwordConfirmationText(code) : undefined;
  return failed(password ?? sending.userMessage ?? passkeyErrorMessage({ code }));
}

export interface SparkSwapPayment {
  pay: (pair: SwapPair, order: SwapOrder) => Promise<SwapPayResult>;
  // Set while the prepared payment waits for the person's yes.
  confirmation?: SwapConfirmation;
}

export function useSparkSwapPayment(spark: PasskeySpark | undefined): SparkSwapPayment {
  const running = useRef<Run | undefined>(undefined);
  const wallet = spark?.status === 'open' ? spark.wallet : undefined;
  const byPassword = spark?.status === 'open' && spark.confirmation === 'password';
  const sending = wallet?.sending;
  const run = running.current;
  const own = run !== undefined && sending !== undefined && 'request' in sending && sending.request === run.request;
  const prepared = own && sending?.stage === 'confirming' ? sending.prepared : undefined;
  // Checked on every render of the confirm step, so also when the package renewed the prepared payment.
  const refusal = run && prepared ? refusalOf(run, prepared) : undefined;

  function end(result: SwapPayResult | undefined): void {
    const ended = running.current;
    running.current = undefined;
    if (result) ended?.resolve(result);
    else ended?.reject(new Error('The outcome of the payment to DFX is not known.'));
  }

  function decline(reason?: SwapPayResult): void {
    const current = running.current;
    if (!current || current.declined) return;
    current.declined = true;
    current.refusal = reason;
    wallet?.declineSend();
  }

  useEffect(() => {
    const current = running.current;
    if (!current) return;
    if (!own) {
      // The session was replaced or taken away under the send: before the yes nothing was signed.
      if (current.seen) end(current.confirmed ? undefined : { kind: 'cancelled' });
      return;
    }
    current.seen = true;
    if (sending.stage === 'done' || sending.stage === 'failed') {
      const result = resultOf(sending, current, byPassword);
      end(result);
      // Its end is shown here, not again on the send page; one that is not known stays for that page to follow.
      if (result) wallet?.resetSend();
      return;
    }
    current.stage = sending.stage;
    if (refusal) decline(refusal);
  }, [own, sending, refusal]);

  // Leaving the page before the yes declines the payment; one that was confirmed is followed by the package to its end.
  const declineRef = useRef(decline);
  declineRef.current = decline;
  useEffect(
    () => () => {
      if (running.current?.confirmed === false) declineRef.current();
    },
    [],
  );

  function pay(pair: SwapPair, order: SwapOrder): Promise<SwapPayResult> {
    const { payment } = pair;
    const status = spark && sparkStatusText(spark);
    if (!wallet || status !== undefined) return Promise.resolve(failed(status ?? SPARK_UNAVAILABLE));
    const deposit = depositOf(order, payment);
    if (!deposit) return Promise.resolve(failed(PASSKEY_ERROR_PAYMENT_MISMATCH));
    if (isOrderExpired(order, Date.now())) return Promise.resolve(EXPIRED);
    if (running.current || !ENDED_STAGES.includes(wallet.sending.stage)) {
      // A payment of the send page that was left at its confirm step is closed unsigned; any other one runs to its end.
      if (!running.current && sparkSendUnconfirmed(wallet.sending)) wallet.declineSend();
      return Promise.resolve(failed(PASSKEY_ERROR_PAYMENT_IN_FLIGHT));
    }
    return new Promise((resolve, reject) => {
      // An invoice fixes its amount itself; a Spark address names none.
      const named: Request = {
        destination: deposit.destination,
        ...(payment === 'spark' ? { amountSats: deposit.sats } : {}),
      };
      const request = withSwapMark(named, swapMark(pair, order));
      running.current = { order, request, method: payment, seen: false, confirmed: false, resolve, reject };
      wallet.send(request).catch(() => end(undefined));
    });
  }

  if (!run || !prepared || refusal || run.declined || run.confirmed || sending?.stage !== 'confirming') return { pay };
  const { swapSats } = prepared;
  const hint = sending.passkeyRequired ? (byPassword ? PASSWORD_REQUIRED_HINT : PASSKEY_REQUIRED_HINT) : undefined;
  return {
    pay,
    confirmation: {
      amountSats: prepared.amountSat,
      feeSats: prepared.feeSat,
      totalSats: prepared.totalSat,
      notes: [
        // The value the wallet hands to the service provider first must be read before the yes (the package's contract).
        ...(typeof swapSats === 'number'
          ? [{ text: SPARK_SWAP_EXPLAINED, values: { sats: swapSats } }, { text: SPARK_SWAP_LIMIT }]
          : []),
        { text: SPARK_FEE_BINDING },
        ...(hint === undefined ? [] : [{ text: hint }]),
      ],
      onConfirm: () => {
        // Once more in the click itself: the order may have run out while the step was shown.
        const late = refusalOf(run, prepared);
        if (late) return decline(late);
        if (run.confirmed) return;
        run.confirmed = true;
        markSparkSendConfirmed(sending);
        wallet?.confirmSend();
      },
      onCancel: () => decline(),
    },
  };
}
