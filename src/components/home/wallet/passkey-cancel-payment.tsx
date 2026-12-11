import type { BitcoinSend, PreparedBitcoinCancel } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState } from 'react';
import { formatBtc } from './passkey-bitcoin';
import { passkeyErrorMessage } from './passkey-error-text';

export const CANCEL_REVIEW_TITLE = 'Cancel this payment?';
export const CANCEL_REVIEW_BODY =
  'The wallet sends a new transaction with a higher network fee that pays the amount back to your own wallet. Once it is confirmed, the payment cannot arrive any more. If the payment is confirmed first, it is not cancelled.';
export const CANCEL_PREPARING = 'Preparing the cancellation…';
export const CANCEL_SENDING = 'Sending the cancellation…';
export const CANCEL_SENT = 'The cancellation was sent. Its status is shown on this page.';
export const CANCEL_CONFIRM = 'Cancel payment';
export const CANCEL_KEEP = 'Keep payment';
export const CANCEL_BACK_TO_WALLET_LABEL = 'Back to your wallet';
export const CANCEL_NEW_FEE_LABEL = 'New network fee';
export const CANCEL_PAID_FEE_LABEL = 'Network fee paid so far';

type Translate = (key: string, values?: Record<string, string | number>) => string;

type Step =
  | { status: 'preparing' }
  | { status: 'review'; prepared: PreparedBitcoinCancel }
  | { status: 'sending'; prepared: PreparedBitcoinCancel }
  | { status: 'error'; message: string };

// The review step of Cancel payment: wallet-api decides whether the payment can be cancelled and prepares the
// replacement with its fee (`prepareCancel`, checked on this device by @dfx.swiss/wallet); this step shows the new fee
// and what comes back, signs on the device and submits. The status afterwards is wallet-api's (the page reloads it).
export default function PasskeyCancelPayment({
  txid,
  send,
  t,
  onClose,
  onSent,
}: {
  txid: string;
  send: BitcoinSend;
  t: Translate;
  onClose: () => void;
  onSent: () => void;
}): JSX.Element {
  const [step, setStep] = useState<Step>({ status: 'preparing' });
  const heading = useRef<HTMLHeadingElement>(null);
  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    let cancelled = false;
    sendRef.current
      .prepareCancel(txid)
      .then((prepared) => {
        if (cancelled) {
          void sendRef.current.cancel(prepared.prepare.prepareId).catch(() => undefined);
          return;
        }
        setStep({ status: 'review', prepared });
      })
      .catch((error: unknown) => {
        if (!cancelled) setStep({ status: 'error', message: passkeyErrorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [txid]);

  useEffect(() => {
    heading.current?.focus();
  }, [step.status]);

  async function keep(): Promise<void> {
    // The prepared replacement is released at once; it expires by itself if this fails.
    if (step.status === 'review') await send.cancel(step.prepared.prepare.prepareId).catch(() => undefined);
    onClose();
  }

  async function confirm(prepared: PreparedBitcoinCancel): Promise<void> {
    setStep({ status: 'sending', prepared });
    try {
      const signed = send.sign(prepared);
      await send.submit(prepared, signed);
      onSent();
    } catch (error) {
      setStep({ status: 'error', message: passkeyErrorMessage(error) });
    }
  }

  const button =
    'min-h-[44px] w-full rounded-lg px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

  return (
    <section
      className="mt-6 rounded-[16px] border border-dfxGray-500 p-4"
      aria-labelledby="passkey-cancel-title"
      data-testid="passkey-cancel-payment"
    >
      <h2 id="passkey-cancel-title" ref={heading} tabIndex={-1} className="text-[20px] font-bold focus:outline-none">
        {t(CANCEL_REVIEW_TITLE)}
      </h2>
      {step.status === 'preparing' && (
        <p role="status" className="py-3 text-dfxGray-700">
          {t(CANCEL_PREPARING)}
        </p>
      )}
      {step.status === 'error' && (
        <>
          <p role="alert" className="py-3 text-dfxRed-150">
            {t(step.message)}
          </p>
          <button type="button" className={`${button} border border-dfxGray-500`} onClick={onClose}>
            {t('Close')}
          </button>
        </>
      )}
      {(step.status === 'review' || step.status === 'sending') && (
        <>
          <p className="py-3 text-dfxGray-800">{t(CANCEL_REVIEW_BODY)}</p>
          <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300">
            {[
              [CANCEL_BACK_TO_WALLET_LABEL, formatBtc(step.prepared.prepare.refund)],
              [CANCEL_NEW_FEE_LABEL, formatBtc(step.prepared.prepare.fee)],
              [CANCEL_PAID_FEE_LABEL, formatBtc(step.prepared.prepare.originalFee)],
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
            <div className="mt-4 grid gap-2">
              <button
                type="button"
                className={`${button} bg-dfxBlue-800 text-white`}
                onClick={() => void confirm(step.prepared)}
              >
                {t(CANCEL_CONFIRM)}
              </button>
              <button type="button" className={`${button} border border-dfxGray-500`} onClick={() => void keep()}>
                {t(CANCEL_KEEP)}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
