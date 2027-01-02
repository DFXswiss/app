import type { WalletOpenCryptoPayMethod, WalletOpenCryptoPayPayment } from '@dfx.swiss/core';
import BigNumber from 'bignumber.js';
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { PASSKEY_ERROR_OPEN_CRYPTO_PAY_EXPIRED, PASSKEY_ERROR_OPEN_CRYPTO_PAY_METHOD } from './passkey-error-text';
import {
  forgetOpenCryptoPay,
  keepOpenCryptoPay,
  keepOpenCryptoPayOut,
  keptOpenCryptoPay,
  openCryptoPayOut,
  type OpenCryptoPayClient,
  type OpenCryptoPayStep,
} from './passkey-open-crypto-pay-send';
import { useLightningBack } from './passkey-send-back';
import {
  SPARK_LOOKUP_FAILED,
  SPARK_LOOKUP_FAILURE_TEXTS,
  SPARK_LOOKUP_LOOKING,
  SPARK_LOOKUP_OTHER,
  SPARK_LOOKUP_SLOW,
  SPARK_LOOKUP_SLOW_HINT,
  SPARK_LOOKUP_WAIT_MORE,
} from './passkey-spark-lookup';
import {
  SPARK_MERCHANT_PAID,
  SPARK_MERCHANT_VALID,
  sparkCountdown,
  sparkFiatText,
  sparkSecondsLeft,
} from './passkey-spark-merchant';
import { SparkPaymentHeadline, SparkPaymentRows, SparkPaymentTitle, SparkProgress } from './passkey-spark-payment';
import { PRIMARY, QUIET } from './passkey-spark-receive';
import {
  AMOUNT_CHANGED_NOTE,
  endedNote,
  FEE_CHANGED_NOTE,
  paymentAlreadyOut,
  paymentFailure,
  PREPARED_AGAIN,
  prepareEnded,
  sendEnded,
  sendFailureText,
  submitFailureCode,
} from './passkey-submit';
import { DangerNotice, paymentErrorText, SEND_ON_CHAIN, SEND_ON_CHAIN_HINT, type SendReview } from './passkey-transfer';

// OpenCryptoPay (wallet-api feature `openCryptoPay`): one payment link, every way to pay it that the link offers and
// this wallet serves. wallet-api reads the link and asks its provider; this view shows the payment wallet-api answers
// (merchant, amount, how long the offer holds), lets the user choose a method and shows how the payment ends. It reads
// no link, converts no amount and asks no other service. Lightning goes on with the Lightning send of the wallet and
// its own check of the invoice (`lightning`); Bitcoin on-chain is checked, confirmed and signed as every Bitcoin payment
// of the wallet (passkey-open-crypto-pay-send.ts), and the provider broadcasts it.

export const OPEN_CRYPTO_PAY_FEATURE = 'openCryptoPay';

export const OCP_CHOOSE = 'How do you want to pay?';
export const OCP_SELECTING = 'Getting the payment details…';
export const OCP_AMOUNT_CHANGED = 'The amount has changed. Please check it before you pay.';
export const OCP_NETWORK_OFF = 'Not available in this wallet right now';
export const OCP_PROVIDER_OFF = 'Not available from the merchant right now';
export const OCP_NEW_OFFER = 'Get a new offer';
export const OCP_OTHER_METHOD = 'Choose another way to pay';
export const OCP_SENDING = 'Your payment is being sent…';
export const OCP_SENDING_HINT = 'Please do not pay again. You can leave this page; the payment goes on.';
// While the state of a payment is read that was confirmed before: whether it was sent is not known until it is read.
export const OCP_READING = 'Checking the state of your payment…';
export const OCP_READING_HINT = 'Its outcome is not known yet. Please do not pay again before it is shown here.';
export const OCP_UNKNOWN = 'It is not clear yet whether the merchant took your payment. Do not pay again.';
export const OCP_RECOVER_FROM = 'If this does not clear up, you can take your bitcoin back from {{time}}.';
export const OCP_RECOVER_HINT =
  'You can take your bitcoin back to your own wallet. If the payment reaches the network first, it stays paid.';
export const OCP_RECOVER = 'Take the bitcoin back';
export const OCP_RECOVER_REVIEW = 'Your bitcoin goes back to an address of your own wallet.';
export const OCP_RECOVERING = 'Your bitcoin is on its way back to your wallet…';
export const OCP_RECOVERED = 'Your bitcoin is back in your wallet. The merchant was not paid.';
// The button of the transaction page (passkey-tx-detail.tsx) that opens the payment of a transaction again.
export const OCP_REOPEN = 'Show the state of this payment';
export const OCP_REJECTED = 'The merchant did not accept this payment';
export const OCP_REJECTED_HINT = 'Nothing left your wallet, so you can pay again.';

// wallet-api's codes of a payment that ended before anything was signed (`errorCode`). The codes the Lightning lookup
// answers too have its sentences; a code wallet-api adds later shows the general one.
export const OCP_FAILURE_TEXTS: Readonly<Record<string, string>> = {
  unreachable: SPARK_LOOKUP_FAILURE_TEXTS.unreachable,
  malformedAnswer: SPARK_LOOKUP_FAILURE_TEXTS.malformedAnswer,
  nothingToPay: SPARK_LOOKUP_FAILURE_TEXTS.nothingToPay,
  refused: SPARK_LOOKUP_FAILURE_TEXTS.refused,
  expired: PASSKEY_ERROR_OPEN_CRYPTO_PAY_EXPIRED,
  alreadyPaid: 'This payment link has already been paid. Nothing was paid now.',
  noMethod: 'This payment link offers no way to pay that this wallet supports. Nothing was paid.',
  amountMismatch: 'The payment details do not match the offer you saw. Nothing was paid.',
  // A new offer of the link then names the new amount, which is confirmed again (OCP_AMOUNT_CHANGED).
  amountChanged: SPARK_LOOKUP_FAILURE_TEXTS.amountChanged,
};
// The codes after which a new offer of the same link cannot help.
export const OCP_FINAL_CODES: readonly string[] = ['alreadyPaid', 'nothingToPay', 'noMethod'];

export function openCryptoPayFailureText(code: string | null): string {
  return code !== null && Object.prototype.hasOwnProperty.call(OCP_FAILURE_TEXTS, code)
    ? OCP_FAILURE_TEXTS[code]
    : SPARK_LOOKUP_OTHER;
}

// How long one read waits at wallet-api, how many reads one waiting step gets before the view says that it takes long,
// and the pause after a read of a payment on its way that failed (no connection, or wallet-api refused it). An answer has
// no pause: wallet-api holds the read while the payment is on its way, and the next one starts at once.
export const OCP_WAIT_SECONDS = 20;
export const OCP_ROUNDS = 6;
export const OCP_RETRY_MS = 1_000;

// The methods this wallet knows how to pay. A family wallet-api adds later is not shown.
const FAMILY_LABELS: Readonly<Record<string, string>> = { spark: 'Lightning', bitcoin: SEND_ON_CHAIN };

export function openCryptoPayMethods(payment: WalletOpenCryptoPayPayment): WalletOpenCryptoPayMethod[] {
  return payment.methods.filter(({ family }) => Object.prototype.hasOwnProperty.call(FAMILY_LABELS, family));
}

/** The amount of a method, from the smallest unit wallet-api names it in; bitcoin in sats, as everywhere on this page. */
export function openCryptoPayAmount({ amount, decimals, symbol }: WalletOpenCryptoPayMethod, sats: string): string {
  return symbol === 'BTC' ? `${amount} ${sats}` : `${new BigNumber(amount).shiftedBy(-decimals).toFixed()} ${symbol}`;
}

// The Lightning send of a payment: the lookup wallet-api made for it, and the way to a new offer when it ran out.
export interface OpenCryptoPayLookup {
  id: string;
  onRenew: () => void;
}

// The review the user confirmed before its prepared payment could no longer be sent, and what ended it (endedNote).
type EndedReview = { review: SendReview; note?: string };

type View =
  | { step: 'working'; text: string; nothingSent: boolean }
  | { step: 'slow' }
  // Nothing of the step that failed was handed in.
  | { step: 'error'; text: string; other: boolean }
  // The transaction is or may be out although wallet-api refused it (paymentAlreadyOut): only its sentence, and nothing
  // that could pay a second time.
  | { step: 'out'; text: string }
  // What the status of the payment says.
  | { step: 'payment' }
  // `ended`: this payment was prepared again in the place of a confirmed one.
  | { step: 'review'; of: OpenCryptoPayStep; review: SendReview; ended?: EndedReview }
  // A signed transaction whose submit failed and may be handed in again, only as it is. `review` is what it pays,
  // absent when it was prepared again already.
  | { step: 'unsent'; of: OpenCryptoPayStep; failure: unknown; text: string; review?: SendReview };

const WAITING: readonly string[] = ['resolving', 'selecting'];
const PAID: readonly string[] = ['accepted', 'confirmed'];
// The states that say by themselves how a payment stands whose transaction is or may be out.
const OUT_KNOWN: readonly string[] = ['submitted', ...PAID, 'rejected', 'recovered'];
// The ends after which the same code may be paid anew.
const PAYABLE_AGAIN: readonly string[] = ['failed', 'expired', 'rejected', 'recovered'];

// A payment opened from its transaction (after a reload the text of its link is gone): its id at wallet-api, and whether
// a transaction that takes its coins back is on its way.
export interface OpenCryptoPayReopened {
  id: string;
  recovering: boolean;
}

// What the view shows: the payment of a link, or one that was sent before.
type OpenCryptoPayTarget =
  | {
      // The text that was scanned, pasted or typed, as wallet-api's destination check took it.
      input: string;
      // The link as the device read it from that text.
      receiver: string;
      reopened?: undefined;
    }
  | { input?: undefined; receiver?: undefined; reopened: OpenCryptoPayReopened };

type OpenCryptoPayProps = OpenCryptoPayTarget & {
  client: OpenCryptoPayClient;
  // The Lightning send of the wallet; absent while Lightning is off, whose method is then not offered.
  lightning?: (lookup: OpenCryptoPayLookup, back: () => void) => ReactNode;
  // A transaction was signed: the balance and the history of the wallet change.
  onSent: () => void;
  onBack: () => void;
  onDone: () => void;
};

// The frame of every step but the Lightning send, which has its own Back.
function Step({ testId, onBack, children }: { testId: string; onBack: () => void; children: ReactNode }): JSX.Element {
  useLightningBack(onBack);
  return (
    <div className="grid gap-3" data-testid={testId}>
      {children}
    </div>
  );
}

function Note({ text, testId }: { text: string; testId?: string }): JSX.Element {
  return (
    <p role="status" className="rounded-[16px] bg-[#fcf6e1] p-3 text-sm text-dfxBlue-800" data-testid={testId}>
      {text}
    </p>
  );
}

export default function PasskeyOpenCryptoPay({
  input,
  receiver,
  reopened,
  client,
  lightning,
  onSent,
  onBack,
  onDone,
}: OpenCryptoPayProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const [payment, setPayment] = useState<WalletOpenCryptoPayPayment>();
  // Whether a payment may have been handed over: one opened from its transaction, one confirmed in this tab that has not
  // ended, or one wallet-api named as submitted. Only without any of them the view may say that nothing has been sent.
  const maybeSent = (): boolean =>
    input === undefined || keptOpenCryptoPay(input) !== undefined || payment?.status === 'submitted';
  const lookingText = (): string => (maybeSent() ? OCP_READING : SPARK_LOOKUP_LOOKING);
  const [view, setView] = useState<View>(() => ({
    step: 'working',
    text: lookingText(),
    nothingSent: !maybeSent(),
  }));
  // The coins are being taken back: a second recovery is not offered while the payment has not ended.
  const [recovering, setRecovering] = useState(reopened?.recovering === true);
  // Only the newest step changes the view; a view that is gone changes nothing.
  const generation = useRef(0);
  const decideRef = useRef<((yes: boolean) => void) | undefined>(undefined);
  const decide = (yes: boolean): void => {
    const answer = decideRef.current;
    decideRef.current = undefined;
    answer?.(yes);
  };
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // One step of wallet-api, followed until the payment waits for the user or has ended.
  async function run(text: string, begin: () => Promise<WalletOpenCryptoPayPayment>): Promise<void> {
    const own = ++generation.current;
    decide(false);
    setView({ step: 'working', text, nothingSent: !maybeSent() });
    try {
      let next = await begin();
      for (let round = 0; own === generation.current && WAITING.includes(next.status); round += 1) {
        setPayment(next);
        if (round === OCP_ROUNDS) {
          setView({ step: 'slow' });
          return;
        }
        next = await client.read(next.id, OCP_WAIT_SECONDS);
      }
      if (own !== generation.current) return;
      setPayment(next);
      const out = openCryptoPayOut(next.id);
      if (out !== undefined && !OUT_KNOWN.includes(next.status)) {
        setView({ step: 'out', text: out });
        return;
      }
      if (input !== undefined && PAYABLE_AGAIN.includes(next.status)) forgetOpenCryptoPay(input);
      // A payment opened again is only shown: a new one starts from its link.
      if (input !== undefined && next.status === 'ready' && next.bitcoin) await pay(next, 'pay');
      else setView({ step: 'payment' });
    } catch (caught) {
      if (own === generation.current) setView({ step: 'error', text: paymentErrorText(caught), other: false });
    }
  }

  // A payment on Bitcoin, or its recovery: `work` ends once the signed transaction was handed in. `confirmed` is the
  // review the user confirmed (none once the payment was prepared again), and `mayPrepareAgain` tells the failures after
  // which the same payment is prepared again for a new confirmation.
  async function settle(
    of: WalletOpenCryptoPayPayment,
    step: OpenCryptoPayStep,
    work: () => Promise<void>,
    confirmed: () => SendReview | undefined,
    mayPrepareAgain: (error: unknown) => boolean,
  ) {
    const own = ++generation.current;
    try {
      await work();
      onSent();
      if (own !== generation.current) return;
      if (step === 'recover') setRecovering(true);
      setPayment({ ...of, status: 'submitted' });
      setView({ step: 'payment' });
    } catch (caught) {
      const text = sendFailureText(caught);
      const signed = submitFailureCode(caught) !== undefined;
      // A recovery spends the coins of its payment, so a second one cannot pay twice; a second payment can.
      const out = step === 'pay' && paymentAlreadyOut(caught);
      // Kept also when the view is gone: the same link then shows this payment, and pays no second one.
      if (out && input !== undefined) keepOpenCryptoPayOut(input, of.id, text);
      // The answer may be lost although wallet-api has the transaction: the account answer says so at once.
      if (signed) onSent();
      if (own !== generation.current) return;
      const review = confirmed();
      const again = review !== undefined && mayPrepareAgain(caught);
      const resubmit = signed && paymentFailure(caught).retry;
      if (!out && !again && !resubmit) {
        setView({ step: 'error', text, other: step === 'pay' });
        return;
      }
      // The status of the payment is the truth about it: only while wallet-api still waits for a transaction it is
      // handed in or prepared again.
      const current = step === 'pay' ? await client.read(of.id, 0).catch(() => undefined) : undefined;
      if (own !== generation.current) return;
      if (out) {
        if (current && OUT_KNOWN.includes(current.status)) {
          setPayment(current);
          setView({ step: 'payment' });
        } else {
          setView({ step: 'out', text });
        }
      } else if (current && current.status !== 'ready') {
        setPayment(current);
        setView({ step: 'payment' });
      } else if (again) {
        await pay(current ?? of, step, { review, note: endedNote(caught) });
      } else {
        setView({ step: 'unsent', of: step, failure: caught, text, review });
      }
    }
  }

  const sending = (step: OpenCryptoPayStep): void =>
    setView({ step: 'working', text: step === 'recover' ? OCP_RECOVERING : OCP_SENDING, nothingSent: false });

  // `ended`: a confirmed payment that could no longer be sent, so that nothing was sent (sendEnded). The same payment is
  // prepared again once and its new review is confirmed anew; when that one ends the same way, the failure is shown.
  function pay(of: WalletOpenCryptoPayPayment, step: OpenCryptoPayStep, ended?: EndedReview): Promise<void> {
    setView({ step: 'working', text: 'Preparing the payment…', nothingSent: !maybeSent() });
    let confirmed: SendReview | undefined;
    const work = () => {
      const own = generation.current;
      return client.send(
        of,
        step,
        (review) =>
          new Promise<boolean>((resolve) => {
            if (own !== generation.current) {
              resolve(false);
              return;
            }
            decideRef.current = (yes) => {
              if (yes) {
                confirmed = review;
                if (input !== undefined) keepOpenCryptoPay(input, of.id);
                sending(step);
              }
              resolve(yes);
            };
            setView({ step: 'review', of: step, review, ended });
          }),
      );
    };
    return settle(of, step, work, () => (ended ? undefined : confirmed), sendEnded);
  }

  function reload(): void {
    const id = payment?.id ?? (input === undefined ? reopened?.id : keptOpenCryptoPay(input));
    void run(lookingText(), () => (id === undefined ? client.create(input as string) : client.read(id, 0)));
  }

  useEffect(() => {
    reload();
    return () => {
      generation.current += 1;
      decide(false);
    };
  }, []);

  // The read of a payment on its way that wallet-api holds now. It cannot be called back, so a view that follows the
  // payment again (after the review of a recovery) takes its answer instead of starting a second one beside it.
  const held = useRef<{ id: string; answer: Promise<WalletOpenCryptoPayPayment | undefined> } | undefined>(undefined);
  function heldRead(id: string): Promise<WalletOpenCryptoPayPayment | undefined> {
    if (held.current?.id !== id) {
      const answer = client
        .read(id, OCP_WAIT_SECONDS)
        .catch(() => undefined)
        .finally(() => (held.current = undefined));
      held.current = { id, answer };
    }
    return held.current.answer;
  }

  // A payment on its way is read until it ends, one held read after the other without a gap: wallet-api answers a read
  // at once when the payment has moved on since the last one. Only a failed read waits before the next (OCP_RETRY_MS).
  const onItsWay = view.step === 'payment' && payment?.status === 'submitted' ? payment.id : undefined;
  useEffect(() => {
    if (onItsWay === undefined) return undefined;
    let current = true;
    const follow = async (): Promise<void> => {
      while (current) {
        const next = await heldRead(onItsWay);
        if (!current) return;
        if (next === undefined) {
          await new Promise((resolve) => setTimeout(resolve, OCP_RETRY_MS));
          continue;
        }
        setPayment(next);
        if (next.status !== 'submitted') return;
      }
    };
    void follow();
    return () => {
      current = false;
    };
  }, [onItsWay]);

  const leave = (): void => {
    generation.current += 1;
    decide(false);
    onBack();
  };
  const back = (
    <button type="button" className={QUIET} onClick={leave}>
      {t('Back')}
    </button>
  );
  const done = (
    <button type="button" className={PRIMARY} onClick={onDone}>
      {t('Done')}
    </button>
  );
  // What wallet-api says of the merchant and the amount, on every step once it is known.
  const merchant = payment?.merchant?.displayName ?? payment?.merchant?.recipientName ?? payment?.description ?? null;
  const requested = payment?.requested;
  const fiat = requested
    ? sparkFiatText({ asset: requested.currency, amount: Number(requested.amount) }, locale)
    : null;
  // A fact wallet-api has not named yet keeps its place; one the read link does not have is left out.
  const pending = payment === undefined || payment.status === 'resolving';
  const head = (
    <div className="grid gap-1 pt-2 text-center">
      {merchant === null && !pending ? null : <SparkPaymentTitle text={merchant} />}
      <SparkPaymentHeadline text={fiat ?? (pending ? null : undefined)} />
    </div>
  );
  const sats = (value: number | string): string => `${value} ${t('sats')}`;
  const renew = (id: string): void => void run(SPARK_LOOKUP_LOOKING, () => client.renew(id));
  // Only for the payment of a link: one opened from its transaction is paid anew by reading its code again.
  const newOffer = (of: WalletOpenCryptoPayPayment, text = OCP_NEW_OFFER, style = PRIMARY): JSX.Element | null =>
    reopened ? null : (
      <button type="button" className={style} onClick={() => renew(of.id)}>
        {t(text)}
      </button>
    );

  if (view.step === 'working' || payment === undefined) {
    if (view.step === 'error') {
      return (
        <Step testId="passkey-ocp-error" onBack={leave}>
          <DangerNotice title={t(SPARK_LOOKUP_FAILED)} hint={t(view.text)} />
          <button type="button" className={PRIMARY} onClick={reload}>
            {t('Try again')}
          </button>
          {back}
        </Step>
      );
    }
    // Without a payment the only other step is the first request.
    const work = view as Extract<View, { step: 'working' }>;
    return (
      <Step testId="passkey-ocp-working" onBack={leave}>
        {head}
        {receiver === undefined ? null : <SparkPaymentRows rows={[[t('To'), receiver]]} />}
        <SparkProgress text={work.text} testId="passkey-ocp-progress" nothingSent={work.nothingSent} />
        {work.text === OCP_READING ? (
          <p className="text-sm leading-[1.43] text-dfxGray-800">{t(OCP_READING_HINT)}</p>
        ) : null}
        {back}
      </Step>
    );
  }

  if (view.step === 'slow') {
    return (
      <Step testId="passkey-ocp-slow" onBack={leave}>
        <DangerNotice title={t(SPARK_LOOKUP_SLOW)} hint={t(SPARK_LOOKUP_SLOW_HINT)} />
        <button type="button" className={PRIMARY} onClick={reload}>
          {t(SPARK_LOOKUP_WAIT_MORE)}
        </button>
        {back}
      </Step>
    );
  }

  if (view.step === 'error') {
    return (
      <Step testId="passkey-ocp-error" onBack={leave}>
        {head}
        <DangerNotice title={t('The payment could not be completed')} hint={t(view.text)} />
        <button type="button" className={PRIMARY} onClick={reload}>
          {t('Try again')}
        </button>
        {view.other ? newOffer(payment, OCP_OTHER_METHOD, QUIET) : null}
        {back}
      </Step>
    );
  }

  if (view.step === 'out') {
    return (
      <Step testId="passkey-ocp-out" onBack={leave}>
        {head}
        <DangerNotice title={t(view.text)} />
        {back}
      </Step>
    );
  }

  if (view.step === 'unsent') {
    const { of, failure, review } = view;
    return (
      <Step testId="passkey-ocp-unsent" onBack={leave}>
        {head}
        <DangerNotice title={t(view.text)} hint={t('Try again submits this same payment again.')} />
        <button
          type="button"
          className={PRIMARY}
          onClick={() => {
            sending(of);
            // Never again for a refusal of the node here: it may have had the transaction before (sendEnded).
            void settle(
              payment,
              of,
              () => client.resubmit(payment, of, failure),
              () => review,
              prepareEnded,
            );
          }}
        >
          {t('Try again')}
        </button>
        {back}
      </Step>
    );
  }

  const expiresAt = payment.quote?.expiresAt;
  const left = expiresAt === undefined ? undefined : sparkSecondsLeft(expiresAt, now);
  const expired = left === 0;
  const validity =
    left === undefined ? null : expired ? (
      <DangerNotice title={t(PASSKEY_ERROR_OPEN_CRYPTO_PAY_EXPIRED)} testId="passkey-ocp-expired" />
    ) : (
      <p
        role="timer"
        aria-live="off"
        className="text-center text-sm font-semibold tabular-nums text-dfxBlue-800"
        data-testid="passkey-ocp-countdown"
      >
        {t(SPARK_MERCHANT_VALID, { time: sparkCountdown(left) })}
      </p>
    );
  const changed = payment.amountChanged ? <Note text={t(OCP_AMOUNT_CHANGED)} testId="passkey-ocp-changed" /> : null;

  if (view.step === 'review') {
    const { of, review, ended } = view;
    const recovery = of === 'recover';
    const over = expired && !recovery;
    const total = new BigNumber(review.amount).plus(review.fee).toFixed();
    const moved = (note: string, from: number | string, to: number | string): string[] =>
      String(from) === String(to) ? [] : [t(note, { from: sats(from), to: sats(to) })];
    const again = ended && [
      t(PREPARED_AGAIN),
      ...(ended.note === undefined ? [] : [t(ended.note)]),
      ...moved(AMOUNT_CHANGED_NOTE, ended.review.amount, review.amount),
      ...moved(FEE_CHANGED_NOTE, ended.review.fee, review.fee),
    ];
    return (
      <Step testId="passkey-ocp-review" onBack={leave}>
        {again ? <Note text={again.join(' ')} testId="passkey-ocp-prepared-again" /> : null}
        {recovery ? <Note text={t(OCP_RECOVER_REVIEW)} /> : changed}
        {recovery ? null : head}
        <SparkPaymentRows
          rows={[
            [t('Amount'), sats(review.amount)],
            [t('Network fee'), sats(review.fee)],
            [t('Total'), sats(total)],
            [t('To'), review.destination],
          ]}
        />
        {recovery ? null : (
          <>
            {validity}
            <p className="text-sm leading-[1.43] text-dfxGray-800">{t(SEND_ON_CHAIN_HINT)}</p>
          </>
        )}
        {over ? (
          newOffer(payment)
        ) : (
          <button type="button" className={PRIMARY} onClick={() => decide(true)}>
            {t('Confirm and send')}
          </button>
        )}
        {back}
      </Step>
    );
  }

  if (payment.status === 'ready' && payment.lightning && lightning) {
    return <>{lightning({ id: payment.lightning.lookupId, onRenew: () => renew(payment.id) }, leave)}</>;
  }

  const methods = openCryptoPayMethods(payment);
  if (payment.status === 'offered' && methods.length > 0) {
    return (
      <Step testId="passkey-ocp-offer" onBack={leave}>
        {changed}
        {head}
        {validity}
        <h3 className="pt-2 text-base font-semibold text-dfxBlue-800">{t(OCP_CHOOSE)}</h3>
        <ul className="grid gap-2">
          {methods.map((method) => {
            const off = method.family === 'spark' && !lightning;
            const reason =
              off || method.reason === 'networkOff' ? OCP_NETWORK_OFF : method.available ? undefined : OCP_PROVIDER_OFF;
            return (
              <li key={method.id}>
                <button
                  type="button"
                  className="grid min-h-[56px] w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 rounded-[16px] border border-dfxGray-500 bg-white px-4 py-2 text-left text-base text-dfxBlue-800 disabled:bg-dfxGray-300 disabled:text-dfxGray-800"
                  disabled={reason !== undefined || expired}
                  data-testid="passkey-ocp-method"
                  onClick={() => void run(OCP_SELECTING, () => client.select(payment.id, method.id))}
                >
                  <span className="font-semibold">{t(FAMILY_LABELS[method.family])}</span>
                  <span className="text-right tabular-nums">{openCryptoPayAmount(method, t('sats'))}</span>
                  {reason === undefined ? null : <span className="col-span-2 text-sm">{t(reason)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        {expired ? newOffer(payment) : null}
        {back}
      </Step>
    );
  }

  if (payment.status === 'submitted') {
    const { outcomeUnknown = false, recoverableAt = null, txid = null } = payment.bitcoin ?? {};
    const from = outcomeUnknown && !recovering && recoverableAt !== null ? Date.parse(recoverableAt) : NaN;
    return (
      <Step testId="passkey-ocp-sending" onBack={leave}>
        {head}
        {txid === null ? null : <SparkPaymentRows rows={[[t('Transaction ID'), txid]]} />}
        <SparkProgress
          text={recovering ? OCP_RECOVERING : OCP_SENDING}
          testId="passkey-ocp-progress"
          nothingSent={false}
        />
        {outcomeUnknown && !recovering ? (
          <Note text={t(OCP_UNKNOWN)} testId="passkey-ocp-unknown" />
        ) : (
          <p className="text-sm leading-[1.43] text-dfxGray-800">{t(OCP_SENDING_HINT)}</p>
        )}
        {from > now ? (
          <p className="text-sm leading-[1.43] text-dfxGray-800">
            {t(OCP_RECOVER_FROM, { time: new Date(from).toLocaleString(locale) })}
          </p>
        ) : null}
        {from <= now ? (
          <>
            <p className="text-sm leading-[1.43] text-dfxGray-800">{t(OCP_RECOVER_HINT)}</p>
            <button type="button" className={QUIET} onClick={() => void pay(payment, 'recover')}>
              {t(OCP_RECOVER)}
            </button>
          </>
        ) : null}
        {done}
      </Step>
    );
  }

  if (PAID.includes(payment.status) || payment.status === 'recovered') {
    const paid = payment.status !== 'recovered';
    const txid = payment.bitcoin?.txid;
    const text = paid ? (merchant === null ? 'Payment sent' : SPARK_MERCHANT_PAID) : OCP_RECOVERED;
    return (
      <Step testId={paid ? 'passkey-ocp-paid' : 'passkey-ocp-recovered'} onBack={leave}>
        {head}
        {txid ? <SparkPaymentRows rows={[[t('Transaction ID'), txid]]} /> : null}
        <p role="status" className="py-3 text-center text-base font-semibold text-dfxBlue-800">
          {t(text, { merchant: merchant ?? '' })}
        </p>
        {done}
      </Step>
    );
  }

  if (payment.status === 'rejected') {
    return (
      <Step testId="passkey-ocp-rejected" onBack={leave}>
        {head}
        <DangerNotice title={t(OCP_REJECTED)} hint={t(OCP_REJECTED_HINT)} />
        {newOffer(payment)}
        {back}
      </Step>
    );
  }

  // It ended before anything was signed, or it is ready on a method this wallet cannot pay (any more).
  const code = payment.status === 'expired' ? 'expired' : payment.status === 'offered' ? 'noMethod' : payment.errorCode;
  const unpayable = payment.status === 'ready';
  return (
    <Step testId="passkey-ocp-failed" onBack={leave}>
      {head}
      <DangerNotice
        title={t(SPARK_LOOKUP_FAILED)}
        hint={t(unpayable ? PASSKEY_ERROR_OPEN_CRYPTO_PAY_METHOD : openCryptoPayFailureText(code))}
      />
      {code !== null && OCP_FINAL_CODES.includes(code) ? null : newOffer(payment)}
      {back}
    </Step>
  );
}
