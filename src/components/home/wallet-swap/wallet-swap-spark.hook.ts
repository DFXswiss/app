import type { SparkWalletPreparedSend, SparkWalletSendResult } from '@dfx.swiss/core';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import { useEffect, useRef, useState } from 'react';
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
import {
  checkBeforeSigning,
  depositDestination,
  depositOf,
  isOrderExpired,
  paymentSwap,
  SwapOrderExpiredError,
} from './wallet-swap-deposit';
import type {
  SwapConfirmation,
  SwapDeposit,
  SwapOrder,
  SwapPair,
  SwapPaymentStatus,
  SwapPayResult,
} from './wallet-swap-types';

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

// wallet-api's status of a send (`status` of its row in the session's sends) as the state of the payment to DFX.
// `published` is paid; `failed`, `refused` and `expired` never went out (the statuses the package allows a new payment
// after); a signed send is on its way. Every other status (`unknown`, and one a later wallet-api adds) names no state.
const NOT_PAID_STATUSES: readonly string[] = ['failed', 'refused', 'expired'];
const ON_ITS_WAY_STATUSES: readonly string[] = ['signed', 'publishing'];
export function sparkSendState(status: string): SwapPaymentStatus | undefined {
  if (status === 'published') return 'confirmed';
  if (NOT_PAID_STATUSES.includes(status)) return 'notSent';
  return ON_ITS_WAY_STATUSES.includes(status) ? 'sent' : undefined;
}

// What wallet-api's held request says of a send (`outcome` of the session's `followSend`) as the state of the payment
// to DFX. `pending` is signed and on its way; an end without the package's word that a new payment is allowed, and
// `unknown` or `open`, name no state.
export function sparkFollowState({
  outcome,
  mayPayAgain,
}: Pick<SparkWalletSendResult, 'outcome' | 'mayPayAgain'>): SwapPaymentStatus | undefined {
  if (outcome === 'published') return 'confirmed';
  if (outcome === 'pending') return 'sent';
  return NOT_PAID_STATUSES.includes(outcome) && mayPayAgain ? 'notSent' : undefined;
}

// wallet-api sends no live event for the status of a Spark send, so the payment is followed through its held request
// (`GET spark/send/:id` with `waitSeconds`), which answers as soon as the status changes. The package ends one follow
// after its own wait as `pending`; the next one is asked right after it, with this distance so that an answer that
// comes at once cannot spin. A request that failed is asked again, first after FOLLOW_RETRY_MS, then doubled up to
// FOLLOW_RETRY_MAX_MS.
export const FOLLOW_AGAIN_MS = 1_000;
export const FOLLOW_RETRY_MS = 1_000;
export const FOLLOW_RETRY_MAX_MS = 30_000;

export interface SparkSwapPayment {
  pay: (pair: SwapPair, order: SwapOrder) => Promise<SwapPayResult>;
  // Set while the prepared payment waits for the person's yes.
  confirmation?: SwapConfirmation;
  // The state of a payment `pay` named as sent (its `paymentId`), as the Spark session knows it with this render: what
  // wallet-api's held request last said of it (`follow`), the row of the send in the session's sends, and until either
  // names it what the payment ended with. A payment that was still on its way (`pending`) so changes to confirmed or
  // not sent when wallet-api settles it. Undefined for a payment the session does not know, or whose state wallet-api
  // cannot name yet.
  status: (paymentId: string) => SwapPaymentStatus | undefined;
  // Follows the payment from now on, until it is final or the page is left: reads the session's sends once and keeps
  // wallet-api's held request for this send open, one after the other. What they say comes with a render (`status`).
  follow: (paymentId: string) => Promise<void>;
}

interface Sent {
  id: string;
  state: SwapPaymentStatus;
  // wallet-api settled it: nothing changes this state any more.
  final: boolean;
}

export function useSparkSwapPayment(spark: PasskeySpark | undefined): SparkSwapPayment {
  const running = useRef<Run | undefined>(undefined);
  // The payment `pay` last named as sent, with what the package said of it then: the hook closes the package's send
  // (resetSend), so the id stays here, and the held request and the session's list of sends name what becomes of it.
  const sent = useRef<Sent | undefined>(undefined);
  // The payment whose state is followed through wallet-api's held request.
  const [watched, setWatched] = useState<string>();
  // Counts what the held request said, so that its answer renders.
  const [, setFollowed] = useState(0);
  const followSend = spark?.status === 'open' ? spark.followSend : undefined;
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
      if (result?.kind === 'sent' && sending.stage === 'done') {
        // `pending` is signed and still on its way: not final, its end comes with the session's sends.
        const published = sending.result.outcome === 'published';
        sent.current = { id: result.paymentId, state: published ? 'confirmed' : 'sent', final: published };
      }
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

  // The held request of the watched payment, asked again until wallet-api names its end. No timer is the path here:
  // every answer is wallet-api's own, given when the status changed or its wait was over.
  useEffect(() => {
    if (watched === undefined || !followSend) return;
    if (sent.current?.id === watched && sent.current.final) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retry = FOLLOW_RETRY_MS;
    const ask = (): void => {
      // A request that cannot even start counts like one that failed.
      new Promise<SparkWalletSendResult>((resolve) => resolve(followSend(watched))).then(
        (result) => {
          if (stopped) return;
          retry = FOLLOW_RETRY_MS;
          const state = sparkFollowState(result);
          if (state !== undefined) {
            sent.current = { id: watched, state, final: result.final };
            setFollowed((count) => count + 1);
          }
          if (!result.final) timer = setTimeout(ask, FOLLOW_AGAIN_MS);
        },
        () => {
          if (stopped) return;
          timer = setTimeout(ask, retry);
          retry = Math.min(retry * 2, FOLLOW_RETRY_MAX_MS);
        },
      );
    };
    ask();
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [watched, followSend]);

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
      const swap = paymentSwap(pair, order);
      const request: Request = {
        destination: deposit.destination,
        // An invoice fixes its amount itself; a Spark address names none.
        ...(payment === 'spark' ? { amountSats: deposit.sats } : {}),
        ...(swap && { swap }),
      };
      running.current = { order, request, method: payment, seen: false, confirmed: false, resolve, reject };
      wallet.send(request).catch(() => end(undefined));
    });
  }

  function status(paymentId: string): SwapPaymentStatus | undefined {
    const known = sent.current?.id === paymentId ? sent.current : undefined;
    // An end wallet-api named stays; a list of sends read before it must not take it back.
    if (known?.final) return known.state;
    const listed = wallet && [...wallet.sends.open, ...wallet.sends.recent].find((send) => send.id === paymentId);
    // wallet-api's row is newer than the end of the payment; a status it cannot name yet keeps what is known.
    return (listed && sparkSendState(listed.status)) ?? known?.state;
  }

  async function follow(paymentId: string): Promise<void> {
    setWatched(paymentId);
    await wallet?.refresh();
  }

  const followed = { pay, status, follow };
  if (!run || !prepared || refusal || run.declined || run.confirmed || sending?.stage !== 'confirming') return followed;
  const { swapSats } = prepared;
  const hint = sending.passkeyRequired ? (byPassword ? PASSWORD_REQUIRED_HINT : PASSKEY_REQUIRED_HINT) : undefined;
  return {
    ...followed,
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
