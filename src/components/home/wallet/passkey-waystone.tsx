import type { WalletSubmitConfirmation } from '@dfx.swiss/core';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  openWaystoneWallet,
  waystoneNow,
  whenWaystoneRoom,
  WAYSTONE_DESTINATION,
  WAYSTONE_FEATURE,
  WAYSTONE_MIN_SATS,
  waystoneBalance,
  waystoneEarlierPayment,
  waystoneEnvironmentAllowed,
  waystoneExplorerLink,
  waystoneGrantRetired,
  waystoneMode,
  waystoneNodeUp,
  waystoneWelcomeGrant,
  waystoneIncoming,
  type WaystoneAccount,
  type WaystoneAddress,
  type WaystoneConfirm,
  type WaystoneConfirmable,
  type WaystoneErrorCode,
  type WaystoneIncoming,
  type WaystonePayment,
  type WaystoneReadFor,
  type WaystoneResult,
  type WaystoneSent,
  type WaystoneWallet,
  type WaystoneWelcomeGrant,
} from '../../../util/waystone-wallet';
import { TXID_COPIED, useCopyFeedback } from './passkey-copy';
import { PASSKEY_ERROR_OUTCOME_UNKNOWN, passkeyErrorMessage } from './passkey-error-text';
import {
  getWaystoneVersion,
  liveReadRefused,
  liveRetryDelay,
  liveVersionPolled,
  noteNews,
  useLiveStreamRuns,
  useWaystoneVersion,
  waystoneVersionPushed,
} from './passkey-live';
import { isOnline } from './passkey-offline';
import type { OpenPasskey } from './passkey-session';
import { PAYMENT_MAY_HAVE_BEEN_SENT } from './passkey-submit';
import {
  CopyStatus,
  GroupedAddress,
  PasskeyRecipientCapture,
  SEND_PRIMARY,
  SEND_QUIET,
  SEND_RECIPIENT_TEXTS,
  SendAmount,
  SendDoneAddress,
  SendDoneFrame,
  SendLines,
  SendReviewFrame,
  SendTxid,
  type RecipientCaptureTexts,
} from './passkey-transfer';
import { loadedWalletConfig, refreshWalletFeatures, useWalletFeature } from './passkey-wallet-features';
import type { PasskeyTx } from './passkey-wallet-history';
import { useSendPageStep } from './passkey-wallet-page';
import { createWalletClient } from './wallet-client';

// Waystone, the official public test network of waystone.info, as one network of Testnet in Expert mode (switch
// walletExpertMode, DFXswiss/app#2315): the protocol of #2314 - the wallet's own stable address (the triple key of the
// wallet profile of https://waystone.info/standard/, the only identity), registered each time a view of Testnet with
// Waystone opens in an unlocked session (the home page, its deposit view, its Send steps;
// wallet-api pays the welcome grant of a new account once, as a real payment on the chain; never again), its confirmed
// balance on the Send steps, from the coins wallet-api reports, the review of a payment the package checked with its fee, the wallet's standard
// payment confirmation, and the explorer links of waystone.info - behind the wallet's shared screens only: its
// notice on the home page and the rows of the common history (WaystoneNetworkSource, passkey-testnet-assets.tsx), the deposit view of the one
// Receive flow (WaystoneDepositSource) and the review and result of the one Send page (WaystoneSendPanel). There is no
// Waystone section, sheet or chooser of its own. util/waystone-wallet.ts opens the wallet only on DEV (switch
// waystoneRegtest); everywhere else every adapter answers unavailable and reads nothing. Only an account answer in the
// shared mode makes it ready; any other mode is unavailable, and so is a wallet-api that does not offer this app's rules
// generation (`waystone-generation-unavailable`), in both cases without an error. There is no faucet, no key choice and
// nothing a user claims.

type Translate = (key: string, params?: Record<string, string>) => string;

// What the common history of Testnet names before the date of each Waystone row: the asset, Bitcoin, with Waystone as
// its network in brackets, as the Mutinynet rows say Bitcoin Testnet (Mutinynet). Waystone alone would name the network
// as if it were the asset.
export const WAYSTONE_HISTORY_NETWORK = 'Bitcoin (Waystone)';

/**
 * How long Waystone waits after one read of the account ends before its timer reads again, while the page is visible. The
 * timer is only the fallback: wallet-api's events bring every change (passkey-live.ts), and it runs only for a session
 * without an event stream and to repeat a refused read or start. 15 s are at most 240 reads an hour, within the 350 the
 * table at WAYSTONE_CALL_BUDGET (util/waystone-wallet.ts) gives the app's own reads, with wallet-api's limits. Its 429
 * names its wait as `retryAfter` in its body (and as `Retry-After`), which the adapter passes on, so Waystone waits at
 * least that long.
 */
export const WAYSTONE_POLL_MS = 15_000;

/**
 * The shortest time between two events that are followed, by a read or, before the wallet is ready, by a start. The first
 * event is followed at once, and the next one waits at most this long, so with the debounce of passkey-live.ts
 * (LIVE_DEBOUNCE_MS) the app holds none back longer than 750 ms (CONTRIBUTING.md, hard rule, points 1 and 8).
 *
 * This gap bounds the pace, not the hour: 500 ms alone would be 7200 reads an hour, and wallet-api admits 600 per account
 * over all windows and devices. The adapter counts the calls and reads for events up to 590 of them (the table at
 * WAYSTONE_CALL_BUDGET, util/waystone-wallet.ts); the rest stays for a start of the user and a payment. Once they are used
 * it answers `waystone-read-budget` without a call, the page keeps its last balance and history and says that updates are
 * delayed, and the newest change is read as soon as there is room again (`whenWaystoneRoom`). While the reads for events
 * get no answer, the same table spaces them out, however many events come, and ends that with the first answer.
 * wallet-api sends an event to every account with an address whenever its node's height changes, however often that is, and
 * the event carries no data, so only wallet-api can lift this limit.
 */
export const WAYSTONE_EVENT_GAP_MS = 500;

/**
 * The longest wait Waystone takes from wallet-api's `retryAfter`: its window is one hour, and a longer value (or one
 * a timer cannot hold) is no reason to wait longer.
 */
export const WAYSTONE_RETRY_AFTER_MAX_MS = 3_600_000;

/**
 * The user closed the review, or the confirmation ended without one: the package signs nothing. wallet-api keeps the
 * coins of the prepared payment reserved until the prepare expires (PREPARE_TTL_SECONDS, 600 s in
 * DFXswiss/wallet-api#224); neither the package nor wallet-api releases them earlier, so the text says how long.
 */
export const WAYSTONE_REVIEW_CANCELLED =
  'The payment was not confirmed. Nothing was sent. Its coins stay reserved for up to 10 minutes.';

/**
 * The wallet's gate read the payment confirmation as off, but the Waystone wallet, opened with the config this tab
 * loaded, needed one: the setting changed since one of them read it (switched on, or switched off after the page
 * loaded). The gate's kept state is forgotten and wallet-api's config read again; once it answered, the Waystone wallet
 * opens anew with it, so the next payment the user sends agrees with the gate. Nothing is sent again by itself.
 */
export const WAYSTONE_CONFIRMATION_STATE_CHANGED =
  'The setting for confirming payments changed in the meantime. Nothing was sent. Please send the payment again.';

/**
 * What each refusal says. One that a read or a start can get too says nothing about a payment, because a payment may be on
 * its way while the account is read: only the Send steps add NOTHING_WAS_SENT to it, for an answer of `send` before the
 * payment was submitted. A text that says so itself belongs to a code only a payment gets.
 */
export const WAYSTONE_ERROR_TEXT: Record<WaystoneErrorCode, string> = {
  'waystone-feature-disabled': 'Waystone is switched off.',
  'waystone-regtest-unavailable': 'This environment has no Waystone network.',
  'waystone-node-unavailable': 'The Waystone network cannot be reached right now.',
  'waystone-live-address-mismatch': 'The DFX server registered another address than this wallet. Waystone stopped.',
  'waystone-live-no-address': 'The Waystone address is not registered yet. Please wait a moment and try again.',
  'waystone-live-destination-invalid': 'This is no Waystone address (bcrt1z…).',
  'waystone-live-amount-invalid': 'The amount must be a whole number of at least 1000 sats.',
  'waystone-live-insufficient-funds': 'The balance is too low for this amount and the fee.',
  // wallet-api#224 holds a coin while a prepared payment needs it (until the prepare expires, 600 s) and while a sent
  // payment spends it (until its block is synced): the text names both.
  'waystone-live-utxo-locked':
    'Coins of this wallet are held by a payment that is prepared (for up to 10 minutes) or waiting for its block. Nothing was sent. Please try again later.',
  'waystone-live-prepare-expired': 'The prepared payment expired. Nothing was sent. Please check it again.',
  'waystone-live-submit-refused': 'The DFX server refused the signed payment. Nothing was sent.',
  // Shown on a screen of its own (`unknown` of SendSheet), under the payment that may have been sent.
  'waystone-live-submit-unknown': PASSKEY_ERROR_OUTCOME_UNKNOWN,
  'waystone-live-prepare-mismatch': 'The prepared payment did not match your input, so nothing was signed.',
  'waystone-request-failed': 'The DFX server did not answer. Please try again in a moment.',
  'waystone-read-budget': 'Waystone was read too often in the last hour, so its updates are delayed.',
  'waystone-rate-limited': 'The DFX server accepts no more Waystone requests from this wallet for now.',
  // Never shown: Waystone is hidden for it, without a sentence (`stop` of useWaystone).
  'waystone-generation-unavailable': 'Waystone is not available in this environment.',
  'waystone-triple-unavailable': 'Waystone is not available in this environment.',
  'waystone-triple-key-type': 'Waystone failed.',
  'waystone-triple-locked': 'The wallet is locked. Open it again to use Waystone.',
  'waystone-triple-aborted': 'The wallet is locked. Open it again to use Waystone.',
  'waystone-triple-shrincs-unavailable': 'Waystone failed.',
  'waystone-triple-confirmation-refused': WAYSTONE_REVIEW_CANCELLED,
  'waystone-triple-confirmation-rejected':
    'The DFX server did not accept the confirmation of this payment. Nothing was sent. Please send it again.',
  'waystone-stable-address-locked':
    'The DFX server keeps another stable Waystone address for this wallet and does not replace it. Waystone stopped.',
  'waystone-prepare-stale':
    'This payment was prepared for an earlier address of this wallet. Nothing was sent. Please start the payment again.',
  'waystone-key-refused': 'The DFX server refused the key of this wallet. Waystone stopped.',
  failed: 'Waystone failed.',
};

/** What the Send steps say beside the text of a refusal that is no text of payments. */
export const NOTHING_WAS_SENT = 'Nothing was sent.';

/** The refusals of a payment whose own text does not say that nothing was sent, though a payment can get them. */
export const WAYSTONE_UNSENT_CODES: ReadonlySet<WaystoneErrorCode> = new Set<WaystoneErrorCode>([
  'waystone-feature-disabled',
  'waystone-regtest-unavailable',
  'waystone-node-unavailable',
  'waystone-rate-limited',
  'waystone-triple-key-type',
  'waystone-triple-shrincs-unavailable',
  'failed',
]);

// Refusals no retry can change: Waystone stops, nothing is read or sent any more.
export const WAYSTONE_STOPPING_CODES: ReadonlySet<WaystoneErrorCode> = new Set<WaystoneErrorCode>([
  'waystone-feature-disabled',
  'waystone-regtest-unavailable',
  'waystone-live-address-mismatch',
  // wallet-api does not offer this app's rules generation: not available, and no error (`stop` of useWaystone).
  'waystone-generation-unavailable',
  'waystone-triple-unavailable',
  'waystone-triple-locked',
  'waystone-triple-aborted',
  // The package refuses the identity's key type: there is no other, so Waystone stops (no fallback).
  'waystone-triple-key-type',
  // wallet-api keeps another stable address for the account (409 WaystoneStableAddressLocked) and never replaces it.
  'waystone-stable-address-locked',
  // wallet-api refused the wallet's key (WaystoneKeyTypeRetired, WaystoneStableAddressRequired); there is no other key.
  'waystone-key-refused',
]);

const PAYMENT_STATUS_TEXT: Record<WaystonePayment['status'], string> = {
  queued: 'Pending',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
};

/** A payment of an earlier rules generation: its chain has ended, so it has no state, block or link any more. */
export const PAYMENT_EARLIER_TEXT = 'On an earlier test network';
/** One that was rejected there: it never went through, which its place on an ended chain does not say. */
export const PAYMENT_EARLIER_REJECTED_TEXT = 'Rejected, on an earlier test network';

// The welcome grant of a new wallet (DFXswiss/wallet-api#224): its state only, never a credit. Its coins count once the
// account lists them as coins.
export const GRANT_STATUS_TEXT: Record<WaystoneWelcomeGrant['status'], string> = {
  pending: '{{sats}} sats are being prepared for this wallet.',
  queued: '{{sats}} sats were sent and wait for a block.',
  confirmed: '{{sats}} sats confirmed in block {{height}}.',
  failed: 'The starting test coins could not be sent.',
};

/**
 * A grant wallet-api names as retired: its address is not the wallet's current one.
 * The history says only that the account's one grant belongs to an earlier address and that no new one is available.
 */
export const GRANT_RETIRED_TEXT =
  'The one-time grant is linked to an earlier address of this wallet. No new grant is available.';

// What reached the wallet's address (wallet-api's `incoming`): from another wallet, the change of an own payment, or the
// welcome grant.
export const INCOMING_KIND_TEXT: Record<WaystoneIncoming['kind'], string> = {
  received: 'Received',
  change: 'Change of a payment',
  welcomeGrant: 'Starting test coins',
};

export const WAYSTONE_RECIPIENT_TEXTS: RecipientCaptureTexts = {
  ...SEND_RECIPIENT_TEXTS,
  hint: 'Point the camera at a Waystone QR code',
  manualTitle: 'Enter address',
  manualLabel: 'Waystone address',
};

type Phase =
  { step: 'loading' } | { step: 'ready' } | { step: 'stopped'; code: WaystoneErrorCode } | { step: 'hidden' };

// `unsent`: a refused payment, of which nothing was sent (the Send steps alone say so).
type Notice = { text: string; retryAfter?: number; unsent?: boolean } | undefined;

// The review of a payment the package checked: open until the user confirms or cancels it.
interface PendingReview {
  payment: WaystoneConfirmable;
  confirm: () => void;
  cancel: () => void;
}

type SendStage =
  | { step: 'recipient' }
  | { step: 'amount'; destination: string }
  | { step: 'checking'; destination: string }
  | { step: 'review'; review: PendingReview }
  | { step: 'confirming'; payment: WaystoneConfirmable }
  | { step: 'done'; sent: WaystoneSent; payment?: WaystoneConfirmable }
  // The signed payment went out, but wallet-api's answer does not say whether it is queued: an open payment, no refusal.
  | { step: 'unknown'; payment?: WaystoneConfirmable };

/** The hand-over of the open Send steps: only the steps on the page answer the package's review. */
type ReviewHandler = (payment: WaystoneConfirmable) => Promise<void>;

class ReviewCancelled extends Error {
  constructor() {
    super(WAYSTONE_REVIEW_CANCELLED);
  }
}

const mono = "break-all font-mono text-sm leading-[1.43] [font-feature-settings:'calt'_0]";
const small = 'text-sm leading-[1.43]';

function ErrorLine({ notice, t, id }: { notice: NonNullable<Notice>; t: Translate; id?: string }): JSX.Element {
  return (
    <p id={id} role="alert" data-testid="waystone-error" className={`mt-3 ${small} text-dfxRedBlue-400`}>
      {t(notice.text)}
      {notice.unsent && ` ${t(NOTHING_WAS_SENT)}`}
      {notice.retryAfter !== undefined && (
        <span className="block">
          {t('Please try again in {{seconds}} seconds.', { seconds: String(notice.retryAfter) })}
        </span>
      )}
    </p>
  );
}

function SendSheet({
  wallet,
  balanceSats,
  registerReview,
  gateText,
  onClose,
  onKeep,
  onSent,
  onStop,
  onConfirmationRejected,
  onConfirmationRefused,
  t,
}: {
  wallet: WaystoneWallet;
  balanceSats: number;
  registerReview: (handler: ReviewHandler | undefined) => void;
  // The text of the last failed confirmation (passkey or password), read once the package refused the payment.
  gateText: () => string | undefined;
  onClose: () => void;
  // Whether the steps hold a payment the user confirmed: its confirmation runs, or its result shows until Done.
  onKeep: (keep: boolean) => void;
  onSent: () => void;
  onStop: (code: WaystoneErrorCode) => void;
  onConfirmationRejected: () => void;
  onConfirmationRefused: () => void;
  t: Translate;
}): JSX.Element {
  const [stage, setStage] = useState<SendStage>({ step: 'recipient' });
  const [amount, setAmount] = useState('');
  const [notice, setNotice] = useState<Notice>();
  const [invalidAmount, setInvalidAmount] = useState(false);
  const { copy, feedback } = useCopyFeedback();
  // The steps ignore an answer that comes after the page was left; a review still open is cancelled then.
  const alive = useRef(true);
  const openReview = useRef<PendingReview | undefined>(undefined);
  // The payment the user confirmed: its amount and recipient show on the result.
  const confirmed = useRef<WaystoneConfirmable | undefined>(undefined);

  useEffect(() => {
    registerReview(
      (payment) =>
        // Only the open steps answer: they unregister this handler before they end.
        new Promise<void>((resolve, reject) => {
          const review: PendingReview = {
            payment,
            confirm: () => {
              openReview.current = undefined;
              confirmed.current = payment;
              setStage({ step: 'confirming', payment });
              resolve();
            },
            cancel: () => {
              openReview.current = undefined;
              reject(new ReviewCancelled());
            },
          };
          openReview.current = review;
          setStage({ step: 'review', review });
        }),
    );
    return () => {
      alive.current = false;
      registerReview(undefined);
      openReview.current?.cancel();
    };
  }, []);

  const busy = stage.step === 'checking' || stage.step === 'confirming';
  const keep = stage.step === 'confirming' || stage.step === 'done' || stage.step === 'unknown';
  useEffect(() => onKeep(keep), [keep]);
  // The wallet's Send page (PasskeyWalletPage), as Bitcoin's steps tell it: the heading of the step (after the recipient
  // the page's Testnet notice steps aside), the way back of the step (amount -> recipient, review -> cancelled review,
  // result -> Done), and the page held while the payment is checked or confirmed, so no way back can leave a running
  // payment or its result.
  const sendPageStep = useSendPageStep();
  const reportStep = sendPageStep?.report;
  const setStepBack = sendPageStep?.setBack;
  const setPageBusy = sendPageStep?.setBusy;
  useEffect(() => {
    if (!reportStep) return;
    if (stage.step === 'recipient') reportStep(undefined);
    else if (stage.step === 'amount' || stage.step === 'checking') reportStep('Send', { inset: true });
    else if (stage.step === 'review' || stage.step === 'confirming') reportStep('Check the payment');
    else reportStep(null);
  }, [stage.step, reportStep]);
  useEffect(() => {
    if (!setStepBack) return;
    if (stage.step === 'amount') {
      setStepBack(() => {
        setNotice(undefined);
        setStage({ step: 'recipient' });
      });
    } else if (stage.step === 'review') setStepBack(stage.review.cancel);
    else if (stage.step === 'done' || stage.step === 'unknown') setStepBack(onClose);
    else setStepBack(undefined);
  }, [stage, setStepBack, onClose]);
  useEffect(() => {
    setPageBusy?.(busy);
  }, [busy, setPageBusy]);
  useEffect(
    () => () => {
      reportStep?.(undefined);
      setStepBack?.(undefined);
      setPageBusy?.(false);
    },
    [],
  );
  // The review and the result take the focus when they appear, so a screen reader announces them.
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const doneHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // On the Send page the page's bar names the review (the steps show no heading of their own), so its heading takes
    // the focus, as Bitcoin's review does.
    if (stage.step === 'review') {
      (sendPageStep ? document.getElementById('passkey-wallet-page-title') : reviewHeading.current)?.focus();
    }
    if (stage.step === 'done' || stage.step === 'unknown') doneHeading.current?.focus();
  }, [stage.step]);

  async function send(destination: string): Promise<void> {
    const typed = amount.trim();
    const sats = Number(typed);
    if (!/^\d+$/.test(typed) || sats < WAYSTONE_MIN_SATS) {
      setInvalidAmount(true);
      setNotice({ text: WAYSTONE_ERROR_TEXT['waystone-live-amount-invalid'] });
      return;
    }
    setInvalidAmount(false);
    setNotice(undefined);
    setStage({ step: 'checking', destination });
    // The package prepares and checks the payment, then asks for the review (registerReview above) and the
    // confirmation, then signs and submits.
    const result = await wallet.send({ destination, amountSats: sats });
    // What the answer means for the wallet holds also when the page was left meanwhile; only the steps' own view
    // needs it open.
    if (result.kind === 'error') {
      const { code } = result;
      if (WAYSTONE_STOPPING_CODES.has(code)) onStop(code);
      // wallet-api did not take the confirmation (rejected), or the package needed one where this tab's kept state
      // read the feature as off (refused after a skipped gate): the kept state of the confirmation feature is
      // forgotten, so the next payment reads it again and confirms (as for a Bitcoin submit).
      if (code === 'waystone-triple-confirmation-rejected') onConfirmationRejected();
      if (code === 'waystone-triple-confirmation-refused') onConfirmationRefused();
    }
    if (!alive.current) return;
    if (result.kind === 'error') {
      const { code } = result;
      // The payment may be on its way: its own screen offers no repeat, and the account read now (and every read after
      // it) shows it in the history once wallet-api lists it.
      if (code === 'waystone-live-submit-unknown') {
        setStage({ step: 'unknown', payment: confirmed.current });
        onSent();
        return;
      }
      setStage(code === 'waystone-live-destination-invalid' ? { step: 'recipient' } : { step: 'amount', destination });
      if (code === 'waystone-live-amount-invalid') setInvalidAmount(true);
      const text =
        code === 'waystone-triple-confirmation-refused'
          ? (gateText() ?? WAYSTONE_ERROR_TEXT[code])
          : WAYSTONE_ERROR_TEXT[code];
      setNotice({ text, retryAfter: result.retryAfter, unsent: WAYSTONE_UNSENT_CODES.has(code) });
      return;
    }
    setStage({ step: 'done', sent: result.value, payment: confirmed.current });
    onSent();
  }

  const steps = (
    <>
      {stage.step === 'recipient' && (
        <PasskeyRecipientCapture
          contained
          texts={WAYSTONE_RECIPIENT_TEXTS}
          check={(value) =>
            WAYSTONE_DESTINATION.test(value) ? undefined : WAYSTONE_ERROR_TEXT['waystone-live-destination-invalid']
          }
          onSelect={(destination) => {
            setNotice(undefined);
            setStage({ step: 'amount', destination });
          }}
        />
      )}
      {(stage.step === 'amount' || stage.step === 'checking') && (
        // No <form> in a wallet file (wallet client rule): Enter in the field and the button send alike.
        <div>
          <p className={`${small} font-semibold text-dfxGray-800`}>{t('To')}</p>
          <p data-testid="waystone-send-destination" className={mono}>
            {stage.destination}
          </p>
          <label htmlFor="waystone-send-amount" className={`mt-4 block ${small} font-semibold text-dfxGray-800`}>
            {t('Amount in sats (at least 1000)')}
          </label>
          <input
            id="waystone-send-amount"
            data-testid="waystone-send-amount"
            className="mt-1 min-h-11 w-full rounded-[12px] border border-dfxGray-500 px-3 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
            inputMode="numeric"
            autoComplete="off"
            aria-invalid={invalidAmount}
            aria-describedby={invalidAmount ? 'waystone-send-error' : undefined}
            value={amount}
            disabled={busy}
            onChange={(event) => {
              setAmount(event.target.value);
              setInvalidAmount(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || busy || amount.trim() === '') return;
              event.preventDefault();
              void send(stage.destination);
            }}
          />
          <p className={`mt-1 ${small} text-dfxGray-800`}>
            {t('Confirmed balance: {{sats}} sats', { sats: String(balanceSats) })}
          </p>
          <button
            type="button"
            className={`${SEND_PRIMARY} mt-4`}
            disabled={busy || amount.trim() === ''}
            onClick={() => void send(stage.destination)}
          >
            {stage.step === 'checking' ? t('Checking the payment …') : t('Continue')}
          </button>
        </div>
      )}
      {notice && <ErrorLine notice={notice} t={t} id="waystone-send-error" />}
    </>
  );
  const sats = (value: number) => (
    <span className="whitespace-nowrap">{t('{{sats}} sats', { sats: String(value) })}</span>
  );
  // One element for every step, so the page keeps its place (and focus order) while the steps change.
  const frame = (body: JSX.Element) => (
    <div data-testid="waystone-send-inline" className="px-4 pb-4">
      <div data-testid="waystone-send" data-stage={stage.step}>
        {body}
      </div>
    </div>
  );
  // The review and the result: the same page structure as every network's Send (passkey-transfer.tsx).
  if (stage.step === 'review' || stage.step === 'confirming') {
    const payment = stage.step === 'review' ? stage.review.payment : stage.payment;
    const pending = stage.step === 'review' ? stage.review : undefined;
    return frame(
      <SendReviewFrame
        heading={
          sendPageStep ? null : (
            <h2
              ref={reviewHeading}
              tabIndex={-1}
              className="text-[20px] font-bold leading-[1.3] text-dfxBlue-800 focus:outline-none"
            >
              {t('Check the payment')}
            </h2>
          )
        }
        actions={
          <button
            type="button"
            data-testid="waystone-confirm"
            className={SEND_PRIMARY}
            disabled={!pending}
            onClick={pending?.confirm}
          >
            {t(pending ? 'Confirm and send' : 'Sending…')}
          </button>
        }
        back={
          <button type="button" className={SEND_QUIET} disabled={!pending} onClick={pending?.cancel}>
            {t('Back')}
          </button>
        }
      >
        <SendAmount value={sats(payment.amountSats)} />
        <div data-testid="waystone-review">
          <SendLines
            columns="grid-cols-[auto_auto] justify-between"
            lines={[
              { label: t('To'), value: <GroupedAddress address={payment.destination} /> },
              { label: t('Network fee'), value: sats(payment.feeSats), testId: 'waystone-review-fee' },
              { label: t('Total'), value: sats(payment.amountSats + payment.feeSats) },
              {
                label: t('Change back to this wallet'),
                value: sats(payment.changeSats),
                testId: 'waystone-review-change',
              },
              {
                label: t('Transaction ID'),
                value: <span className={`${mono} font-normal`}>{payment.txid}</span>,
              },
            ]}
          />
        </div>
        <p className={`${small} text-dfxGray-800`}>{t('Your wallet asks you to confirm before anything is signed.')}</p>
        {!pending && (
          <p role="status" className={`${small} text-dfxBlue-800`}>
            {t('Waiting for your confirmation …')}
          </p>
        )}
      </SendReviewFrame>,
    );
  }
  // The lines of a payment that went out: its recipient, state and transaction.
  const outLines = (payment: WaystoneConfirmable | undefined, status: string, txid: string | undefined) => [
    ...(payment
      ? [{ label: t('To'), value: <SendDoneAddress testId="waystone-sent-to" address={payment.destination} /> }]
      : []),
    { label: t('Status'), value: <span>{t(status)}</span> },
    ...(txid !== undefined
      ? [
          {
            label: t('Transaction'),
            value: (
              <SendTxid
                testId="waystone-sent-txid"
                txid={txid}
                copied={feedback?.ok === true}
                onCopy={() => void copy(txid, TXID_COPIED)}
              />
            ),
          },
        ]
      : []),
  ];
  const copyStatus = <CopyStatus feedback={feedback} text={t} testId="waystone-sent-copy-status" />;
  const outHeadingId = sendPageStep?.barHidden ? 'passkey-wallet-page-title' : undefined;
  if (stage.step === 'done') {
    const { sent, payment } = stage;
    return frame(
      <SendDoneFrame
        headingRef={doneHeading}
        headingId={outHeadingId}
        title={t('Payment sent')}
        amount={payment ? sats(payment.amountSats) : null}
        lines={outLines(payment, 'Waiting for confirmation', sent.confirmedTxid)}
        after={copyStatus}
        doneLabel={t('Done')}
        onDone={onClose}
      />,
    );
  }
  // An open outcome: the review's frame, without the check mark of a sent payment and without a way to send it again.
  if (stage.step === 'unknown') {
    const { payment } = stage;
    return frame(
      <SendReviewFrame
        heading={
          <h2
            ref={doneHeading}
            id={outHeadingId}
            tabIndex={-1}
            className="text-[20px] font-bold leading-[1.3] text-dfxBlue-800 focus:outline-none"
          >
            {t(PAYMENT_MAY_HAVE_BEEN_SENT)}
          </h2>
        }
        actions={
          <button type="button" className={SEND_PRIMARY} onClick={onClose}>
            {t('Done')}
          </button>
        }
        back={null}
      >
        <p role="alert" data-testid="waystone-send-unknown" className={`${small} text-dfxBlue-800`}>
          {t(WAYSTONE_ERROR_TEXT['waystone-live-submit-unknown'])}
        </p>
        {payment && <SendAmount value={sats(payment.amountSats)} />}
        <SendLines lines={outLines(payment, 'Not confirmed yet', payment?.txid)} />
        {copyStatus}
      </SendReviewFrame>,
    );
  }
  return frame(steps);
}

/**
 * What the one receive flow of every network (switch walletExpertMode, passkey-network-receive.tsx) shows for Waystone:
 * the wallet's own Waystone address once Waystone is ready in the shared mode, loading until then, the refusal with Try
 * again while the start can still end ready, and unavailable where the wallet offers no Waystone (another environment,
 * wallet-api's switch off, another mode) or Waystone stopped. The same wallet, registration and grant as the home page:
 * opening the deposit registers the same address again, or takes the page's registration of the last hour
 * (util/waystone-wallet.ts), and neither pays a second grant.
 */
export type WaystoneDeposit =
  | { status: 'loading' }
  | { status: 'ready'; address: string }
  | { status: 'unavailable'; text?: string }
  | { status: 'error'; text: string; retry: () => void };

export function WaystoneDepositSource({
  open,
  walletApi,
  children,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  children: (deposit: WaystoneDeposit) => JSX.Element;
}): JSX.Element {
  if (!waystoneEnvironmentAllowed()) return children({ status: 'unavailable' });
  return <WaystoneDepositReader open={open} walletApi={walletApi} render={children} />;
}

function WaystoneDepositReader({
  open,
  walletApi,
  render,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  render: (deposit: WaystoneDeposit) => JSX.Element;
}): JSX.Element {
  const state = useWaystone(open, walletApi, { step: 'loading' });
  return render(waystoneDeposit(state));
}

export function waystoneDeposit(state: WaystoneState): WaystoneDeposit {
  const ready = readyWaystone(state);
  if (ready) return { status: 'ready', address: ready.address.address };
  const { phase, notice } = state;
  if (phase.step === 'stopped') return { status: 'unavailable', text: WAYSTONE_ERROR_TEXT[phase.code] };
  if (phase.step === 'hidden') return { status: 'unavailable' };
  if (notice) return { status: 'error', text: notice.text, retry: state.retry };
  return { status: 'loading' };
}

/**
 * Waystone as one network of the shared Testnet of Expert mode (switch walletExpertMode): what its notice on
 * the home page, the common history and the Send page show, from the same Waystone wallet, registration and grant as before (#2314). Every refusal
 * maps to the generic states of a network: `unavailable` where the wallet offers no Waystone (another environment,
 * wallet-api's switch off, another mode) or Waystone stopped, `error` with Try again while a start can still end ready
 * (and while the network does not answer), `loading` until then. `delayed`: the account's calls of the hour are used up
 * (the table at WAYSTONE_CALL_BUDGET), so what shows is the last known state; it stays, with the sentence that says so.
 */
export type WaystoneNetwork =
  | { status: 'loading' }
  | {
      status: 'ready';
      address: string;
      confirmedSats: number;
      unconfirmedSats: number;
      history: PasskeyTx[];
      delayed?: WaystoneDelay;
    }
  | { status: 'unavailable'; text?: string }
  | ({ status: 'error' } & WaystoneDelay);

interface WaystoneDelay {
  text: string;
  retryAfter?: number;
  retry: () => void;
}

// The common history's rows of Waystone: what reached the address (wallet-api's `incoming`: received, change, the
// welcome grant) and the payments the wallet sent, each with its transaction on the explorer of waystone.info. A welcome
// grant that is not an incoming output yet shows with its state's sentence (pending, queued or failed). A grant wallet-api
// names retired is no receipt of this address. Its row shows the title and a sentence saying the account's one grant
// belongs to an earlier address, without the grant's status, amount or link. A payment of an earlier rules generation
// (waystoneEarlierPayment) stays listed with its day and a sentence, without block, pending state or link.
export function waystoneHistory(
  account: WaystoneAccount,
  address: WaystoneAddress | undefined,
  t: Translate,
  locale?: string,
): PasskeyTx[] {
  const network = t(WAYSTONE_HISTORY_NETWORK);
  const sats = (value: number, sign: '+' | '-' | '') => `${sign}${t('{{sats}} sats', { sats: String(value) })}`;
  const rows: PasskeyTx[] = [];
  const incoming = waystoneIncoming(account);
  const grant = waystoneWelcomeGrant(account) ?? waystoneWelcomeGrant(address);
  if (grant && waystoneGrantRetired(grant)) {
    rows.push({
      type: 'receive',
      title: t(INCOMING_KIND_TEXT.welcomeGrant),
      ownTitle: true,
      date: '',
      amount: '',
      direction: 'in',
      fiatValue: '',
      statusLabel: GRANT_RETIRED_TEXT,
      network,
      networkKey: 'waystone',
      kind: 'welcomeGrant',
      status: 'retired',
    });
  } else if (grant && grant.status !== 'confirmed') {
    const listed = grant.txid !== null && grant.txid !== undefined && incoming.some((row) => row.txid === grant.txid);
    if (!listed) {
      // A grant that could not be sent paid nothing: no amount, no link, the error look of the history.
      const failed = grant.status === 'failed';
      rows.push({
        txid: grant.txid ?? undefined,
        type: 'receive',
        title: t(INCOMING_KIND_TEXT.welcomeGrant),
        ownTitle: true,
        date: '',
        amount: failed ? '' : sats(grant.amountSats, '+'),
        direction: 'in',
        fiatValue: '',
        pending: !failed,
        // The state's own sentence, as the grant of #2314 says it (its amount filled in).
        pendingLabel: t(GRANT_STATUS_TEXT[grant.status], { sats: String(grant.amountSats), height: '' }),
        statusLabel: failed ? GRANT_STATUS_TEXT.failed : undefined,
        ...(failed && { failed: true }),
        network,
        networkKey: 'waystone',
        href: failed ? undefined : waystoneExplorerLink(account, 'tx', grant.txid),
        kind: 'welcomeGrant',
        status: grant.status,
      });
    }
  }
  for (const payment of account.payments) {
    const created = Date.parse(payment.createdAt);
    // Its chain has ended: the day instead of that chain's block, never pending, and no link (the explorer has none).
    const earlier = waystoneEarlierPayment(payment);
    rows.push({
      txid: payment.txid,
      type: 'send',
      title: t('Sent'),
      // A payment in a block names its block, as what reached the address does; else the day it was sent.
      date:
        !earlier && payment.status === 'confirmed' && payment.height !== null
          ? t('Block {{height}}', { height: String(payment.height) })
          : Number.isFinite(created)
            ? new Date(created).toLocaleDateString(locale)
            : '',
      amount: '',
      direction: 'out',
      fiatValue: '',
      pending: !earlier && payment.status === 'queued',
      pendingLabel: PAYMENT_STATUS_TEXT.queued,
      // A status the wallet does not know is named as wallet-api names it.
      statusLabel:
        payment.status === 'rejected'
          ? earlier
            ? PAYMENT_EARLIER_REJECTED_TEXT
            : PAYMENT_STATUS_TEXT.rejected
          : earlier
            ? PAYMENT_EARLIER_TEXT
            : payment.status in PAYMENT_STATUS_TEXT
              ? undefined
              : payment.status,
      network,
      networkKey: 'waystone',
      href: earlier ? undefined : waystoneExplorerLink(account, 'tx', payment.txid),
      kind: 'payment',
      status: payment.status,
    });
  }
  for (const row of incoming) {
    rows.push({
      txid: row.txid,
      type: 'receive',
      title: t(INCOMING_KIND_TEXT[row.kind]),
      ...((row.kind === 'change' || row.kind === 'welcomeGrant') && { ownTitle: true as const }),
      date: row.confirmations > 0 ? t('Block {{height}}', { height: String(row.height) }) : '',
      amount: sats(row.amountSats, '+'),
      direction: 'in',
      fiatValue: '',
      pending: row.confirmations === 0,
      pendingLabel: 'Not confirmed yet',
      network,
      networkKey: 'waystone',
      href: waystoneExplorerLink(account, 'tx', row.txid),
      kind: row.kind,
      status: row.confirmations > 0 ? 'confirmed' : 'queued',
    });
  }
  return rows;
}

type WaystoneNotReady = Exclude<WaystoneNetwork, { status: 'ready' }>;

// A refused read (wallet-api's wait included) or the network down: the refusal first, with Try again, as the section
// of #2314 said it, until a read answers again.
function waystoneRefusal(state: WaystoneState): WaystoneNotReady {
  const { notice } = state;
  return notice
    ? { status: 'error', text: notice.text, retryAfter: notice.retryAfter, retry: state.retry }
    : { status: 'error', text: WAYSTONE_ERROR_TEXT['waystone-node-unavailable'], retry: state.retry };
}

// A Waystone that is not ready: stopped, hidden, refused, its network down, or still loading.
function waystoneNotReady(state: WaystoneState): WaystoneNotReady {
  const { phase, notice, nodeDown } = state;
  if (phase.step === 'stopped') return { status: 'unavailable', text: WAYSTONE_ERROR_TEXT[phase.code] };
  if (phase.step === 'hidden') return { status: 'unavailable' };
  if (notice || nodeDown) return waystoneRefusal(state);
  return { status: 'loading' };
}

export function waystoneNetwork(state: WaystoneState, t: Translate, locale?: string): WaystoneNetwork {
  const ready = readyWaystone(state);
  if (!ready) return waystoneNotReady(state);
  const delayed = waystoneDelay(state);
  if (!delayed && (state.notice || state.nodeDown)) return waystoneRefusal(state);
  return {
    status: 'ready',
    address: ready.address.address,
    ...waystoneBalance(ready.account),
    history: waystoneHistory(ready.account, ready.address, t, locale),
    ...(delayed && { delayed }),
  };
}

// A read of a ready wallet that the app's own count or wallet-api's (429) held back says nothing against the state that
// shows: it is only late. One sentence for both.
function waystoneDelay({ notice, nodeDown, retry }: WaystoneState): WaystoneDelay | undefined {
  const text = WAYSTONE_ERROR_TEXT['waystone-read-budget'];
  const late = notice?.text === text || notice?.text === WAYSTONE_ERROR_TEXT['waystone-rate-limited'];
  if (!notice || nodeDown || !late) return undefined;
  return { text, retryAfter: notice.retryAfter, retry };
}

/** The Waystone network of the open session for the Testnet asset list and history; unavailable outside DEV. */
export function WaystoneNetworkSource({
  open,
  walletApi,
  children,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  children: (network: WaystoneNetwork) => JSX.Element;
}): JSX.Element {
  if (!waystoneEnvironmentAllowed()) return children({ status: 'unavailable' });
  return <WaystoneNetworkReader open={open} walletApi={walletApi} render={children} />;
}

function WaystoneNetworkReader({
  open,
  walletApi,
  render,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  render: (network: WaystoneNetwork) => JSX.Element;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t: Translate = (key, params) => translate('screens/home', key, params);
  const state = useWaystone(open, walletApi, { step: 'loading' });
  return render(waystoneNetwork(state, t, locale));
}

/**
 * Waystone on the wallet's one Send page (Expert mode, Testnet, without a network choice): the steps of #2314 (recipient by
 * camera, paste or typing, amount, the review the package checked, the wallet's confirmation, the result) on the page
 * itself; `unavailable` renders the page's generic unavailable state where Waystone is not ready, with Try again while a
 * start can still end ready.
 */
export function WaystoneSendPanel({
  open,
  walletApi,
  onDone,
  unavailable,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  onDone: () => void;
  unavailable: (network: Exclude<WaystoneNetwork, { status: 'ready' }>) => JSX.Element;
}): JSX.Element {
  if (!waystoneEnvironmentAllowed()) return unavailable({ status: 'unavailable' });
  return <WaystoneSendReader open={open} walletApi={walletApi} onDone={onDone} unavailable={unavailable} />;
}

function WaystoneSendReader({
  open,
  walletApi,
  onDone,
  unavailable,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  onDone: () => void;
  unavailable: (network: Exclude<WaystoneNetwork, { status: 'ready' }>) => JSX.Element;
}): JSX.Element {
  const state = useWaystone(open, walletApi, { step: 'loading' });
  return <WaystoneSendView state={state} onDone={onDone} unavailable={unavailable} />;
}

/**
 * The Send steps on one Waystone state: the payment's steps once Waystone is ready and its network answers, else the
 * page's own state. Exported for the protocol tests of #2314, which drive one Waystone state for every view.
 */
export function WaystoneSendView({
  state,
  onDone,
  unavailable,
}: {
  state: WaystoneState;
  onDone: () => void;
  unavailable: (network: Exclude<WaystoneNetwork, { status: 'ready' }>) => JSX.Element;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t: Translate = (key, params) => translate('screens/home', key, params);
  const ready = readyWaystone(state);
  // The wallet whose steps were shown: once they are on the page they stay while Waystone is ready, also when a read
  // in between says the network is down (the poll, the read after a payment), so an open review, a confirmation that
  // runs and a result are never taken away (as the sheet of #2314 kept them). Its refusals show inside the steps.
  const shown = useRef<{ ready: ReadyWaystone; session: WaystoneState['session'] } | undefined>(undefined);
  // From the confirmation on the steps stay also when Waystone stops, is refused or opens anew: what became of the payment
  // shows until Done, whatever a later read answers. Only the end of the session ends them, which takes the page away.
  const [keep, setKeep] = useState(false);
  if (ready && (shown.current?.ready.wallet === ready.wallet || !state.nodeDown)) {
    shown.current = { ready, session: state.session };
  } else if (!keep || !sameSession(shown.current?.session, state.session)) {
    shown.current = undefined;
  }
  if (shown.current) return sendSheetOf(state, shown.current.ready, onDone, setKeep, t);
  // Before the steps start, a send needs the network: while it does not answer the page says so as for every other
  // refusal (a ready wallet comes here only with its network down).
  return unavailable(ready ? waystoneRefusal(state) : waystoneNotReady(state));
}

function sameSession(a: WaystoneState['session'] | undefined, b: WaystoneState['session']): boolean {
  return a !== undefined && a.keys !== undefined && a.token === b.token && a.keys === b.keys;
}

/** What the home page, the deposit view and the Send steps share: the Waystone wallet of the session and its state. */
export interface WaystoneState {
  // The session and key ring `wallet` was opened for.
  session: { token: string; keys: OpenPasskey['keys'] };
  phase: Phase;
  wallet: WaystoneWallet | undefined;
  account: WaystoneAccount | undefined;
  address: WaystoneAddress | undefined;
  notice: Notice;
  nodeDown: boolean;
  follow: (target: WaystoneWallet) => void;
  retry: () => void;
  stop: (target: WaystoneWallet, code: WaystoneErrorCode | undefined) => void;
  registerReview: (handler: ReviewHandler | undefined) => void;
  gateText: () => string | undefined;
  confirmationRejected: () => void;
  confirmationRefused: () => void;
}

// What an account answer says that wallet-api's events announce (DFXswiss/wallet-api#450): the address, the coins, the
// payments, the incoming outputs, the grant, and whether the node answers. Not the height of the node and the
// confirmations that follow from it: an account without an address gets no event for a new block.
function waystoneNews(account: WaystoneAccount): string {
  const { address, utxos, payments, incoming, welcomeGrant } = account;
  return JSON.stringify({ address, utxos, payments, incoming, welcomeGrant, up: waystoneNodeUp(account) }, [
    'address',
    'utxos',
    'payments',
    'incoming',
    'welcomeGrant',
    'up',
    'id',
    'txid',
    'vout',
    'amountSats',
    'height',
    'blockHash',
    'kind',
    'status',
    'reason',
    'retired',
  ]);
}

// The Waystone wallet of the open session: opened while the switch is on, the account read first, the stable address
// registered, the account read again on every event of wallet-api that may concern it (useWaystoneVersion,
// passkey-live.ts), and the payment confirmation. Only a session without an event stream reads every WAYSTONE_POLL_MS
// while the page is visible. Another session, a lock, the switch going off or leaving the page ends its use. A first start that ended in a refusal
// Waystone does not stop at (the server or the network did not answer) is run again by the poll's timer, as the start
// of a quietly reopened wallet is.
// Exported for the protocol tests of #2314 (passkey-waystone.test.tsx), which drive it directly.
export function useWaystone(open: OpenPasskey, walletApi: unknown, initial: Phase = { step: 'hidden' }): WaystoneState {
  // wallet-api's switch, from the config the wallet loads once; off until it reads exactly true.
  const switchedOn = useWalletFeature(WAYSTONE_FEATURE);
  const [wallet, setWallet] = useState<WaystoneWallet>();
  // Hidden until the adapter opened the wallet (unless the caller starts it loading): nothing of Waystone flashes where
  // it is not offered.
  const [phase, setPhase] = useState<Phase>(initial);
  const [account, setAccount] = useState<WaystoneAccount>();
  const [address, setAddress] = useState<WaystoneAddress>();
  const [notice, setNotice] = useState<Notice>();
  const [nodeDown, setNodeDown] = useState(false);
  const [visible, setVisible] = useState(document.visibilityState !== 'hidden');
  // Raised once wallet-api's config was read again after a confirmation the package and the gate disagreed on: the
  // wallet opens anew with it, in place (`reopenQuietly`: the state shown so far stays until the new wallet answers).
  const [configRead, setConfigRead] = useState(0);
  // The session and key ring a quiet reopen was asked for: only their next open is quiet, never another session's.
  const reopenQuietly = useRef<{ token: string; keys: OpenPasskey['keys'] } | undefined>(undefined);
  // The wallet whose start ended ready. A quiet reopen keeps the phase `ready` for a new wallet that has not registered
  // yet: Try again decides by this wallet, not by the phase.
  const readyWallet = useRef<WaystoneWallet | undefined>(undefined);
  // The wallet whose start runs now.
  const starting = useRef<WaystoneWallet | undefined>(undefined);
  // The wallet of the current session; an answer for another one is dropped.
  const live = useRef<WaystoneWallet | undefined>(undefined);
  const reading = useRef<WaystoneWallet | undefined>(undefined);
  // The wallet an event or a payment came for while a read ran: that read may have missed the change, so one more
  // follows it.
  const readAgain = useRef<WaystoneWallet | undefined>(undefined);
  // When (waystoneNow()) the last event was followed (WAYSTONE_EVENT_GAP_MS), and the timer of a change that has to wait.
  const eventFollowed = useRef(0);
  const eventTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // How often news asked for a read (an event, the focus or return of the tab, a payment of this page, Try again), and
  // the count the last answer that was shown had covered when its read started. While they differ an answer is owed: a
  // refused read or start is repeated by itself (repeatOwed), also for the wallet a quiet reopen opened meanwhile.
  const newsAsked = useRef(0);
  const newsAnswered = useRef(0);
  // The count of newsAsked at the last change wallet-api pushed: above newsAnswered, its read is still owed.
  const newsPushed = useRef(0);
  // Whether a timer (the safety poll of passkey-live.ts or the fallback below) asked for the next read.
  const timerAsked = useRef(false);
  // Ends the wait for the repeat of a refused read or start that news asked for; the refusals since the last news or
  // answer.
  const stopRepeat = useRef<(() => void) | undefined>(undefined);
  // Whether that wait is the one for the room of the held call (listenHeld).
  const listening = useRef(false);
  const refusals = useRef(0);
  // The call the app's own budget held back last, its row and whether it was held right before the registration, until
  // another read goes through or is refused otherwise.
  const held = useRef<{ readFor: WaystoneReadFor; registers: boolean; paced?: boolean } | undefined>(undefined);
  // Whether the running start has registered the address (a live write of wallet-api), and how many starts that had were
  // refused and repeated for news since one ended ready (`quickStartRepeats` of WAYSTONE_CALL_BUDGET).
  const startWrote = useRef(false);
  const refusedWrites = useRef(0);
  // What the next read of the ready wallet is for, where the user asked for it (readForNow).
  const nextReadFor = useRef<'user' | 'payment' | undefined>(undefined);
  // How many of the next starts are the user's (WaystoneReadFor `open`): the one a view that opens or Try again asked for
  // and, if it is refused, its first repeat. Later repeats are the app's own, or a pushed change's while one is owed.
  const userStarts = useRef(0);
  // What the last account answer said (waystoneNews).
  const accountSeen = useRef<string | undefined>(undefined);
  const version = useWaystoneVersion();
  const streamRuns = useLiveStreamRuns();
  // The version this hook has followed: the first render is no event.
  const followedVersion = useRef(getWaystoneVersion());
  // Not before this time (waystoneNow()) does the poll read again: wallet-api's `retryAfter` of the last refusal.
  const pollNotBefore = useRef(0);
  // The same for a change that came by an event or a payment, but without the wait of a node that did not answer: the
  // event may be the one that says it answers again.
  const followNotBefore = useRef(0);
  // How often the poll has repeated the start of the current wallet since its start last ended ready
  // (`startRepeatMs` of WAYSTONE_CALL_BUDGET).
  const startRepeats = useRef(0);
  // The review of the open Send steps, and the text of the last failed confirmation.
  const review = useRef<ReviewHandler | undefined>(undefined);
  const gateFailure = useRef<string | undefined>(undefined);
  const api = useRef(walletApi);
  api.current = walletApi;
  const session = useRef(open);
  session.current = open;
  const token = open.token;
  const keys = open.keys;
  // The session and key ring the state belongs to: in the first render after a change still the earlier ones, as the wallet.
  const [openedFor, setOpenedFor] = useState<WaystoneState['session']>({ token, keys });

  function stop(target: WaystoneWallet, code: WaystoneErrorCode | undefined): void {
    if (live.current !== target) return;
    live.current = undefined;
    stopWaiting();
    target.dispose();
    setPhase(code && code !== 'waystone-generation-unavailable' ? { step: 'stopped', code } : { step: 'hidden' });
  }

  // `asked`: the count of newsAsked when the refused call began. `call`: its row, and whether it was the registration.
  function refused(
    target: WaystoneWallet,
    result: Exclude<WaystoneResult<unknown>, { kind: 'ok' }>,
    asked: number,
    call: { readFor: WaystoneReadFor; registers: boolean },
  ): void {
    // The newest refusal says whether the network is down: another refusal ends an earlier node-down view. The app's own
    // answer, without a call, says nothing about it.
    const nodeRefused = result.code === 'waystone-node-unavailable';
    const ownBudget = result.code === 'waystone-read-budget';
    // The read of a pushed change that got no answer waits like one the budget held back: a second, or until wallet-api
    // answers any other call.
    const unread = result.unanswered && newsPushed.current > newsAnswered.current;
    const readFor = readForNow(target, readyWallet.current !== target, false);
    held.current = ownBudget ? call : unread ? { readFor, registers: false, paced: true } : undefined;
    if (!ownBudget) setNodeDown(nodeRefused);
    if (WAYSTONE_STOPPING_CODES.has(result.code)) return stop(target, result.code);
    // Where the refusal names `retryAfter` in wallet-api's error body (as the adapter passes it on), the poll waits at
    // least that long (Try again stays the user's). The app's own budget names no time to wait for: what it holds back
    // listens for its room (`held`).
    const { retryAfter } = result;
    let wait: number | undefined;
    if (!ownBudget && typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter > 0) {
      wait = Math.min(retryAfter * 1000, WAYSTONE_RETRY_AFTER_MAX_MS);
      pollNotBefore.current = waystoneNow() + wait;
      if (!nodeRefused) followNotBefore.current = pollNotBefore.current;
    }
    // While reads only pause because the last ones got no answer, the notice of that refusal stays.
    if (!result.backoff) setNotice({ text: WAYSTONE_ERROR_TEXT[result.code], retryAfter });
    // A refusal that no repetition changes ends the delivery of what was announced, as on the Bitcoin screens: a change
    // only a timer finds later is named as a defect (noteNews).
    if (liveReadRefused(result)) newsAnswered.current = asked;
    repeatOwed(target, asked, wait, nodeRefused);
  }

  // The read or start that news asked for was refused: it is repeated by itself until an answer is shown. Where the app's
  // own budget held it back, as soon as there is room for it, whether or not anybody is owed its answer; else when wallet-api's `retryAfter` (`wait`) has passed, or
  // with the delays of every live read (liveRetryDelay), and a start that keeps failing with the pace of the table at
  // WAYSTONE_CALL_BUDGET. The event has arrived already, so this wait is no first cause (CONTRIBUTING.md, hard rule, points
  // 1 and 3). The next read, whatever asked for it, replaces it. Hidden or offline nothing is sent: the live updates ask
  // again on the return.
  function repeatOwed(target: WaystoneWallet, asked: number, wait: number | undefined, nodeRefused: boolean): void {
    stopRepeat.current?.();
    if (held.current) return listenHeld(target);
    if (newsAsked.current === newsAnswered.current) return;
    const { accountId } = session.current;
    const again = () => {
      if (document.visibilityState !== 'hidden' && isOnline()) follow(target);
    };
    let delay: number;
    let earlier = 0;
    if (startWrote.current) {
      delay = wait ?? liveRetryDelay(refusedWrites.current);
      // wallet-api's own wait for too many calls is kept to as it is.
      if (wait === undefined || nodeRefused) earlier = refusedWrites.current;
      refusedWrites.current += 1;
    } else {
      delay = wait ?? liveRetryDelay(refusals.current);
      // News that came during the refused read has had no try of its own yet.
      if (newsAsked.current === asked) refusals.current += 1;
    }
    stopRepeat.current = whenWaystoneRoom(
      accountId,
      readForNow(target, readyWallet.current !== target, false),
      again,
      // An earlier wait of wallet-api for too many calls still holds after a refusal that names none (Try again).
      {
        wallet: target,
        repeat: { earlier, asked: true },
        notBefore: Math.max(waystoneNow() + delay, followNotBefore.current),
      },
    );
  }

  // The one place that waits for the room of the call that is held (`held`), once however often it is asked to. Where the
  // room comes while the page is hidden or offline nothing is sent and the call stays held: the page listens again when
  // it shows, and the timer does (below).
  function listenHeld(target: WaystoneWallet): void {
    if (!held.current || listening.current || live.current !== target) return;
    const { readFor, registers, paced } = held.current;
    listening.current = true;
    const stopListening = whenWaystoneRoom(
      session.current.accountId,
      readFor,
      () => {
        listening.current = false;
        if (document.visibilityState === 'hidden' || !isOnline()) return;
        if (readFor === 'timer') timerAsked.current = true;
        if (readFor === 'repeat') startRepeats.current += 1;
        // It goes out now, and only a new refusal holds it again: nobody listens for it a second time.
        held.current = undefined;
        follow(target);
      },
      { wallet: target, registers, paced, notBefore: followNotBefore.current },
    );
    stopRepeat.current = () => {
      listening.current = false;
      stopListening();
    };
  }

  function askForNews(): void {
    newsAsked.current += 1;
    refusals.current = 0;
  }

  // The row of the table at WAYSTONE_CALL_BUDGET the next read belongs to; `first`: the first read of a start.
  function readForNow(target: WaystoneWallet, first: boolean, byTimer: boolean): WaystoneReadFor {
    const pushed = newsPushed.current > newsAnswered.current;
    if (readyWallet.current === target) {
      if (nextReadFor.current) return nextReadFor.current;
      if (pushed) return 'push';
      return byTimer ? 'timer' : 'focus';
    }
    if (!first) return 'startEnd';
    if (userStarts.current > 0) return 'open';
    return pushed ? 'pushStart' : 'repeat';
  }

  // `legacy`: the first read of an open, where an answer that names another address than the wallet's (the package
  // refuses it as `waystone-live-address-mismatch`, for an account that still holds an earlier address) is no refusal but
  // the cue to register the current address first. The adapter has checked wallet-api's rules generation before that.
  // `keepNotice`: a read inside a start the poll repeats leaves the shown refusal, the node-down view and their Try again
  // in place; the start sets both from the account once it ended ready, or a new refusal replaces them.
  async function read(
    target: WaystoneWallet,
    legacy = false,
    keepNotice = false,
  ): Promise<WaystoneAccount | 'legacy' | undefined> {
    if (reading.current === target) return undefined;
    reading.current = target;
    if (readAgain.current === target) readAgain.current = undefined;
    // This read answers a change that still waits for one, too.
    stopWaiting();
    const asked = newsAsked.current;
    const byTimer = timerAsked.current;
    timerAsked.current = false;
    const readFor = readForNow(target, legacy, byTimer);
    if (readFor === 'open') userStarts.current -= 1;
    if (readFor === 'user' || readFor === 'payment') nextReadFor.current = undefined;
    let result: Awaited<ReturnType<WaystoneWallet['account']>>;
    try {
      result = await target.account(readFor);
    } finally {
      if (reading.current === target) reading.current = undefined;
      followUp(target);
    }
    if (live.current !== target) return undefined;
    if (result.kind === 'error' && legacy && result.code === 'waystone-live-address-mismatch') return 'legacy';
    if (result.kind === 'error') {
      // A read or start of the user that the app's own budget held back was not tried: it stays the user's. The read after
      // a payment that was refused otherwise is repeated once as one of Try again.
      const untried = result.code === 'waystone-read-budget';
      if (untried && readFor === 'open') userStarts.current += 1;
      if (untried && (readFor === 'user' || readFor === 'payment')) nextReadFor.current ??= readFor;
      if (!untried && readFor === 'payment') nextReadFor.current ??= 'user';
      refused(target, result, asked, { readFor, registers: false });
      return undefined;
    }
    // Only the shared mode is the network this wallet offers; any other mode hides it before anything is registered.
    if (waystoneMode(result.value) !== 'shared') {
      stop(target, undefined);
      return undefined;
    }
    pollNotBefore.current = 0;
    followNotBefore.current = 0;
    refusals.current = 0;
    held.current = undefined;
    // News only a timer asked for, the safety poll's or the fallback's, was announced by no event (CONTRIBUTING.md, hard
    // rule, point 6), unless one is still owed its answer or came while this read ran.
    noteNews(accountSeen, waystoneNews(result.value), byTimer && newsAsked.current === newsAnswered.current);
    // The news of a start is answered once it ended ready: until then the page shows no account.
    if (readyWallet.current === target) newsAnswered.current = asked;
    setAccount(result.value);
    if (!keepNotice) {
      setNodeDown(!waystoneNodeUp(result.value));
      setNotice(undefined);
    }
    return result.value;
  }

  function stopWaiting(): void {
    clearTimeout(eventTimer.current);
    eventTimer.current = undefined;
    stopRepeat.current?.();
  }

  function followLater(wait: number, run: () => void): void {
    stopWaiting();
    eventTimer.current = setTimeout(() => {
      eventTimer.current = undefined;
      run();
    }, wait);
  }

  // Something changed (an event of wallet-api, a payment of this page): the account of a ready wallet is read again, and
  // a wallet whose start has not ended ready starts again, so an event that says the node answers ends a refused
  // registration at once. A change that comes while a read or the start runs is followed once after it, and one that
  // comes while wallet-api's `retryAfter` holds, once that has passed.
  function follow(target: WaystoneWallet): void {
    if (live.current !== target) return;
    if (reading.current === target || starting.current === target) {
      readAgain.current = target;
      return;
    }
    if (followNotBefore.current > waystoneNow()) {
      // Held like a call without room, never by a timer of its own: one that long stands still while the device sleeps,
      // and the changes that come meanwhile would wait for it.
      const starts = readyWallet.current !== target;
      const registers = starts && held.current?.registers === true;
      stopWaiting();
      held.current = { readFor: readForNow(target, starts, false), registers };
      listenHeld(target);
    } else if (readyWallet.current === target) void read(target);
    else void start(target, true);
  }

  // Follows the change that came meanwhile, after the answer of the read or start that has just ended is taken in.
  function followUp(target: WaystoneWallet): void {
    if (readAgain.current !== target || starting.current === target) return;
    readAgain.current = undefined;
    void Promise.resolve().then(() => follow(target));
  }

  // An event of wallet-api, followed at once, or WAYSTONE_EVENT_GAP_MS after the last one that was. An event that is
  // already going to be followed (the timer, or the one more read after the running one) asks for nothing more.
  function followEvent(target: WaystoneWallet): void {
    if (eventTimer.current !== undefined || readAgain.current === target) return;
    const wait = eventFollowed.current + WAYSTONE_EVENT_GAP_MS - waystoneNow();
    if (wait > 0) return followLater(wait, () => followEvent(target));
    eventFollowed.current = waystoneNow();
    follow(target);
  }

  // The account first, then the wallet's stable address: its registration (on every open of the unlocked wallet, after a
  // sign-in, a new wallet or a reload alike) is what lets wallet-api pay the welcome grant of a new wallet. The account
  // is read again after it, and only an answer in the shared mode makes Waystone ready.
  //
  // An account that holds an address of an earlier generation: wallet-api answers it with `address: null`, a balance of
  // 0, no coins and no incoming outputs until the current address is registered, and the package passes that answer on;
  // the start then registers the current address as for a new wallet, and wallet-api replaces the earlier one with it
  // once. Its coins stay on the old chain, whether the account gets the welcome grant of the new generation is
  // wallet-api's decision (a grant it names `retired` is shown as one of an earlier address), and the app offers nothing
  // of the earlier key. A wallet-api that names the earlier address instead is
  // refused by the package as another address, which the first read takes as the same cue (`legacy`). A stable address
  // wallet-api does not replace is locked (409 WaystoneStableAddressLocked), which stops Waystone and replaces nothing.
  //
  // One start of a wallet at a time: the poll may start a wallet whose start has not ended ready yet (below), and a
  // second start while the first one runs would only register the same address twice.
  //
  // `fromPoll`: the poll repeats the start of a wallet that has not ended ready; its reads keep the shown refusal and the
  // node-down view, so the alert or the node-down note and its Try again stay in place (and keep their focus) until the
  // start ended ready or was refused again.
  async function start(target: WaystoneWallet, fromPoll = false): Promise<void> {
    if (starting.current === target) return;
    starting.current = target;
    startWrote.current = false;
    const startFor = readForNow(target, true, fromPoll);
    try {
      const first = await read(target, true, fromPoll);
      if (!first || live.current !== target) return;
      startWrote.current = true;
      let asked = newsAsked.current;
      const registered = await target.address();
      if (live.current !== target) return;
      if (registered.kind === 'error') {
        // The app's own budget held the start back before its registration, for that write or for its reads: nothing was
        // written, and a start of the user stays the user's.
        if (registered.code === 'waystone-read-budget') {
          startWrote.current = false;
          if (startFor === 'open') userStarts.current += 1;
        }
        return refused(target, registered, asked, { readFor: startFor, registers: registered.registers === true });
      }
      setAddress(registered.value);
      // What this registration changed is the page's own doing: the next answer is compared with nothing, so that a timer
      // that reads it after a refusal names no lost event (noteNews).
      accountSeen.current = undefined;
      asked = newsAsked.current;
      const account = await read(target, false, fromPoll);
      if (!account || account === 'legacy' || live.current !== target) return;
      setNodeDown(!waystoneNodeUp(account));
      setNotice(undefined);
      readyWallet.current = target;
      newsAnswered.current = asked;
      startRepeats.current = 0;
      startWrote.current = false;
      refusedWrites.current = 0;
      setPhase({ step: 'ready' });
    } finally {
      if (starting.current === target) starting.current = undefined;
      followUp(target);
    }
  }

  // The review, then the wallet's standard confirmation for the payment the package checked. Its answer goes back to the
  // package, which hands it to wallet-api's submit.
  const confirm: WaystoneConfirm = async (payment) => {
    gateFailure.current = undefined;
    const handler = review.current;
    if (!handler) throw new ReviewCancelled();
    await handler(payment);
    try {
      const confirmation: WalletSubmitConfirmation | undefined = await createWalletClient().waystoneConfirmation(
        session.current,
      )(payment);
      // No confirmation: this tab reads the feature as off. Should the package need one all the same (its config says
      // on), it refuses before signing, and this text says why.
      if (confirmation === undefined) gateFailure.current = WAYSTONE_CONFIRMATION_STATE_CHANGED;
      return confirmation;
    } catch (error) {
      gateFailure.current = passkeyErrorMessage(error);
      throw error;
    }
  };

  // One Waystone wallet per session and key ring while the switch is on; another session, a lock, the switch going off
  // or leaving the wallet ends its use.
  useEffect(() => {
    // A quiet reopen keeps what is shown (open Send steps with their text stay); the new wallet registers the same stable
    // address again (no new grant: wallet-api pays it once per account) and reads the account. Only the open that the
    // fresh config asked for is quiet, and only for the session and key ring it was asked for.
    const asked = reopenQuietly.current;
    const quiet = asked !== undefined && asked.token === token && asked.keys === keys;
    reopenQuietly.current = undefined;
    setOpenedFor({ token, keys });
    if (!switchedOn) {
      setPhase({ step: 'hidden' });
      return;
    }
    const opened = openWaystoneWallet({
      api: api.current,
      config: loadedWalletConfig(),
      keys,
      // Every session of one account shares wallet-api's limits.
      accountId: session.current.accountId,
      confirm,
    });
    if (opened.kind === 'unavailable') {
      setPhase({ step: 'hidden' });
      return;
    }
    const target = opened.wallet;
    live.current = target;
    setWallet(target);
    // A new wallet repeats its start from the first wait again.
    startRepeats.current = 0;
    userStarts.current = 2;
    if (!quiet) {
      // wallet-api's wait belongs to the account of the session it named; another session or key ring starts without it,
      // and owes nothing of what was asked for the earlier one.
      pollNotBefore.current = 0;
      followNotBefore.current = 0;
      newsAnswered.current = newsAsked.current;
      timerAsked.current = false;
      nextReadFor.current = undefined;
      refusals.current = 0;
      held.current = undefined;
      refusedWrites.current = 0;
      accountSeen.current = undefined;
      setPhase({ step: 'loading' });
      setAccount(undefined);
      setAddress(undefined);
      setNotice(undefined);
      setNodeDown(false);
    }
    void start(target);
    return () => {
      stopWaiting();
      if (live.current === target) {
        live.current = undefined;
        target.dispose();
      }
      setWallet(undefined);
    };
  }, [token, keys, switchedOn, configRead]);

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // A call that was held when the page was hidden listens for its room again.
  useEffect(() => {
    if (wallet && visible) listenHeld(wallet);
  }, [wallet, visible]);

  // wallet-api sends an event when the account changes (an address, payment, grant or output, or the state of the node),
  // and every refresh of the open wallet that may concern Waystone raises the version: it is followed at once, whether the
  // wallet is ready or its start was refused.
  useEffect(() => {
    if (followedVersion.current === version) return;
    followedVersion.current = version;
    if (liveVersionPolled()) timerAsked.current = true;
    else askForNews();
    if (waystoneVersionPushed()) newsPushed.current = newsAsked.current;
    if (live.current) followEvent(live.current);
  }, [version]);

  // The timer is the fallback, never the way of a change while an event stream runs (it has its own safety poll while it
  // is down): it runs for a session without a stream, where a change it finds is logged as a defect of the event path, and
  // after a refusal to repeat what was refused. What an event asked for does not wait for it (repeatOwed).
  // The account is read again WAYSTONE_POLL_MS after the last read ended, while the page is visible and the address is
  // registered, so two reads never overlap; after a refusal with `retryAfter` not before wallet-api admits the next one.
  // The wait of wallet-api is read when the timer fires, not when it was set: a read in between (the one after a payment,
  // Try again) may have set a later one, or cleared it with an answer. While it holds, the timer only checks it again,
  // at most WAYSTONE_POLL_MS later, so a cleared wait is noticed within one interval and no long timer is left behind.
  // A hidden page reads nothing (its event ends the wait; a timer that fires before it only checks again). Locked, left
  // or stopped, the wait ends and nothing is read.
  // Before the first start ended ready, the timer runs only while that start was refused without stopping Waystone (a
  // notice shows, with Try again), and then repeats the start: read, registration of the same address, read. It never
  // reads alone, signs or sends anything there.
  // A repeated start registers again, a live write of wallet-api's smaller budget: its waits grow (the start pace of the
  // table at WAYSTONE_CALL_BUDGET) until a start ends ready or another wallet opens; the reads of a ready wallet keep
  // WAYSTONE_POLL_MS. What the app's own budget held back does not go out by this timer but as soon as there is room for
  // it (listenHeld).
  const startRefused = phase.step === 'loading' && notice !== undefined;
  const timerNeeded = phase.step === 'ready' && (!streamRuns || notice !== undefined);
  useEffect(() => {
    if (!wallet || !visible || (!timerNeeded && !startRefused)) return;
    let ended = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopListening: (() => void) | undefined;
    const schedule = (wait: number) => {
      timer = setTimeout(tick, wait);
    };
    const next = (): void => {
      if (ended) return;
      if (held.current) return whileHeld();
      if (readyWallet.current === wallet) return schedule(WAYSTONE_POLL_MS);
      const repeat = { earlier: startRepeats.current, asked: false };
      stopListening = whenWaystoneRoom(session.current.accountId, readForNow(wallet, true, true), tick, { repeat });
    };
    // What is held goes out by itself (listenHeld): the timer only sees to it that it listens, and begins its own wait
    // once nothing is held any more.
    const whileHeld = (): void => {
      if (!held.current) return next();
      listenHeld(wallet);
      timer = setTimeout(whileHeld, WAYSTONE_POLL_MS);
    };
    const tick = () => {
      if (document.visibilityState === 'hidden') return schedule(WAYSTONE_POLL_MS);
      if (held.current) return whileHeld();
      // The read or start that runs already is the one this would ask for.
      if (reading.current === wallet || starting.current === wallet) return schedule(WAYSTONE_POLL_MS);
      const blocked = pollNotBefore.current - waystoneNow();
      if (blocked > 0) return schedule(Math.min(blocked, WAYSTONE_POLL_MS));
      // A wallet whose start has not ended ready (a refused first start, or a wallet a quiet reopen opened, which keeps
      // the phase `ready`): the poll runs that start again instead of only reading, so a failed registration is
      // repeated and never left behind a read that clears its notice (the package refuses every payment of an
      // unregistered wallet).
      timerAsked.current = true;
      if (readyWallet.current === wallet) {
        void read(wallet).then(next, next);
      } else {
        startRepeats.current += 1;
        void start(wallet, true).then(next, next);
      }
    };
    next();
    return () => {
      ended = true;
      clearTimeout(timer);
      stopListening?.();
    };
  }, [wallet, phase.step, visible, startRefused, timerNeeded]);

  // Try again shows only with a refusal or the network down, which only an opened wallet answers: the wallet is set
  // together with the phase that leaves `hidden` and stays set until the effect ends. Until this wallet's start ended
  // ready it runs the whole start again (read, registration, read: the registration of the same address changes nothing
  // at wallet-api), so a failed read after the registration, and a failed start of a wallet a quiet reopen opened, also
  // end in ready; once this wallet is ready it only reads.
  const retry = () => {
    const target = wallet as WaystoneWallet;
    setNotice(undefined);
    askForNews();
    if (readyWallet.current !== target) {
      userStarts.current = 2;
      return void start(target);
    }
    nextReadFor.current ??= 'user';
    void read(target);
  };

  return {
    session: openedFor,
    phase,
    wallet,
    account,
    address,
    notice,
    nodeDown,
    // A payment of this page: what its read finds is no news the events missed.
    follow: (target) => {
      askForNews();
      nextReadFor.current = 'payment';
      follow(target);
    },
    retry,
    stop,
    registerReview: (handler) => {
      review.current = handler;
    },
    gateText: () => gateFailure.current,
    confirmationRejected: () => createWalletClient().waystoneConfirmationRejected(session.current),
    // The package refused a payment that the gate let through without a confirmation: the gate's kept state or the
    // config the wallet was opened with is stale. Both are read again, and once wallet-api answered with a config the
    // wallet opens anew with it, in place; a failed read changes nothing (the next payment asks again). Nothing is sent
    // again by itself.
    confirmationRefused: () => {
      if (gateFailure.current !== WAYSTONE_CONFIRMATION_STATE_CHANGED) return;
      createWalletClient().waystoneConfirmationRejected(session.current);
      const before = loadedWalletConfig();
      const asked = { token: session.current.token, keys: session.current.keys };
      void refreshWalletFeatures().then(() => {
        if (loadedWalletConfig() === before) return;
        reopenQuietly.current = asked;
        setConfigRead((count) => count + 1);
      });
    },
  };
}

// The Waystone wallet once it is ready in the shared mode: its address, account and wallet.
interface ReadyWaystone {
  wallet: WaystoneWallet;
  account: WaystoneAccount;
  address: WaystoneAddress;
}

export function readyWaystone(state: WaystoneState): ReadyWaystone | undefined {
  const { phase, wallet, account, address } = state;
  if (phase.step !== 'ready' || waystoneMode(account) !== 'shared' || !wallet || !account || !address) return undefined;
  return { wallet, account, address };
}

// The Send steps on the state of a Waystone wallet that is ready.
function sendSheetOf(
  state: WaystoneState,
  ready: ReadyWaystone,
  onClose: () => void,
  onKeep: (keep: boolean) => void,
  t: Translate,
): JSX.Element {
  return (
    <SendSheet
      wallet={ready.wallet}
      balanceSats={waystoneBalance(ready.account).confirmedSats}
      registerReview={state.registerReview}
      gateText={state.gateText}
      onClose={onClose}
      onKeep={onKeep}
      onSent={() => state.follow(ready.wallet)}
      onStop={(code) => state.stop(ready.wallet, code)}
      onConfirmationRejected={state.confirmationRejected}
      onConfirmationRefused={state.confirmationRefused}
      t={t}
    />
  );
}
