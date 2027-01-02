import type { WalletSubmitConfirmation } from '@dfx.swiss/core';
import type { BitcoinSend, PreparedBitcoinCancel } from '@dfx.swiss/wallet';
import { useContext, useEffect, useRef, useState, type JSX } from 'react';
import { formatBtc } from './passkey-bitcoin';
import { passkeyErrorCode, passkeyErrorMessage, passkeyRefusedAfterSent } from './passkey-error-text';
import { GlassDesignContext } from './passkey-glass/context';
import { checkCancelFee } from './passkey-send-review';
import {
  SALE_CANCEL,
  SALE_CANCEL_CHANGED,
  SALE_CANCEL_EXPIRED,
  SALE_CANCEL_KEEP,
  SALE_CANCEL_NOT_SENT,
  SALE_CANCEL_REVIEW_BODY,
  SALE_CANCEL_REVIEW_TITLE,
} from './passkey-sale';
import { speedUpReadAsOff } from './passkey-speed-up-state';
import { endedNote, FEE_CHANGED_NOTE, prepareEnded, retryKeptPayment, sendEnded } from './passkey-submit';
import TxReviewPage, { REVIEW_ACTIONS, type ReviewedTx } from './passkey-tx-review';

export const CANCEL_REVIEW_TITLE = 'Cancel this payment?';
export const CANCEL_REVIEW_BODY =
  'The wallet sends a new transaction with a higher network fee that pays the amount back to your own wallet. Once it is confirmed, the payment cannot arrive any more. If the payment is confirmed first, it is not cancelled.';
// The same on the page of the glass design.
export const CANCEL_PAGE_BODY =
  'The wallet takes the amount back, less the fee. This only works as long as the Bitcoin network has not confirmed the payment.';
export const CANCEL_PREPARING = 'Preparing the cancellation…';
export const CANCEL_SENDING = 'Sending the cancellation…';
export const CANCEL_SENT = 'The cancellation was sent. Its status is shown on this page.';
export const CANCEL_MAY_BE_SENT =
  'The cancellation may have been sent. Try again submits this same cancellation again.';
export const CANCEL_NOT_SENT = 'The cancellation was not sent. The payment is still waiting for confirmation.';
// The network had taken the cancellation and now refuses it (passkeyRefusedAfterSent), of a payment or of a sale: which of
// the two transactions is confirmed is open.
export const CANCEL_REFUSED_AFTER_SENT =
  'The Bitcoin network had accepted this cancellation and now refuses it. It may still be confirmed. Please check the status in the history.';
export const CANCEL_EXPIRED =
  'This cancellation can no longer be sent. Nothing was sent. Cancel payment prepares a new one.';
// On the review of a cancellation that was prepared again (prepareEnded), of a payment or of a sale.
export const CANCEL_PREPARED_AGAIN =
  'This cancellation had to be prepared again. Nothing was sent. Check it and confirm again.';
// The prepared cancellation changed after its review (`prepare-changed` of @dfx.swiss/wallet, DFXswiss/packages#405):
// nothing was signed.
export const CANCEL_CHANGED =
  'This cancellation no longer matches what you confirmed. Nothing was sent. Cancel payment prepares a new one.';
export const CANCEL_CONFIRM = 'Cancel payment';
export const CANCEL_KEEP = 'Keep payment';
export const CANCEL_RETRY = 'Try again';
export const CANCEL_REFUND_LABEL = 'Refund to your wallet';
export const CANCEL_NEW_FEE_LABEL = 'New network fee';
// The fee of the payment it cancels, shown only when @dfx.swiss/wallet proved it on this device from the signed payment
// wallet-api sends with the prepared cancellation (`replaced`, SEC-276); wallet-api's own figure (`originalFee`) is never
// shown.
export const CANCEL_PAID_FEE_LABEL = 'Network fee paid so far';
// PaymentSpedUp where the page cannot request the live version (liveVersionOf, below): true, and it says what follows.
export const CANCEL_SPED_UP_HERE =
  'A faster version of this transaction takes its place. This payment cannot be cancelled here now.';

type Translate = (key: string, values?: Record<string, string | number>) => string;

// The parts of @dfx.swiss/wallet's BitcoinSubmitError this step needs: the payment it can submit again.
type SubmitFailure = {
  code: 'submit-unknown' | 'submit-refused';
  prepared: PreparedBitcoinCancel;
  signed: Parameters<BitcoinSend['submit']>[1];
  refusal?: { retryable?: boolean };
  // The confirmation the replacement was signed after (wallet-api transactionPasskeyConfirmation), of the passkey or of
  // an e-mail session's password: Try again sends the same one, so the same signed replacement is not confirmed twice.
  confirmation?: WalletSubmitConfirmation;
};

// The codes of wallet-api whose text already speaks of the cancellation (or of the payment's state); every other refusal
// of a submitted cancellation gets a text of its own, as the texts of a payment refusal would ask to send the payment
// again, which is sent and still unconfirmed.
const CANCEL_CODES = [
  'PaymentNotFound',
  'PaymentConfirmed',
  'PaymentNotBroadcast',
  'PaymentNotCancellable',
  'CancelPending',
  'PaymentHasDescendants',
  'CancelNotAffordable',
  'PaymentCancelled',
  // wallet-api#172: the payment was sped up meanwhile; the page's data names an older version.
  'PaymentSpedUp',
];

// The live version of the payment a refusal names (`replacedBy` of PaymentSpedUp, also on the refusal or cause the SDK
// attaches): the page's data is out of date, so the page reads wallet-api again and offers Cancel payment for the live
// version (its row's `currentTxid`, else this txid). With wallet-api's switch bitcoinSpeedUp on, the rows name the live
// version (`currentTxid`), so the next click requests it. With the switch off they do not, and only a wallet-api whose
// error filter passes `replacedBy` through names it (wallet-api develop does, since DFXswiss/wallet-api#204,
// wallet-exception.filter.ts; a wallet-api before #204 dropped it in `codedBody`): without it every click requests the
// payment's own txid and is refused again, so the page says
// that it cannot be cancelled here now (CANCEL_SPED_UP_HERE), only while the last config read said the switch is off.
// After a failed config read the switch may be on: the page says only what takes its place, and the reload the refusal
// starts names the live version when wallet-api's switch is on.
const TXID = /^[0-9a-fA-F]{64}$/;

export function liveVersionOf(error: unknown): string | undefined {
  const parts = error as {
    replacedBy?: unknown;
    refusal?: { replacedBy?: unknown };
    cause?: { replacedBy?: unknown };
  } | null;
  // Only a txid (64 hex characters) is taken: it is requested on the next click.
  const named = [parts, parts?.refusal, parts?.cause].find(
    (part) => typeof part?.replacedBy === 'string' && TXID.test(part.replacedBy),
  );
  return named?.replacedBy as string | undefined;
}

// `sale`: the payment pays a DFX sale, so the texts speak of the sale (passkey-sale.ts).
function refusedText(error: unknown, sale: boolean): string {
  const code = passkeyErrorCode(error);
  if (code !== undefined && CANCEL_CODES.includes(code)) return passkeyErrorMessage(error);
  if (passkeyRefusedAfterSent(error)) return CANCEL_REFUSED_AFTER_SENT;
  if (code === 'PrepareExpired' || code === 'PrepareNotFound') return sale ? SALE_CANCEL_EXPIRED : CANCEL_EXPIRED;
  return sale ? SALE_CANCEL_NOT_SENT : CANCEL_NOT_SENT;
}

// The refusals before the signature: the prepared cancellation can no longer be sent (the second time in a row,
// prepareEnded: wallet-api's answer or the device's), and the device's own (@dfx.swiss/wallet 2.0.0-beta.10,
// DFXswiss/packages#405) that it changed after its review, or that the app's check after the passkey ceremony refused it
// (the wallet was locked or another session opened). Nothing was signed. Their general texts speak of a payment and ask
// to start it again, which would be wrong here: the payment is sent and still waits, and Cancel payment prepares a new
// cancellation.
function refusalBeforeSignature(error: unknown, code: string | undefined, sale: boolean): string | undefined {
  if (prepareEnded(error)) return sale ? SALE_CANCEL_EXPIRED : CANCEL_EXPIRED;
  // Not a refusal of this device: wallet-api's answer on a cancellation that was submitted before.
  if (passkeyRefusedAfterSent(error)) return CANCEL_REFUSED_AFTER_SENT;
  if (code === 'prepare-changed') return sale ? SALE_CANCEL_CHANGED : CANCEL_CHANGED;
  if (code === 'sign-check-refused') return sale ? SALE_CANCEL_NOT_SENT : CANCEL_NOT_SENT;
  return undefined;
}

function submitFailure(error: unknown): SubmitFailure | undefined {
  const candidate = error as Partial<SubmitFailure> | null;
  return candidate &&
    (candidate.code === 'submit-unknown' || candidate.code === 'submit-refused') &&
    candidate.prepared &&
    candidate.signed
    ? (candidate as SubmitFailure)
    : undefined;
}

// A confirmed cancellation that could no longer be sent, and what ended it (endedNote).
type EndedCancel = { prepared: PreparedBitcoinCancel; note?: string };

type Step =
  | { status: 'preparing' }
  // `ended`: while the cancellation prepared again for it shows.
  | { status: 'review'; prepared: PreparedBitcoinCancel; paidFee?: bigint; ended?: EndedCancel }
  | { status: 'sending'; prepared: PreparedBitcoinCancel; paidFee?: bigint }
  | { status: 'submit-failed'; failure: SubmitFailure; message: string; retry: boolean }
  | { status: 'error'; message: string };

// The review step of Cancel payment, on @dfx.swiss/wallet's BitcoinSend.cancelPayment: wallet-api decides whether the
// payment can be cancelled and prepares the replacement with its fee; the SDK checks it on this device, this step shows
// the refund and the new fee, and the SDK signs and submits once the user confirms. The SDK releases the prepared
// cancellation when the user keeps the payment, leaves the page, or signing fails. A submit without an outcome keeps
// the signed replacement and submits that same one again (Try again), never a new one. The status afterwards is
// wallet-api's (the page reloads it).
export default function PasskeyCancelPayment({
  txid,
  send,
  sale,
  t,
  tx,
  onClose,
  onLeave,
  onSent,
  onRefused,
}: {
  txid: string;
  // The send of a passkey or of an e-mail session (wallet-client.ts WalletBitcoinSend): both confirm before they sign.
  send: BitcoinSend<WalletSubmitConfirmation>;
  // The payment pays a DFX sale (passkey-sale.ts): the review speaks of the sale, not of a payment.
  sale: boolean;
  t: Translate;
  // Glass design, where the review is a page of its own: what it shows of the payment, and Back while the cancellation
  // is being sent, which leaves the transaction.
  tx: ReviewedTx;
  onLeave: () => void;
  onClose: () => void;
  onSent: () => void;
  // wallet-api refused the cancellation for the payment's state (one of CANCEL_CODES, for example PaymentConfirmed):
  // the page reads wallet-api's answer again, so its status agrees with the refusal. `replacedBy`: the live version the
  // refusal names, which the next Cancel payment requests unless the answer read again names a newer one.
  onRefused: (replacedBy?: string) => void;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const [step, setStep] = useState<Step>({ status: 'preparing' });
  const heading = useRef<HTMLHeadingElement>(null);
  const sendRef = useRef(send);
  sendRef.current = send;
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;
  const onRefusedRef = useRef(onRefused);
  onRefusedRef.current = onRefused;
  // The answer to the SDK's confirm callback while the review is shown.
  const decision = useRef<((confirmed: boolean) => void) | undefined>(undefined);
  // Prepares the cancellation (again) while this step is open; set by the effect below.
  const prepareRef = useRef<(ended?: EndedCancel) => void>(() => undefined);

  function failed(error: unknown): void {
    const code = passkeyErrorCode(error);
    const live = liveVersionOf(error);
    const stale = (code !== undefined && CANCEL_CODES.includes(code)) || passkeyRefusedAfterSent(error);
    if (stale || live !== undefined) onRefusedRef.current(live);
    const failure = submitFailure(error);
    if (failure) {
      setStep({
        status: 'submit-failed',
        failure,
        message: failure.code === 'submit-unknown' ? CANCEL_MAY_BE_SENT : refusedText(error, sale),
        retry: failure.code === 'submit-unknown' || failure.refusal?.retryable === true,
      });
      return;
    }
    // PaymentSpedUp without a live version named while the last config read said the switch is off: the page cannot
    // request the live version (above), so the sentence says that the payment cannot be cancelled here now, not only
    // what takes its place. After a failed read the switch may be on: the reload names the live version then.
    const deadEnd = code === 'PaymentSpedUp' && live === undefined && speedUpReadAsOff();
    // Else the refusals before the signature (refusalBeforeSignature), else the general text.
    const refusal = refusalBeforeSignature(error, code, sale);
    setStep({ status: 'error', message: deadEnd ? CANCEL_SPED_UP_HERE : (refusal ?? passkeyErrorMessage(error)) });
  }

  useEffect(() => {
    let alive = true;
    // `ended`: the confirmed cancellation that could no longer be sent; its new one is shown for a new confirmation.
    const prepare = (ended?: EndedCancel): void => {
      let shown: PreparedBitcoinCancel | undefined;
      setStep({ status: 'preparing' });
      sendRef.current
        .cancelPayment(txid, async (prepared) => {
          // The device's own limit of the replacement's fee (checkCancelFee); a refusal here throws out of confirm, so
          // the SDK releases the prepared cancellation and nothing is shown or signed. The payment's fee is shown only
          // when the SDK proved it from the signed payment (`replaced`).
          checkCancelFee(prepared, await sendRef.current.fees());
          return new Promise<boolean>((resolve) => {
            if (!alive) return resolve(false);
            shown = prepared;
            decision.current = resolve;
            setStep({ status: 'review', prepared, paidFee: prepared.replaced?.fee, ended });
          });
        })
        .then(() => {
          if (alive) onSentRef.current();
        })
        .catch((error: unknown) => {
          // Keep payment or leaving the page declined it; the SDK released it.
          if (!alive || (error as { code?: string } | null)?.code === 'send-cancelled') return;
          // The confirmed cancellation can no longer be sent and nothing was sent: it is prepared again, once. When the
          // new one ends the same way, the failure is shown.
          if (shown !== undefined && ended === undefined && sendEnded(error)) {
            return prepare({ prepared: shown, note: endedNote(error) });
          }
          failed(error);
        });
    };
    prepareRef.current = (ended) => {
      if (alive) prepare(ended);
    };
    prepare();
    return () => {
      alive = false;
      // Leaving the page while the review is shown declines it: the SDK releases the prepared cancellation.
      decision.current?.(false);
      decision.current = undefined;
    };
  }, [txid]);

  useEffect(() => {
    heading.current?.focus();
  }, [step.status]);

  function answer(confirmed: boolean): void {
    const resolve = decision.current;
    decision.current = undefined;
    resolve?.(confirmed);
  }

  function confirm(prepared: PreparedBitcoinCancel, paidFee?: bigint): void {
    setStep({ status: 'sending', prepared, paidFee });
    answer(true);
  }

  function keep(): void {
    // Closed at once, so nothing can confirm it any more; the SDK releases it in the background.
    answer(false);
    onClose();
  }

  async function retry(failure: SubmitFailure): Promise<void> {
    setStep({ status: 'sending', prepared: failure.prepared });
    try {
      // A refused confirmation after a lost answer asks wallet-api for the outcome first (retryKeptPayment).
      await retryKeptPayment(sendRef.current, failure);
      onSentRef.current();
    } catch (error) {
      // wallet-api's final answer that the cancellation was never sent and no longer can be: it is prepared again.
      if (prepareEnded(error)) prepareRef.current({ prepared: failure.prepared, note: endedNote(error) });
      else failed(error);
    }
  }

  const button =
    'min-h-[44px] w-full rounded-lg px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
  const prepared = step.status === 'review' || step.status === 'sending' ? step.prepared : undefined;
  const paidFee = step.status === 'review' || step.status === 'sending' ? step.paidFee : undefined;

  const content = (
    <>
      {step.status === 'preparing' && (
        <p role="status" className="py-3 text-dfxGray-700">
          {t(CANCEL_PREPARING)}
        </p>
      )}
      {(step.status === 'error' || step.status === 'submit-failed') && (
        <>
          <p role="alert" className="py-3 text-dfxRed-150">
            {t(step.message)}
          </p>
          <div className={glass ? REVIEW_ACTIONS : 'grid gap-2'}>
            {step.status === 'submit-failed' && step.retry && (
              <button
                type="button"
                className={`${button} bg-dfxBlue-800 text-white`}
                onClick={() => void retry(step.failure)}
              >
                {t(CANCEL_RETRY)}
              </button>
            )}
            <button type="button" className={`${button} border border-dfxGray-500`} onClick={onClose}>
              {t('Close')}
            </button>
          </div>
        </>
      )}
      {prepared && (
        <>
          {step.status === 'review' && step.ended && (
            <p role="status" className="pt-3 text-dfxGray-800" data-testid="passkey-cancel-prepared-again">
              {[
                t(CANCEL_PREPARED_AGAIN),
                ...(step.ended.note ? [t(step.ended.note)] : []),
                ...(prepared.prepare.fee === step.ended.prepared.prepare.fee
                  ? []
                  : [
                      t(FEE_CHANGED_NOTE, {
                        from: formatBtc(step.ended.prepared.prepare.fee),
                        to: formatBtc(prepared.prepare.fee),
                      }),
                    ]),
              ].join(' ')}
            </p>
          )}
          <p className="py-3 text-dfxGray-800">
            {t(sale ? SALE_CANCEL_REVIEW_BODY : glass ? CANCEL_PAGE_BODY : CANCEL_REVIEW_BODY)}
          </p>
          <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300">
            {[
              [CANCEL_REFUND_LABEL, formatBtc(prepared.prepare.refund)],
              [CANCEL_NEW_FEE_LABEL, formatBtc(prepared.prepare.fee)],
              ...(paidFee === undefined ? [] : [[CANCEL_PAID_FEE_LABEL, formatBtc(paidFee.toString())]]),
            ].map(([label, value]) => (
              <div
                key={label}
                className="flex min-h-[52px] items-center justify-between gap-3 border-b border-white px-4 py-3 last:border-b-0"
              >
                <dt className="text-dfxGray-800">{t(label)}</dt>
                <dd className="text-right font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          {step.status === 'sending' ? (
            <p role="status" className="py-3 text-dfxGray-700">
              {t(CANCEL_SENDING)}
            </p>
          ) : (
            <div className={glass ? REVIEW_ACTIONS : 'mt-4 grid gap-2'}>
              <button
                type="button"
                className={`${button} ${glass ? 'bg-dfxRedBlue-400' : 'bg-dfxBlue-800'} text-white`}
                onClick={() => confirm(prepared, paidFee)}
              >
                {t(sale ? SALE_CANCEL : CANCEL_CONFIRM)}
              </button>
              <button type="button" className={`${button} border border-dfxGray-500`} onClick={keep}>
                {t(sale ? SALE_CANCEL_KEEP : CANCEL_KEEP)}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );

  if (glass) {
    return (
      <TxReviewPage
        id="passkey-cancel-title"
        testId="passkey-cancel-payment"
        title={t(sale ? SALE_CANCEL : CANCEL_CONFIRM)}
        heading={heading}
        tx={tx}
        onBack={step.status === 'sending' ? onLeave : keep}
      >
        {content}
      </TxReviewPage>
    );
  }
  return (
    <section
      className="mt-6 rounded-[16px] border border-dfxGray-500 p-4"
      aria-labelledby="passkey-cancel-title"
      data-testid="passkey-cancel-payment"
    >
      <h2 id="passkey-cancel-title" ref={heading} tabIndex={-1} className="text-[20px] font-bold focus:outline-none">
        {t(sale ? SALE_CANCEL_REVIEW_TITLE : CANCEL_REVIEW_TITLE)}
      </h2>
      {content}
    </section>
  );
}
