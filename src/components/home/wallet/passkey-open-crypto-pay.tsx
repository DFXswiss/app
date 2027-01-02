import type { WalletOpenCryptoPayMethod, WalletOpenCryptoPayPayment } from '@dfx.swiss/core';
import BigNumber from 'bignumber.js';
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  PASSKEY_ERROR_NOT_SENT,
  PASSKEY_ERROR_OPEN_CRYPTO_PAY_EXPIRED,
  PASSKEY_ERROR_OPEN_CRYPTO_PAY_METHOD,
  PASSKEY_ERROR_PAYMENT_MISMATCH,
  passkeyErrorCode,
} from './passkey-error-text';
import { liveReadRefused, liveRetryDelay, useLiveVersion } from './passkey-live';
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
  confirmationRefused,
  endedNote,
  FEE_CHANGED_NOTE,
  PAYMENT_MAY_HAVE_BEEN_SENT,
  PAYMENT_RESUBMIT_HINT,
  paymentAlreadyOut,
  paymentFailure,
  paymentRefusal,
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
// A read of a payment that is shown failed. It is repeated until it is answered; the button reads the state at once.
export const OCP_UNREAD =
  'The latest state of your payment could not be loaded. Try again only loads it and does not pay again.';
export const OCP_RECOVER_FROM = 'If this does not clear up, you can take your bitcoin back from {{time}}.';
export const OCP_RECOVER_HINT =
  'You can take your bitcoin back to your own wallet. If the payment reaches the network first, it stays paid.';
export const OCP_RECOVER = 'Take the bitcoin back';
export const OCP_RECOVER_REVIEW = 'Your bitcoin goes back to an address of your own wallet.';
export const OCP_RECOVERING = 'Your bitcoin is on its way back to your wallet…';
// A payment the merchant accepted whose transaction the network does not have: wallet-api allows to take it back.
export const OCP_ACCEPTED_MISSING = 'The merchant accepted your payment, but it has not reached the Bitcoin network.';
export const OCP_RECOVER_FAILED = 'Your bitcoin could not be taken back';
export const OCP_RECOVER_NOT_SENT = 'Nothing was sent. Please try again.';
export const OCP_RECOVER_UNKNOWN = 'It is not clear yet whether your bitcoin is being taken back.';
export const OCP_RECOVER_AGAIN = 'Try again checks this and, if it is needed, submits the same transaction again.';
export const OCP_RECOVER_HISTORY =
  'The history shows whether your bitcoin is on its way back. Check it before you pay again.';
export const OCP_RECOVER_UNVERIFIED =
  'The transaction that takes your bitcoin back could not be verified on this device. Nothing was signed.';
export const OCP_FEE_UNKNOWN = 'The network fee cannot be determined right now. Nothing was signed. Please try again.';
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

// The refusals of this device before it signs, by the code of the package. Their general texts speak of an amount and a
// fee rate the user entered or of a cancellation, and this view has none of them.
const DEVICE_REFUSALS: Readonly<Record<OpenCryptoPayStep, Readonly<Record<string, string>>>> = {
  pay: { 'invalid-amount': PASSKEY_ERROR_PAYMENT_MISMATCH, 'invalid-fee-rate': OCP_FEE_UNKNOWN },
  recover: {
    'cancel-mismatch': OCP_RECOVER_UNVERIFIED,
    'open-crypto-pay-mismatch': OCP_RECOVER_UNVERIFIED,
    'invalid-amount': OCP_RECOVER_UNVERIFIED,
    'invalid-fee-rate': OCP_FEE_UNKNOWN,
  },
};

/** What a step that was not signed says: wallet-api's sentence when it sent one, else the device's reason. */
export function openCryptoPayRefusalText(error: unknown, step: OpenCryptoPayStep): string {
  const code = paymentRefusal(error) ? undefined : passkeyErrorCode(error);
  const texts = DEVICE_REFUSALS[step];
  return code !== undefined && Object.prototype.hasOwnProperty.call(texts, code)
    ? texts[code]
    : paymentErrorText(error);
}

// How long one read waits at wallet-api, and how many reads one waiting step gets before the view says that it takes long.
export const OCP_WAIT_SECONDS = 20;
export const OCP_ROUNDS = 6;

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
  | { step: 'error'; text: string; of?: OpenCryptoPayStep }
  // The transaction is or may be out although wallet-api refused it (paymentAlreadyOut): only its sentence, and nothing
  // that could pay a second time.
  | { step: 'out'; text: string }
  // What the status of the payment says.
  | { step: 'payment' }
  // `ended`: this payment was prepared again in the place of a confirmed one.
  | { step: 'review'; of: OpenCryptoPayStep; review: SendReview; ended?: EndedReview }
  // A signed transaction whose submit failed and may be handed in again, only as it is. `review` is what it pays,
  // absent when it was prepared again already. `unlisted`: wallet-api takes it no more, and its answer does not say
  // whether it has it.
  | { step: 'unsent'; of: OpenCryptoPayStep; failure: unknown; text: string; review?: SendReview; unlisted: boolean };

const WAITING: readonly string[] = ['resolving', 'selecting'];
const PAID: readonly string[] = ['accepted', 'confirmed'];
// The states that say by themselves how a payment stands whose transaction is or may be out.
const OUT_KNOWN: readonly string[] = ['submitted', ...PAID, 'rejected', 'recovered'];
// The ends after which the same code may be paid anew.
const PAYABLE_AGAIN: readonly string[] = ['failed', 'expired', 'rejected', 'recovered'];
// The states a step leaves the payment in while wallet-api does not have its transaction.
const BEFORE: Readonly<Record<OpenCryptoPayStep, readonly string[]>> = {
  pay: ['ready'],
  recover: ['submitted', 'accepted'],
};

// From when the coins of a payment can be taken back, or NaN: wallet-api names the time, also for a payment the merchant
// accepted that the network does not have.
function recoverableFrom({ status, bitcoin }: WalletOpenCryptoPayPayment): number {
  const open = status === 'accepted' || (status === 'submitted' && bitcoin?.outcomeUnknown === true);
  return open && bitcoin?.recoverableAt ? Date.parse(bitcoin.recoverableAt) : NaN;
}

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
  // The page has its way back at the top left, so a step repeats it only as the second choice next to its confirmation.
  backAtTop?: boolean;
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
  backAtTop = false,
}: OpenCryptoPayProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const [payment, setPayment] = useState<WalletOpenCryptoPayPayment>();
  // Whether a payment may have been handed over: one opened from its transaction, one confirmed in this tab that has not
  // ended, or one wallet-api named as submitted or paid. Only without any of them the view may say that nothing has been
  // sent.
  const maybeSent = (): boolean =>
    input === undefined ||
    keptOpenCryptoPay(input) !== undefined ||
    (payment !== undefined && ['submitted', ...PAID].includes(payment.status));
  const lookingText = (): string => (maybeSent() ? OCP_READING : SPARK_LOOKUP_LOOKING);
  const [view, setView] = useState<View>(() => ({
    step: 'working',
    text: lookingText(),
    nothingSent: !maybeSent(),
  }));
  // The coins are being taken back: a second recovery is not offered while the payment has not ended.
  const [recovering, setRecovering] = useState(reopened?.recovering === true);
  // The newest read of a payment that is followed failed, so the state shown may be an old one.
  const [unread, setUnread] = useState(false);
  // Counts the reads the user asked for, after which the payment is followed again.
  const [following, setFollowing] = useState(0);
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
    setUnread(false);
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
      if (own === generation.current) setView({ step: 'error', text: paymentErrorText(caught) });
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
      // A recovery leaves the status of its payment until wallet-api names the coins as back.
      setPayment(step === 'recover' ? of : { ...of, status: 'submitted' });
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
        // Nothing was signed: the device's reason for this step, unless the prepared payment ended again (prepareEnded).
        const unsigned = prepareEnded(caught) ? text : openCryptoPayRefusalText(caught, step);
        setView({ step: 'error', text: signed ? text : unsigned, of: step });
        return;
      }
      // What wallet-api has is the truth: the status of the payment, and for a recovery whether its transaction is there.
      // Only while wallet-api still waits for a transaction it is handed in or prepared again.
      // A recovery that ended before it was signed handed nothing in, so it is prepared again without a read.
      // `undefined` is a read that failed, or none.
      const handedIn = step === 'recover' && signed;
      const asks = step === 'pay' || handedIn;
      const [current, recovery] = await Promise.all([
        asks ? client.read(of.id, 0).catch(() => undefined) : undefined,
        handedIn ? client.recovering(of.id).catch(() => undefined) : undefined,
      ]);
      if (own !== generation.current) return;
      const refused = confirmationRefused(caught);
      if (recovery === 'returning') setRecovering(true);
      if (out) {
        if (current && OUT_KNOWN.includes(current.status)) {
          setPayment(current);
          setView({ step: 'payment' });
        } else {
          setView({ step: 'out', text });
        }
      } else if (recovery === 'returning' || (current && !BEFORE[step].includes(current.status))) {
        setPayment(current ?? of);
        setView({ step: 'payment' });
      } else if (again && asks && !current) {
        // Whether wallet-api still waits for a transaction is not known: nothing is prepared on a guess. Nothing was sent,
        // and Try again reads the payment first.
        setView({ step: 'error', text, of: step });
      } else if (again) {
        await pay(current ?? of, step, { review, note: endedNote(caught) });
      } else if (refused && (step === 'recover' ? recovery === 'none' : current)) {
        // wallet-api says that it has no transaction, and takes this one no more: the step starts anew.
        setView({ step: 'error', text: step === 'recover' ? OCP_RECOVER_NOT_SENT : PASSKEY_ERROR_NOT_SENT, of: step });
      } else {
        const unlisted = refused && recovery === 'unlisted';
        setView({ step: 'unsent', of: step, failure: caught, text, review, unlisted });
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

  // The payment confirmed before for the text that is read again. One that is paid is over: the same code may ask for the
  // next purchase, so wallet-api reads the link anew and says itself when there is nothing more to pay. Only one whose
  // coins can be taken back is still shown.
  async function readKept(link: string, id: string): Promise<WalletOpenCryptoPayPayment> {
    const own = generation.current;
    const kept = await client.read(id, 0);
    if (own !== generation.current || !PAID.includes(kept.status) || recoverableFrom(kept) <= Date.now()) return kept;
    forgetOpenCryptoPay(link);
    setView({ step: 'working', text: SPARK_LOOKUP_LOOKING, nothingSent: true });
    return client.create(link);
  }

  function reload(): void {
    const shown = payment?.id ?? reopened?.id;
    void run(lookingText(), () => {
      if (shown !== undefined) return client.read(shown, 0);
      const link = input as string;
      const kept = keptOpenCryptoPay(link);
      return kept === undefined ? client.create(link) : readKept(link, kept);
    });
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
  // `failed` is what a read that got no answer was refused with.
  type Answer = { next: WalletOpenCryptoPayPayment; atOnce: boolean } | { failed: unknown };
  const held = useRef<{ id: string; answer: Promise<Answer> } | undefined>(undefined);
  function heldRead(id: string): Promise<Answer> {
    if (held.current?.id !== id) {
      const since = Date.now();
      const answer = client
        .read(id, OCP_WAIT_SECONDS)
        .then(
          (next): Answer => ({ next, atOnce: Date.now() - since < 1000 }),
          (failed: unknown): Answer => ({ failed }),
        )
        .finally(() => (held.current = undefined));
      held.current = { id, answer };
    }
    return held.current.answer;
  }
  // The two reads below can overtake each other: one that began before the payment moved on does not take it back.
  const take = (next: WalletOpenCryptoPayPayment): void => {
    setUnread(false);
    setPayment((shown) => (next.status === 'submitted' && shown?.status !== 'submitted' ? shown : next));
  };

  // The news of a payment come from wallet-api, never from a timer: from its events (passkey-live.ts), one for every
  // change of the status of a Bitcoin transaction, and, while the payment is on its way (`submitted`, also over
  // Lightning, which has no event), from a read wallet-api holds until the status changes. A read that got no answer is
  // repeated until it is answered, as every read of the wallet an event announced (liveRetryDelay: 1 s, 2 s ... up to
  // 30 s): a payment over Lightning has no event that would bring its end later. Only a refusal the same read gets again
  // (liveReadRefused) ends the repetition; then the next live version reads again, and so does the button of OCP_UNREAD.
  const live = useLiveVersion();

  // One held read after the other without a gap. wallet-api holds every read of such a payment; should one come back at
  // once with nothing new, the next event starts the reads again, so the view never asks in a tight loop.
  const onItsWay = view.step === 'payment' && payment?.status === 'submitted' ? payment.id : undefined;
  useEffect(() => {
    if (onItsWay === undefined) return undefined;
    let current = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const pause = (ms: number): Promise<void> => new Promise((resolve) => (retry = setTimeout(resolve, ms)));
    let shown = JSON.stringify(payment);
    const follow = async (): Promise<void> => {
      let failures = 0;
      while (current) {
        const answer = await heldRead(onItsWay);
        if (!current) return;
        if ('failed' in answer) {
          setUnread(true);
          if (liveReadRefused(answer.failed)) return;
          await pause(liveRetryDelay(failures));
          failures += 1;
          continue;
        }
        failures = 0;
        take(answer.next);
        const answered = JSON.stringify(answer.next);
        if (answer.next.status !== 'submitted' || (answer.atOnce && answered === shown)) return;
        shown = answered;
      }
    };
    void follow();
    return () => {
      current = false;
      clearTimeout(retry);
    };
  }, [onItsWay, live, following]);

  // An event counts as seen once the read it asks for is answered, so one that came during a review is read after it.
  const liveSeen = useRef(live);
  const followed =
    view.step === 'payment' && payment && ['submitted', 'accepted'].includes(payment.status) ? payment.id : undefined;
  useEffect(() => {
    if (followed === undefined || liveSeen.current === live) return undefined;
    let current = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // The read an event asks for is repeated until it is answered or refused for good.
    const readNews = (failures: number): void => {
      client.read(followed, 0).then(
        (next) => {
          if (!current) return;
          liveSeen.current = live;
          take(next);
        },
        (error: unknown) => {
          if (!current) return;
          setUnread(true);
          if (!liveReadRefused(error)) retry = setTimeout(() => readNews(failures + 1), liveRetryDelay(failures));
        },
      );
    };
    readNews(0);
    return () => {
      current = false;
      clearTimeout(retry);
    };
  }, [followed, live]);

  // The button of OCP_UNREAD: the payment stays shown while it is read, and once it is read its held read starts again.
  async function readNow({ id }: WalletOpenCryptoPayPayment): Promise<void> {
    const own = generation.current;
    setUnread(false);
    const next = await client.read(id, 0).catch(() => undefined);
    if (own !== generation.current) return;
    if (next === undefined) {
      setUnread(true);
      return;
    }
    take(next);
    setFollowing((round) => round + 1);
  }

  const leave = (): void => {
    generation.current += 1;
    decide(false);
    onBack();
  };
  const declineReview = (
    <button type="button" className={QUIET} onClick={leave}>
      {t('Back')}
    </button>
  );
  const back = backAtTop ? null : declineReview;
  const done = (
    <button type="button" className={PRIMARY} onClick={onDone}>
      {t('Done')}
    </button>
  );
  const readAgain = unread ? (
    <>
      <Note text={t(OCP_UNREAD)} testId="passkey-ocp-unread" />
      <button type="button" className={QUIET} onClick={() => void readNow(payment as WalletOpenCryptoPayPayment)}>
        {t('Try again')}
      </button>
    </>
  ) : null;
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
        <DangerNotice
          title={t(view.of === 'recover' ? OCP_RECOVER_FAILED : 'The payment could not be completed')}
          hint={t(view.text)}
        />
        <button type="button" className={PRIMARY} onClick={reload}>
          {t('Try again')}
        </button>
        {view.of === 'pay' ? newOffer(payment, OCP_OTHER_METHOD, QUIET) : null}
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
    const recovery = of === 'recover';
    const text = recovery && view.text === PAYMENT_MAY_HAVE_BEEN_SENT ? OCP_RECOVER_UNKNOWN : view.text;
    const again = recovery ? OCP_RECOVER_AGAIN : PAYMENT_RESUBMIT_HINT;
    return (
      <Step testId="passkey-ocp-unsent" onBack={leave}>
        {head}
        <DangerNotice title={t(text)} hint={t(view.unlisted ? OCP_RECOVER_HISTORY : again)} />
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
        {declineReview}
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

  const from = recovering ? NaN : recoverableFrom(payment);
  const takeBack =
    from <= now ? (
      <>
        <p className="text-sm leading-[1.43] text-dfxGray-800">{t(OCP_RECOVER_HINT)}</p>
        <button type="button" className={QUIET} onClick={() => void pay(payment, 'recover')}>
          {t(OCP_RECOVER)}
        </button>
      </>
    ) : null;
  if (payment.status === 'submitted' || (payment.status === 'accepted' && recovering)) {
    const { outcomeUnknown = false, txid = null } = payment.bitcoin ?? {};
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
        {readAgain}
        {takeBack}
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
        {readAgain}
        {takeBack === null ? null : <Note text={t(OCP_ACCEPTED_MISSING)} testId="passkey-ocp-missing" />}
        {takeBack}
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
