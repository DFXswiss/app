import type { WalletSubmitConfirmation } from '@dfx.swiss/core';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { QrBasic } from '../../payment/qr-code';
import {
  openWaystoneWallet,
  WAYSTONE_DESTINATION,
  WAYSTONE_FEATURE,
  WAYSTONE_MIN_SATS,
  waystoneBalance,
  waystoneEnvironmentAllowed,
  waystoneExplorerLink,
  waystoneGrantRetired,
  waystoneMode,
  waystoneWelcomeGrant,
  waystoneIncoming,
  type WaystoneAccount,
  type WaystoneAddress,
  type WaystoneConfirm,
  type WaystoneConfirmable,
  type WaystoneErrorCode,
  type WaystoneIncoming,
  type WaystonePayment,
  type WaystoneSent,
  type WaystoneWallet,
  type WaystoneWelcomeGrant,
} from '../../../util/waystone-wallet';
import { ADDRESS_COPIED, TXID_COPIED, useCopyFeedback } from './passkey-copy';
import { passkeyErrorMessage } from './passkey-error-text';
import type { OpenPasskey } from './passkey-session';
import PasskeySheet from './passkey-sheet';
import {
  CopyStatus,
  PasskeyRecipientCapture,
  SEND_RECIPIENT_TEXTS,
  type RecipientCaptureTexts,
} from './passkey-transfer';
import { loadedWalletConfig, refreshWalletFeatures, useWalletFeature } from './passkey-wallet-features';
import type { PasskeyTx } from './passkey-wallet-history';
import { setWaystoneReady, useWaystoneReady, type WaystoneSheet } from './passkey-waystone-entry';
import { createWalletClient } from './wallet-client';

// Waystone as a network of the main wallet (/wallet, owner decision of 2026-12-18): the wallet's own stable Waystone
// address, its balance from the coins wallet-api reports from the chain, Receive (QR code, copy, share), Send (recipient
// typed, pasted or scanned, amount, the review of the payment the package checked with its fee, the wallet's standard
// payment confirmation, the submission) and the payments with their status and links to the explorer of waystone.info.
//
// It shows only on the home page of an open, unlocked wallet, never offline, and only where util/waystone-wallet.ts opens
// the wallet's stable Waystone wallet (DEV, switch waystoneRegtest, the package's WaystoneTripleWallet: secp256k1 +
// P-521 + SHRINCS, the only identity, hard cut of 2026-12-20). While the package makes its keys the section says it
// loads. It reads the account first and goes on only when the answer names the shared mode, the official public test
// network of waystone.info: then it registers the wallet's address (wallet-api pays the welcome grant of a new wallet
// once, as a real payment on the chain; never again for an account that had one). An account that still holds an
// earlier address (disposable, or the earlier single-key stable one) registers its triple address the same way:
// wallet-api answers it with no address until then (or, before the hard cut, with the earlier address, which the
// package refuses and the section takes as the cue to register first), replaces the earlier address once, and keeps its
// coins behind; the account is read again after the registration. Only an answer in the shared mode names the network;
// before it the section is the neutral "Waystone"; any other mode shows nothing. There is no faucet, no key choice and
// nothing a user claims.

type Translate = (key: string, params?: Record<string, string>) => string;

export const WAYSTONE_TITLE = 'Waystone';

/** The name of the network, shown only once wallet-api's account answer names the shared mode. */
export const WAYSTONE_NETWORK_NAME = 'Official public test network of waystone.info';

export const WAYSTONE_VALUE_LABEL = 'TEST NETWORK – no value';

export const WAYSTONE_NOTES = [
  'Test coins on this network have no value.',
  'Test coins come only from the operator of this network. There is no public faucet.',
];

/**
 * How long the section waits after one read of the account ends before it reads again, while the page is visible.
 * wallet-api admits 600 account reads per wallet account in a sliding hour (WAYSTONE_LIVE_READS_PER_HOUR,
 * DFXswiss/wallet-api src/waystone/waystone-regtest.limiter.ts) and refuses more with 429 (a refused read does not
 * count): 15 s are at most 240 reads an hour, which leaves room for a second window of the same wallet and the reads of
 * a payment. That 429 names its wait as `retryAfter` in its body (and as `Retry-After`), which the adapter passes on, so
 * the section waits at least that long.
 */
export const WAYSTONE_POLL_MS = 15_000;

/**
 * The waits between the repeats of a start that has not ended ready (a refused first start, or a quietly reopened
 * wallet), each counted from the end of the last one; after the last entry it stays at the last. Each repeat registers
 * the address again, a live write, and wallet-api admits 120 live writes per wallet account in a sliding hour, shared
 * with the prepares and submits of payments and counted also when refused (WAYSTONE_LIVE_WRITES_PER_HOUR,
 * DFXswiss/wallet-api src/waystone/waystone-regtest.limiter.ts). With these waits an hour of refusals costs at most 16
 * writes, the first start included, and 12 an hour after that, so a payment once the network is back finds its budget.
 */
export const WAYSTONE_START_REPEAT_MS: readonly number[] = [15_000, 30_000, 60_000, 120_000, 300_000];

/**
 * The longest wait the section takes from wallet-api's `retryAfter`: its window is one hour, and a longer value (or one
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

/** How long the check of a page opened directly waits before it tries again, after each failed try (at most three). */
export const WAYSTONE_PROBE_RETRY_MS: readonly number[] = [5_000, 15_000, 45_000];

export const WAYSTONE_ERROR_TEXT: Record<WaystoneErrorCode, string> = {
  'waystone-feature-disabled': 'Waystone is switched off. Nothing was sent.',
  'waystone-regtest-unavailable': 'This environment has no Waystone network. Nothing was sent.',
  'waystone-node-unavailable': 'The Waystone network cannot be reached right now. Nothing was sent.',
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
  'waystone-live-prepare-used': 'This payment was already sent once. Nothing was sent again.',
  'waystone-live-submit-refused': 'The DFX server refused the signed payment. Nothing was sent.',
  'waystone-live-prepare-mismatch': 'The prepared payment did not match your input, so nothing was signed.',
  'waystone-request-failed': 'The DFX server did not answer. Please try again in a moment.',
  'waystone-triple-unavailable': 'Waystone is not available in this environment.',
  'waystone-triple-key-type': 'Waystone failed. Nothing was sent.',
  'waystone-triple-locked': 'The wallet is locked. Open it again to use Waystone.',
  'waystone-triple-aborted': 'The wallet is locked. Open it again to use Waystone.',
  'waystone-triple-shrincs-unavailable': 'Waystone failed. Nothing was sent.',
  'waystone-triple-confirmation-refused': WAYSTONE_REVIEW_CANCELLED,
  'waystone-triple-confirmation-rejected':
    'The DFX server did not accept the confirmation of this payment. Nothing was sent. Please send it again.',
  'waystone-triple-txid-mismatch':
    'The DFX server answered another transaction than the one you confirmed. Check the payments before you send again.',
  'waystone-stable-address-locked':
    'The DFX server keeps another stable Waystone address for this wallet and does not replace it. Waystone stopped.',
  'waystone-prepare-stale':
    'This payment was prepared for an earlier address of this wallet. Nothing was sent. Please start the payment again.',
  'waystone-key-refused': 'The DFX server refused the key of this wallet. Waystone stopped.',
  failed: 'Waystone failed. Nothing was sent.',
};

// Refusals no retry can change: Waystone stops, nothing is read or sent any more.
export const WAYSTONE_STOPPING_CODES: ReadonlySet<WaystoneErrorCode> = new Set<WaystoneErrorCode>([
  'waystone-feature-disabled',
  'waystone-regtest-unavailable',
  'waystone-live-address-mismatch',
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

// The welcome grant of a new wallet (DFXswiss/wallet-api#224): its state only, never a credit. Its coins count once the
// account lists them as coins.
export const GRANT_STATUS_TEXT: Record<WaystoneWelcomeGrant['status'], string> = {
  pending: '{{sats}} sats are being prepared for this wallet.',
  queued: '{{sats}} sats were sent and wait for a block.',
  confirmed: '{{sats}} sats confirmed in block {{height}}.',
  failed: 'The starting test coins could not be sent.',
};

/**
 * A grant wallet-api names as retired (DFXswiss/wallet-api#231, hard cut): its address is not the wallet's current one.
 * wallet-api decides that from the address alone, whatever the grant's status (pending, queued, confirmed or failed),
 * and a paid output may have been spent since. So the wallet says only that the account's one grant belongs to an
 * earlier address and that no new one is available, without its status, amount or link: it is no receipt of this
 * address.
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

type Notice = { text: string; retryAfter?: number } | undefined;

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
  | { step: 'done'; sent: WaystoneSent };

/** The section's hand-over to the sheet: the sheet that is open answers the package's review. */
type ReviewHandler = (payment: WaystoneConfirmable) => Promise<void>;

class ReviewCancelled extends Error {
  constructor() {
    super(WAYSTONE_REVIEW_CANCELLED);
  }
}

const card = 'mt-3 overflow-hidden rounded-[16px] bg-dfxGray-300';
const rowClass = 'flex min-h-[60px] items-center justify-between gap-3 border-b border-dfxGray-400 px-4 py-3';
const button =
  'min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
const secondary =
  'min-h-11 rounded-[12px] border border-dfxGray-500 bg-white px-4 text-sm text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:text-dfxGray-800';
const mono = "break-all font-mono text-sm leading-[1.43] [font-feature-settings:'calt'_0]";
const small = 'text-sm leading-[1.43]';

function ErrorLine({ notice, t, id }: { notice: NonNullable<Notice>; t: Translate; id?: string }): JSX.Element {
  return (
    <p id={id} role="alert" data-testid="waystone-error" className={`mt-3 ${small} text-dfxRedBlue-400`}>
      {t(notice.text)}
      {notice.retryAfter !== undefined && (
        <span className="block">
          {t('Please try again in {{seconds}} seconds.', { seconds: String(notice.retryAfter) })}
        </span>
      )}
    </p>
  );
}

// The link of a transaction on the explorer of waystone.info; `url` is only ever an answer of waystoneExplorerLink.
function ExplorerLink({
  url,
  testId,
  t,
}: {
  url: string | undefined;
  testId: string;
  t: Translate;
}): JSX.Element | null {
  if (!url) return null;
  return (
    <a
      data-testid={testId}
      className="shrink-0 text-sm text-dfxBlue-800 underline"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {t('Explorer')}
    </a>
  );
}

function PaymentRow({
  payment,
  account,
  t,
}: {
  payment: WaystonePayment;
  account: WaystoneAccount;
  t: Translate;
}): JSX.Element {
  const status =
    payment.status === 'confirmed' && payment.height !== null
      ? t('Confirmed in block {{height}}', { height: String(payment.height) })
      : t(PAYMENT_STATUS_TEXT[payment.status] ?? payment.status);
  return (
    <li data-testid="waystone-payment" data-status={payment.status} className={rowClass}>
      <div className="min-w-0">
        <b className="font-semibold">{t('Sent')}</b>
        <p className={`${small} ${payment.status === 'rejected' ? 'text-dfxRedBlue-400' : 'text-dfxBlue-400'}`}>
          {status}
          {/* A rejection reason is wallet-api's own text, shown as it is. */}
          {payment.reason && <span className="block">{payment.reason}</span>}
        </p>
        <p className={mono}>
          <span className="sr-only">{t('Transaction ID')}: </span>
          {payment.txid}
        </p>
      </div>
      <ExplorerLink url={waystoneExplorerLink(account, 'tx', payment.txid)} testId="waystone-payment-link" t={t} />
    </li>
  );
}

function ReceiveSheet({ address, onClose, t }: { address: string; onClose: () => void; t: Translate }): JSX.Element {
  const { copy, feedback } = useCopyFeedback();
  const share = (navigator as Partial<Pick<Navigator, 'share'>>).share;
  return (
    <PasskeySheet title={t('Receive on Waystone')} onClose={onClose}>
      <div data-testid="waystone-receive" className="flex flex-col items-center gap-3">
        <div className="w-full max-w-[240px]" data-testid="waystone-receive-qr">
          <QrBasic data={address} frame={false} />
        </div>
        <p data-testid="waystone-receive-address" className={`${mono} text-center`}>
          {address}
        </p>
        <p className={`${small} text-center text-dfxGray-800`}>
          {t('Only Waystone test coins can be received at this address. They have no value.')}
        </p>
        <div className="flex w-full gap-3">
          <button type="button" className={`${secondary} flex-1`} onClick={() => void copy(address, ADDRESS_COPIED)}>
            {t('Copy')}
          </button>
          {typeof share === 'function' && (
            <button
              type="button"
              className={`${secondary} flex-1`}
              onClick={() => void share.call(navigator, { text: address }).catch(() => undefined)}
            >
              {t('Share')}
            </button>
          )}
        </div>
        <CopyStatus feedback={feedback} text={t} testId="waystone-receive-copy-status" />
      </div>
    </PasskeySheet>
  );
}

function SendSheet({
  wallet,
  balanceSats,
  registerReview,
  gateText,
  onClose,
  onSent,
  onStop,
  onConfirmationRejected,
  onConfirmationRefused,
  t,
  inline = false,
}: {
  // Expert mode: the steps render on the wallet's Send page itself (after its network choice), not in a sheet over it.
  inline?: boolean;
  wallet: WaystoneWallet;
  balanceSats: number;
  registerReview: (handler: ReviewHandler | undefined) => void;
  // The text of the last failed confirmation (passkey or password), read once the package refused the payment.
  gateText: () => string | undefined;
  onClose: () => void;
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
  // The sheet ignores an answer that comes after it was closed; a review still open is cancelled then.
  const alive = useRef(true);
  const openReview = useRef<PendingReview | undefined>(undefined);

  useEffect(() => {
    registerReview(
      (payment) =>
        // Only the open sheet answers: it unregisters this handler before it closes.
        new Promise<void>((resolve, reject) => {
          const review: PendingReview = {
            payment,
            confirm: () => {
              openReview.current = undefined;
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
  // The review and the result take the focus when they appear, so a screen reader announces them.
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const doneHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (stage.step === 'review') reviewHeading.current?.focus();
    if (stage.step === 'done') doneHeading.current?.focus();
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
    // What the answer means for the wallet holds also when the sheet was closed meanwhile; only the sheet's own view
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
      if (code === 'waystone-triple-txid-mismatch') onSent();
      setStage(code === 'waystone-live-destination-invalid' ? { step: 'recipient' } : { step: 'amount', destination });
      if (code === 'waystone-live-amount-invalid') setInvalidAmount(true);
      const text =
        code === 'waystone-triple-confirmation-refused'
          ? (gateText() ?? WAYSTONE_ERROR_TEXT[code])
          : WAYSTONE_ERROR_TEXT[code];
      setNotice({ text, retryAfter: result.retryAfter });
      return;
    }
    setStage({ step: 'done', sent: result.value });
    onSent();
  }

  function close(): void {
    // While the payment is checked or the confirmation runs, the sheet stays open (also on Escape, which the sheet
    // passes on while busy), so its result is not lost. Closing it during the review cancels it: nothing is signed.
    if (busy) return;
    openReview.current?.cancel();
    onClose();
  }

  const content = (
    <div data-testid="waystone-send" data-stage={stage.step}>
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
            className={`${button} mt-4`}
            disabled={busy || amount.trim() === ''}
            onClick={() => void send(stage.destination)}
          >
            {stage.step === 'checking' ? t('Checking the payment …') : t('Continue')}
          </button>
        </div>
      )}
      {(stage.step === 'review' || stage.step === 'confirming') && (
        <section aria-labelledby="waystone-review-title">
          <h3 id="waystone-review-title" ref={reviewHeading} tabIndex={-1} className="text-base font-bold">
            {t('Check the payment')}
          </h3>
          {(() => {
            const payment = stage.step === 'review' ? stage.review.payment : stage.payment;
            return (
              <dl data-testid="waystone-review" className={card}>
                <div className={rowClass}>
                  <dt>{t('To')}</dt>
                  <dd className={`${mono} text-right`}>{payment.destination}</dd>
                </div>
                <div className={rowClass}>
                  <dt>{t('Amount')}</dt>
                  <dd>{t('{{sats}} sats', { sats: String(payment.amountSats) })}</dd>
                </div>
                <div className={rowClass}>
                  <dt>{t('Network fee')}</dt>
                  <dd data-testid="waystone-review-fee">{t('{{sats}} sats', { sats: String(payment.feeSats) })}</dd>
                </div>
                <div className={rowClass}>
                  <dt className="font-semibold">{t('Total')}</dt>
                  <dd className="font-semibold">
                    {t('{{sats}} sats', { sats: String(payment.amountSats + payment.feeSats) })}
                  </dd>
                </div>
                <div className={rowClass}>
                  <dt>{t('Change back to this wallet')}</dt>
                  <dd data-testid="waystone-review-change">
                    {t('{{sats}} sats', { sats: String(payment.changeSats) })}
                  </dd>
                </div>
                <div className={rowClass}>
                  <dt>{t('Transaction ID')}</dt>
                  <dd className={`${mono} text-right`}>{payment.txid}</dd>
                </div>
              </dl>
            );
          })()}
          <p className={`mt-3 ${small} text-dfxGray-800`}>
            {t('Test coins without value. Your wallet asks you to confirm before anything is signed.')}
          </p>
          {stage.step === 'review' ? (
            <div className="mt-4 flex flex-col gap-3">
              <button type="button" data-testid="waystone-confirm" className={button} onClick={stage.review.confirm}>
                {t('Confirm and send')}
              </button>
              <button type="button" className={secondary} onClick={stage.review.cancel}>
                {t('Cancel')}
              </button>
            </div>
          ) : (
            <p role="status" className={`mt-4 ${small}`}>
              {t('Waiting for your confirmation …')}
            </p>
          )}
        </section>
      )}
      {stage.step === 'done' && (
        <section aria-labelledby="waystone-sent-title">
          {/* A heading (no role of its own): it takes the focus when it appears, which announces it. */}
          <h3 id="waystone-sent-title" ref={doneHeading} tabIndex={-1} className="text-base font-bold">
            {t('The payment is pending.')}
          </h3>
          <p className={`mt-2 ${small}`}>
            {t('It shows as confirmed once the Waystone network includes it in a block.')}
          </p>
          <p data-testid="waystone-sent-txid" className={`mt-3 ${mono}`}>
            <span className="sr-only">{t('Transaction ID')}: </span>
            {stage.sent.confirmedTxid}
          </p>
          <button
            type="button"
            className={`${secondary} mt-3`}
            onClick={() => void copy(stage.sent.confirmedTxid, TXID_COPIED)}
          >
            {t('Copy')}
          </button>
          <CopyStatus feedback={feedback} text={t} testId="waystone-sent-copy-status" />
          <button type="button" className={`${button} mt-4`} onClick={onClose}>
            {t('Done')}
          </button>
        </section>
      )}
      {notice && <ErrorLine notice={notice} t={t} id="waystone-send-error" />}
    </div>
  );
  if (inline) {
    return (
      <div data-testid="waystone-send-inline" className="px-4 pb-4">
        {content}
      </div>
    );
  }
  return (
    <PasskeySheet title={t('Send on Waystone')} onClose={close} busy={busy}>
      {content}
    </PasskeySheet>
  );
}

interface PasskeyWaystoneProps {
  // The open wallet session; its wallet-api calls carry its token, its key ring opens the stable Waystone key.
  open: OpenPasskey;
  // The `useWalletApi` client of that session.
  walletApi: unknown;
  busy?: boolean;
  // Switch walletExpertMode: Receive and Send of the section open the wallet's own Receive and Send pages with Waystone
  // chosen (the one receive flow of every network) instead of the section's own sheets.
  onAction?: (sheet: WaystoneSheet) => void;
  // Switch walletExpertMode: what shows in place of the section where the wallet offers no Waystone (another
  // environment, wallet-api's switch off, another mode), so Testnet always names its network.
  fallback?: JSX.Element;
}

/**
 * The network choice of the wallet's primary Receive and Send pages: Bitcoin, the page itself, and Waystone next to it,
 * shown only online and only for the session whose Waystone the home section verified (shared mode, address
 * registered; passkey-waystone-entry.ts). Waystone opens its Receive or Send sheet right on this page, over it, so the
 * page and its way back stay as they are; closing the sheet returns to the page. Without it the page is exactly as
 * before.
 */
export function PasskeyWaystoneChoice({
  open,
  walletApi,
  sheet,
  bitcoinLabel,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  sheet: WaystoneSheet;
  // The wallet's own name of its Bitcoin network, translated.
  bitcoinLabel: string;
}): JSX.Element | null {
  const { translate } = useSettingsContext();
  const ready = useWaystoneReady(open.token);
  const [active, setActive] = useState(false);
  if (!waystoneEnvironmentAllowed()) return null;
  // A page opened directly or reloaded, before the home section ran in this tab: the page verifies the session itself
  // (shared mode, address registered), which sets the same mark, and offers Waystone once it holds.
  if (!ready && !active) return <WaystoneProbe open={open} walletApi={walletApi} />;
  // Both chips centre their label the same way: the page's network is a span, Waystone a button.
  const chip = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 py-2 text-sm';
  // The choice and its sheet (a child of it) render on a Receive or Send page, outside the wallet's own font scope of
  // /wallet: they take the wallet's font themselves, so the sheet looks as it does on /wallet.
  return (
    <div
      role="group"
      aria-label={translate('screens/home', 'Network')}
      data-testid="waystone-choice"
      className="flex shrink-0 items-center justify-center gap-2 px-5 pb-3 [font-family:var(--passkey-font)]"
    >
      {/* The page's own network: no control, it only says where the user is (until Waystone is chosen). */}
      <span aria-current={active ? undefined : 'true'} className={`${chip} bg-dfxBlue-800 text-white`}>
        {bitcoinLabel}
      </span>
      <button
        type="button"
        aria-pressed={active}
        data-testid="waystone-choice-waystone"
        className={`${chip} border border-dfxGray-500 bg-white text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800`}
        onClick={() => setActive(true)}
      >
        {translate('screens/home', WAYSTONE_TITLE)}
      </button>
      {active && <WaystonePageSheet open={open} walletApi={walletApi} sheet={sheet} onClose={() => setActive(false)} />}
    </div>
  );
}

// The check of a Receive or Send page opened before the home section ran: the session's Waystone wallet, opened and
// verified as the section does it (it marks the session ready in the shared mode), with nothing to show.
// A refusal that does not stop Waystone (the server or the network did not answer) is tried again after a wait, at most
// WAYSTONE_PROBE_RETRY_MS.length times per session; a new session starts its own count, and leaving the page ends the wait.
function WaystoneProbe({ open, walletApi }: { open: OpenPasskey; walletApi: unknown }): null {
  // Each refusal is a new notice (the network down is one as well); Try again clears it before it reads.
  const { notice, retry } = useWaystone(open, walletApi, { step: 'hidden' }, false);
  const tries = useRef({ token: open.token, count: 0 });
  if (tries.current.token !== open.token) tries.current = { token: open.token, count: 0 };
  useEffect(() => {
    if (!notice) return;
    const count = tries.current.count;
    if (count >= WAYSTONE_PROBE_RETRY_MS.length) return;
    const timer = setTimeout(() => {
      tries.current.count = count + 1;
      retry();
    }, WAYSTONE_PROBE_RETRY_MS[count]);
    return () => clearTimeout(timer);
  }, [notice, open.token]);
  return null;
}

// The Waystone sheet of a Receive or Send page: it opens the session's Waystone wallet as the section does, says so while
// it loads or when it cannot, and shows the Receive or Send sheet once Waystone is ready in the shared mode. With the
// switch walletExpertMode the Send page opens it for the network choice Waystone (passkey-network-receive.tsx).
export function WaystonePageSheet({
  open,
  walletApi,
  sheet,
  onClose,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  sheet: WaystoneSheet;
  onClose: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t: Translate = (key, params) => translate('screens/home', key, params);
  // Loading from the start: the sheet was asked for, so it says so until the wallet answers.
  const state = useWaystone(open, walletApi, { step: 'loading' });
  const readyState = readyWaystone(state);
  if (readyState && sheet === 'receive') {
    return <ReceiveSheet address={readyState.address.address} onClose={onClose} t={t} />;
  }
  if (readyState) return sendSheetOf(state, readyState, onClose, t);
  const { phase, notice } = state;
  return (
    <PasskeySheet title={t(sheet === 'receive' ? 'Receive on Waystone' : 'Send on Waystone')} onClose={onClose}>
      <div data-testid="waystone-page-sheet">
        {phase.step === 'stopped' ? (
          <p role="alert" className={`${small} text-dfxRedBlue-400`}>
            {t(WAYSTONE_ERROR_TEXT[phase.code])}
          </p>
        ) : phase.step === 'hidden' ? (
          // The session's Waystone is no longer offered (switch off, lock, another mode).
          <p role="alert" className={`${small} text-dfxRedBlue-400`}>
            {t(WAYSTONE_ERROR_TEXT['waystone-triple-unavailable'])}
          </p>
        ) : notice ? (
          <>
            <ErrorLine notice={notice} t={t} />
            <button type="button" className={`${secondary} mt-2`} onClick={state.retry}>
              {t('Try again')}
            </button>
          </>
        ) : (
          <p role="status" className={`${small} text-dfxGray-800`}>
            {t('Loading Waystone …')}
          </p>
        )}
      </div>
    </PasskeySheet>
  );
}

/**
 * What the one receive flow of every network (switch walletExpertMode, passkey-network-receive.tsx) shows for Waystone:
 * the wallet's own Waystone address once Waystone is ready in the shared mode, loading until then, the refusal with Try
 * again while the start can still end ready, and unavailable where the wallet offers no Waystone (another environment,
 * wallet-api's switch off, another mode) or Waystone stopped. The same wallet, registration and grant as the section:
 * opening the deposit registers the same address again, which pays no second grant.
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

function waystoneDeposit(state: WaystoneState): WaystoneDeposit {
  const ready = readyWaystone(state);
  if (ready) return { status: 'ready', address: ready.address.address };
  const { phase, notice } = state;
  if (phase.step === 'stopped') return { status: 'unavailable', text: WAYSTONE_ERROR_TEXT[phase.code] };
  if (phase.step === 'hidden') return { status: 'unavailable' };
  if (notice) return { status: 'error', text: notice.text, retry: state.retry };
  return { status: 'loading' };
}

/**
 * Waystone as one network of the shared Testnet of Expert mode (switch walletExpertMode): what its asset row, the common
 * history and the Send page show, from the same Waystone wallet, registration and grant as before (#2314). Every refusal
 * maps to the generic states of a network: `unavailable` where the wallet offers no Waystone (another environment,
 * wallet-api's switch off, another mode) or Waystone stopped, `error` with Try again while a start can still end ready
 * (and while the network does not answer), `loading` until then.
 */
export type WaystoneNetwork =
  | { status: 'loading' }
  | { status: 'ready'; confirmedSats: number; unconfirmedSats: number; history: PasskeyTx[] }
  | { status: 'unavailable'; text?: string }
  | { status: 'error'; text: string; retry: () => void };

// The common history's rows of Waystone: what reached the address (wallet-api's `incoming`: received, change, the
// welcome grant) and the payments the wallet sent, each with its transaction on the explorer of waystone.info. A welcome
// grant that is not an incoming output yet shows as pending (or failed); a retired one is no receipt of this address and
// shows nothing.
export function waystoneHistory(
  account: WaystoneAccount,
  address: WaystoneAddress | undefined,
  t: Translate,
  locale?: string,
): PasskeyTx[] {
  const network = t(WAYSTONE_TITLE);
  const sats = (value: number, sign: '+' | '-' | '') => `${sign}${t('{{sats}} sats', { sats: String(value) })}`;
  const rows: PasskeyTx[] = [];
  const incoming = waystoneIncoming(account);
  const grant = waystoneWelcomeGrant(account) ?? waystoneWelcomeGrant(address);
  if (grant && !waystoneGrantRetired(grant) && grant.status !== 'confirmed') {
    const listed = grant.txid !== null && grant.txid !== undefined && incoming.some((row) => row.txid === grant.txid);
    if (!listed) {
      rows.push({
        txid: grant.txid ?? undefined,
        type: 'receive',
        title: t(INCOMING_KIND_TEXT.welcomeGrant),
        date: '',
        amount: sats(grant.amountSats, '+'),
        direction: 'in',
        fiatValue: '',
        pending: grant.status !== 'failed',
        pendingLabel: 'Not confirmed yet',
        statusLabel: grant.status === 'failed' ? GRANT_STATUS_TEXT.failed : undefined,
        network,
        networkKey: 'waystone',
        href: waystoneExplorerLink(account, 'tx', grant.txid),
        kind: 'welcomeGrant',
        status: grant.status,
      });
    }
  }
  for (const payment of account.payments) {
    const created = Date.parse(payment.createdAt);
    rows.push({
      txid: payment.txid,
      type: 'send',
      title: t('Sent'),
      // A payment in a block names its block, as what reached the address does; else the day it was sent.
      date:
        payment.status === 'confirmed' && payment.height !== null
          ? t('Block {{height}}', { height: String(payment.height) })
          : Number.isFinite(created)
            ? new Date(created).toLocaleDateString(locale)
            : '',
      amount: '',
      direction: 'out',
      fiatValue: '',
      pending: payment.status === 'queued',
      pendingLabel: PAYMENT_STATUS_TEXT.queued,
      statusLabel: payment.status === 'rejected' ? PAYMENT_STATUS_TEXT.rejected : undefined,
      network,
      networkKey: 'waystone',
      href: waystoneExplorerLink(account, 'tx', payment.txid),
      kind: 'payment',
      status: payment.status,
    });
  }
  for (const row of incoming) {
    rows.push({
      txid: row.txid,
      type: 'receive',
      title: t(INCOMING_KIND_TEXT[row.kind]),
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

function waystoneNetwork(state: WaystoneState, t: Translate, locale?: string): WaystoneNetwork {
  const ready = readyWaystone(state);
  const { phase, notice, nodeDown } = state;
  if (ready && nodeDown) {
    return { status: 'error', text: WAYSTONE_ERROR_TEXT['waystone-node-unavailable'], retry: state.retry };
  }
  if (ready) {
    return {
      status: 'ready',
      ...waystoneBalance(ready.account),
      history: waystoneHistory(ready.account, ready.address, t, locale),
    };
  }
  if (phase.step === 'stopped') return { status: 'unavailable', text: WAYSTONE_ERROR_TEXT[phase.code] };
  if (phase.step === 'hidden') return { status: 'unavailable' };
  if (notice) return { status: 'error', text: notice.text, retry: state.retry };
  if (nodeDown) return { status: 'error', text: WAYSTONE_ERROR_TEXT['waystone-node-unavailable'], retry: state.retry };
  return { status: 'loading' };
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
 * Waystone on the wallet's one Send page (Expert mode, network choice Waystone): the steps of #2314 (recipient by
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
  const { translate } = useSettingsContext();
  const t: Translate = (key, params) => translate('screens/home', key, params);
  const state = useWaystone(open, walletApi, { step: 'loading' });
  const ready = readyWaystone(state);
  // A send needs the network: while it does not answer the page says so as for every other refusal.
  if (ready && !state.nodeDown) return sendSheetOf(state, ready, onDone, t, true);
  const shown = waystoneNetwork(state, t);
  return unavailable(shown.status === 'ready' ? { status: 'loading' } : shown);
}

// LOC, STG and PRD (build or page) render nothing and read nothing for Waystone.
export default function PasskeyWaystone(props: PasskeyWaystoneProps): JSX.Element | null {
  return waystoneEnvironmentAllowed() ? <WaystoneSection {...props} /> : (props.fallback ?? null);
}

/** What the section and the sheet of a Receive or Send page share: the Waystone wallet of the session and its state. */
interface WaystoneState {
  phase: Phase;
  wallet: WaystoneWallet | undefined;
  account: WaystoneAccount | undefined;
  address: WaystoneAddress | undefined;
  notice: Notice;
  nodeDown: boolean;
  read: (target: WaystoneWallet) => Promise<unknown>;
  retry: () => void;
  stop: (target: WaystoneWallet, code: WaystoneErrorCode | undefined) => void;
  registerReview: (handler: ReviewHandler | undefined) => void;
  gateText: () => string | undefined;
  confirmationRejected: () => void;
  confirmationRefused: () => void;
}

// The Waystone wallet of the open session: opened while the switch is on, the account read first, the stable address
// registered, the account read again every WAYSTONE_POLL_MS while the page is visible, and the payment confirmation.
// Another session, a lock, the switch going off or leaving the page ends its use.
// `repeatStart`: a first start that ended in a refusal Waystone does not stop at (the server or the network did not
// answer) is run again by the poll's timer, as the start of a quietly reopened wallet is; the page check passes false,
// because it tries again itself, a bounded number of times.
function useWaystone(
  open: OpenPasskey,
  walletApi: unknown,
  initial: Phase = { step: 'hidden' },
  repeatStart = true,
): WaystoneState {
  // wallet-api's switch, from the config the wallet loads once; off until it reads exactly true.
  const switchedOn = useWalletFeature(WAYSTONE_FEATURE);
  const [wallet, setWallet] = useState<WaystoneWallet>();
  // The section starts hidden until the adapter opened the wallet: nothing of Waystone flashes where it is not offered.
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
  // Not before this time (Date.now()) does the poll read again: wallet-api's `retryAfter` of the last refusal.
  const pollNotBefore = useRef(0);
  // How often the poll has repeated the start of the current wallet since its start last ended ready
  // (WAYSTONE_START_REPEAT_MS).
  const startRepeats = useRef(0);
  // The review of the open Send sheet, and the text of the last failed confirmation.
  const review = useRef<ReviewHandler | undefined>(undefined);
  const gateFailure = useRef<string | undefined>(undefined);
  const api = useRef(walletApi);
  api.current = walletApi;
  const session = useRef(open);
  session.current = open;
  const token = open.token;
  const keys = open.keys;

  function stop(target: WaystoneWallet, code: WaystoneErrorCode | undefined): void {
    if (live.current !== target) return;
    live.current = undefined;
    target.dispose();
    setWaystoneReady(undefined);
    setPhase(code ? { step: 'stopped', code } : { step: 'hidden' });
  }

  function refused(target: WaystoneWallet, result: { code: WaystoneErrorCode; retryAfter?: number }): void {
    // The newest refusal says whether the network is down: another refusal ends an earlier node-down view.
    setNodeDown(result.code === 'waystone-node-unavailable');
    if (WAYSTONE_STOPPING_CODES.has(result.code)) return stop(target, result.code);
    // Where the refusal names `retryAfter` in wallet-api's error body (as the adapter passes it on), the poll waits at
    // least that long (Try again stays the user's).
    const { retryAfter } = result;
    if (typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter > 0) {
      pollNotBefore.current = Date.now() + Math.min(retryAfter * 1000, WAYSTONE_RETRY_AFTER_MAX_MS);
    }
    setNotice({ text: WAYSTONE_ERROR_TEXT[result.code], retryAfter: result.retryAfter });
  }

  // `legacy`: the first read of an open, where an answer that names another address than the wallet's (the package
  // refuses it as `waystone-live-address-mismatch`, as a wallet-api before the hard cut answers an account that still
  // holds an earlier disposable address) is no refusal but the cue to register the triple address first.
  // `keepNotice`: a read inside a start the poll repeats leaves the shown refusal, the node-down view and their Try again
  // in place; the start sets both from the account once it ended ready, or a new refusal replaces them.
  async function read(
    target: WaystoneWallet,
    legacy = false,
    keepNotice = false,
  ): Promise<WaystoneAccount | 'legacy' | undefined> {
    if (reading.current === target) return undefined;
    reading.current = target;
    let result: Awaited<ReturnType<WaystoneWallet['account']>>;
    try {
      result = await target.account();
    } finally {
      if (reading.current === target) reading.current = undefined;
    }
    if (live.current !== target) return undefined;
    if (result.kind === 'error' && legacy && result.code === 'waystone-live-address-mismatch') return 'legacy';
    if (result.kind === 'error') {
      refused(target, result);
      return undefined;
    }
    // Only the shared mode is the network this wallet offers; any other mode hides it before anything is registered.
    if (waystoneMode(result.value) !== 'shared') {
      stop(target, undefined);
      return undefined;
    }
    pollNotBefore.current = 0;
    setAccount(result.value);
    if (!keepNotice) {
      setNodeDown(result.value.node.status === 'unavailable');
      setNotice(undefined);
    }
    return result.value;
  }

  // The account first, then the wallet's stable address: its registration (on every open of the unlocked wallet, after a
  // sign-in, a new wallet or a reload alike) is what lets wallet-api pay the welcome grant of a new wallet. The account
  // is read again after it, and only an answer in the shared mode makes Waystone ready.
  //
  // An account that still holds an earlier address (a disposable one of the old page /wallet/waystone, or the earlier
  // single-key stable one). Under the hard cut wallet-api answers it with `address: null`, a balance of 0, no coins and
  // no incoming outputs until the triple address is registered (DFXswiss/wallet-api#231), and the package passes that
  // answer on; the start then registers the triple address as for a new wallet, and wallet-api replaces the earlier
  // address with it once. Its coins stay behind, it pays no second welcome grant (an earlier grant comes back as
  // `retired`), and the app offers nothing of the earlier key. A wallet-api that names the earlier address instead is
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
    try {
      const first = await read(target, true, fromPoll);
      if (!first || live.current !== target) return;
      const registered = await target.address();
      if (live.current !== target) return;
      if (registered.kind === 'error') return refused(target, registered);
      setAddress(registered.value);
      const account = await read(target, false, fromPoll);
      if (!account || account === 'legacy' || live.current !== target) return;
      setNodeDown(account.node.status === 'unavailable');
      setNotice(undefined);
      readyWallet.current = target;
      startRepeats.current = 0;
      setPhase({ step: 'ready' });
      // The Receive and Send pages of this session offer Waystone from now on.
      setWaystoneReady(token);
    } finally {
      if (starting.current === target) starting.current = undefined;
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
    // A quiet reopen keeps what is shown (an open sheet with its text stays); the new wallet registers the same stable
    // address again (no new grant: wallet-api pays it once per account) and reads the account. Only the open that the
    // fresh config asked for is quiet, and only for the session and key ring it was asked for.
    const asked = reopenQuietly.current;
    const quiet = asked !== undefined && asked.token === token && asked.keys === keys;
    reopenQuietly.current = undefined;
    if (!switchedOn) {
      setPhase({ step: 'hidden' });
      setWaystoneReady(undefined);
      return;
    }
    const opened = openWaystoneWallet({ api: api.current, config: loadedWalletConfig(), keys, confirm });
    if (opened.kind === 'unavailable') {
      setPhase({ step: 'hidden' });
      setWaystoneReady(undefined);
      return;
    }
    const target = opened.wallet;
    live.current = target;
    setWallet(target);
    // A new wallet repeats its start from the first wait again.
    startRepeats.current = 0;
    if (!quiet) {
      // wallet-api's wait belongs to the account of the session it named; another session or key ring starts without it.
      pollNotBefore.current = 0;
      setPhase({ step: 'loading' });
      setAccount(undefined);
      setAddress(undefined);
      setNotice(undefined);
      setNodeDown(false);
    }
    void start(target);
    return () => {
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
  // A repeated start registers again, a live write of wallet-api's smaller budget: its waits grow
  // (WAYSTONE_START_REPEAT_MS) until a start ends ready or another wallet opens; the reads of a ready wallet keep
  // WAYSTONE_POLL_MS.
  const startRefused = repeatStart && phase.step === 'loading' && notice !== undefined;
  useEffect(() => {
    if (!wallet || !visible || (phase.step !== 'ready' && !startRefused)) return;
    let ended = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const interval = () =>
      readyWallet.current === wallet
        ? WAYSTONE_POLL_MS
        : WAYSTONE_START_REPEAT_MS[Math.min(startRepeats.current, WAYSTONE_START_REPEAT_MS.length - 1)];
    const schedule = (wait: number) => {
      timer = setTimeout(() => {
        if (document.visibilityState === 'hidden') return schedule(WAYSTONE_POLL_MS);
        const blocked = pollNotBefore.current - Date.now();
        if (blocked > 0) return schedule(Math.min(blocked, WAYSTONE_POLL_MS));
        const next = () => {
          if (!ended) schedule(interval());
        };
        // A wallet whose start has not ended ready (a refused first start, or a wallet a quiet reopen opened, which keeps
        // the phase `ready`): the poll runs that start again instead of only reading, so a failed registration is
        // repeated and never left behind a read that clears its notice (the package refuses every payment of an
        // unregistered wallet).
        if (readyWallet.current === wallet) {
          void read(wallet).then(next, next);
        } else {
          startRepeats.current += 1;
          void start(wallet, true).then(next, next);
        }
      }, wait);
    };
    schedule(interval());
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  }, [wallet, phase.step, visible, startRefused]);

  // Try again shows only with a refusal or the network down, which only an opened wallet answers: the wallet is set
  // together with the phase that leaves `hidden` and stays set until the effect ends. Until this wallet's start ended
  // ready it runs the whole start again (read, registration, read: the registration of the same address changes nothing
  // at wallet-api), so a failed read after the registration, and a failed start of a wallet a quiet reopen opened, also
  // end in ready; once this wallet is ready it only reads.
  const retry = () => {
    const target = wallet as WaystoneWallet;
    setNotice(undefined);
    void (readyWallet.current === target ? read(target) : start(target));
  };

  return {
    phase,
    wallet,
    account,
    address,
    notice,
    nodeDown,
    read,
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
function readyWaystone(
  state: WaystoneState,
): { wallet: WaystoneWallet; account: WaystoneAccount; address: WaystoneAddress } | undefined {
  const { phase, wallet, account, address } = state;
  if (phase.step !== 'ready' || waystoneMode(account) !== 'shared' || !wallet || !account || !address) return undefined;
  return { wallet, account, address };
}

// The Send sheet on the state of a Waystone wallet that is ready.
function sendSheetOf(
  state: WaystoneState,
  ready: { wallet: WaystoneWallet; account: WaystoneAccount },
  onClose: () => void,
  t: Translate,
  inline = false,
): JSX.Element {
  return (
    <SendSheet
      inline={inline}
      wallet={ready.wallet}
      balanceSats={waystoneBalance(ready.account).confirmedSats}
      registerReview={state.registerReview}
      gateText={state.gateText}
      onClose={onClose}
      onSent={() => void state.read(ready.wallet)}
      onStop={(code) => state.stop(ready.wallet, code)}
      onConfirmationRejected={state.confirmationRejected}
      onConfirmationRefused={state.confirmationRefused}
      t={t}
    />
  );
}

function WaystoneSection({
  open,
  walletApi,
  busy = false,
  onAction,
  fallback,
}: PasskeyWaystoneProps): JSX.Element | null {
  const { translate } = useSettingsContext();
  const t: Translate = (key, params) => translate('screens/home', key, params);
  const state = useWaystone(open, walletApi);
  const [sheet, setShownSheet] = useState<WaystoneSheet>();
  const setSheet = (next: WaystoneSheet | undefined) => {
    if (next !== undefined && onAction) onAction(next);
    else setShownSheet(next);
  };
  const { phase, account, address, notice, nodeDown, retry } = state;

  // Nothing of Waystone where the wallet does not offer it, nor where wallet-api names another mode than shared.
  if (phase.step === 'hidden') return fallback ?? null;

  const readyState = readyWaystone(state);
  const shared = readyState !== undefined;
  const balance = account ? waystoneBalance(account) : { confirmedSats: 0, unconfirmedSats: 0 };
  // The account's answer is newer than the registration's; the registration's grant shows until the account names one.
  const grant = waystoneWelcomeGrant(account) ?? waystoneWelcomeGrant(address);
  const incoming = waystoneIncoming(account);

  return (
    <section aria-labelledby="waystone-title" data-testid="waystone" className="mt-6">
      <h2 id="waystone-title" className="text-[20px] font-bold leading-[1.3]">
        {t(WAYSTONE_TITLE)}
      </h2>
      {shared && (
        <p data-testid="waystone-network-name" className="text-base font-semibold leading-[1.5]">
          {t(WAYSTONE_NETWORK_NAME)}
        </p>
      )}
      <p data-testid="waystone-value-label" className={`mt-1 ${small} font-bold text-dfxRedBlue-400`}>
        {t(WAYSTONE_VALUE_LABEL)}
      </p>
      {phase.step === 'loading' && !notice && !nodeDown && (
        <p role="status" data-testid="waystone-loading" className={`mt-2 ${small} text-dfxGray-800`}>
          {t('Loading Waystone …')}
        </p>
      )}
      {phase.step === 'stopped' && (
        <p role="alert" data-testid="waystone-stopped" className={`mt-2 ${small} text-dfxRedBlue-400`}>
          {t(WAYSTONE_ERROR_TEXT[phase.code])}
        </p>
      )}
      {nodeDown && phase.step !== 'stopped' && (
        <div data-testid="waystone-node-unavailable" className={`mt-3 rounded-[16px] bg-dfxGray-300 p-4 ${small}`}>
          <p className="text-dfxRedBlue-400">{t(WAYSTONE_ERROR_TEXT['waystone-node-unavailable'])}</p>
          <button type="button" data-testid="waystone-retry" className={`${secondary} mt-3`} onClick={retry}>
            {t('Try again')}
          </button>
        </div>
      )}
      {notice && phase.step !== 'stopped' && !nodeDown && (
        <div>
          <ErrorLine notice={notice} t={t} />
          <button type="button" data-testid="waystone-retry" className={`${secondary} mt-2`} onClick={retry}>
            {t('Try again')}
          </button>
        </div>
      )}
      {readyState && (
        <>
          <div className={card}>
            <div className={rowClass}>
              <b className="font-semibold">{t('Balance')}</b>
              <div className="text-right">
                <span data-testid="waystone-balance" className="text-base font-semibold">
                  {t('{{sats}} sats', { sats: String(balance.confirmedSats) })}
                </span>
                {balance.unconfirmedSats > 0 && (
                  <p data-testid="waystone-balance-unconfirmed" className={`${small} text-dfxBlue-400`}>
                    {t('plus {{sats}} sats not confirmed yet', { sats: String(balance.unconfirmedSats) })}
                  </p>
                )}
              </div>
            </div>
            {grant && waystoneGrantRetired(grant) && (
              <div data-testid="waystone-grant" data-status={grant.status} data-retired="true" className={rowClass}>
                <div className="min-w-0">
                  <b className="font-semibold">{t('Starting test coins')}</b>
                  <p className={`${small} text-dfxGray-800`}>{t(GRANT_RETIRED_TEXT)}</p>
                </div>
              </div>
            )}
            {grant && !waystoneGrantRetired(grant) && (
              <div data-testid="waystone-grant" data-status={grant.status} className={rowClass}>
                <div className="min-w-0">
                  <b className="font-semibold">{t('Starting test coins')}</b>
                  <p className={`${small} ${grant.status === 'failed' ? 'text-dfxRedBlue-400' : 'text-dfxBlue-400'}`}>
                    {t(GRANT_STATUS_TEXT[grant.status], {
                      sats: String(grant.amountSats),
                      height: String(grant.height ?? ''),
                    })}
                    {grant.status === 'failed' && grant.reason && <span className="block">{grant.reason}</span>}
                  </p>
                </div>
                <ExplorerLink
                  url={waystoneExplorerLink(account, 'tx', grant.txid)}
                  testId="waystone-grant-link"
                  t={t}
                />
              </div>
            )}
            <div className="flex gap-3 px-4 py-3">
              <button
                type="button"
                className={`${secondary} flex-1`}
                disabled={busy}
                onClick={() => setSheet('receive')}
              >
                {t('Receive')}
              </button>
              <button
                type="button"
                className={`${secondary} flex-1`}
                disabled={busy || nodeDown}
                onClick={() => setSheet('send')}
              >
                {t('Send')}
              </button>
            </div>
          </div>
          <ul className={`${small} mt-3 list-disc space-y-1 pl-5 text-dfxGray-800`}>
            {WAYSTONE_NOTES.map((line) => (
              <li key={line}>{t(line)}</li>
            ))}
          </ul>
          <h3 className="mt-4 text-base font-bold">{t('Coins')}</h3>
          {readyState.account.utxos.length > 0 ? (
            <ul aria-label={t('Coins')} data-testid="waystone-coins" className={card}>
              {readyState.account.utxos.map((utxo) => (
                <li key={`${utxo.txid}:${utxo.vout}`} data-testid="waystone-coin" className={rowClass}>
                  <div className="min-w-0">
                    <b className="font-semibold">{t('{{sats}} sats', { sats: String(utxo.amountSats) })}</b>
                    <p className={`${small} text-dfxBlue-400`}>
                      {utxo.confirmations > 0
                        ? t('{{confirmations}} confirmations', { confirmations: String(utxo.confirmations) })
                        : t('Not confirmed yet')}
                    </p>
                    <p className={mono}>{`${utxo.txid}:${utxo.vout}`}</p>
                  </div>
                  <ExplorerLink
                    url={waystoneExplorerLink(account, 'tx', utxo.txid)}
                    testId="waystone-coin-link"
                    t={t}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className={`mt-1 ${small}`}>{t('No coins yet.')}</p>
          )}
          {/* What reached the address on the chain, also after it was spent (wallet-api's `incoming`). */}
          <h3 className="mt-4 text-base font-bold">{t('Received')}</h3>
          {incoming.length > 0 ? (
            <ul aria-label={t('Received')} data-testid="waystone-incoming" className={card}>
              {incoming.map((row) => (
                <li
                  key={`${row.txid}:${row.vout}`}
                  data-testid="waystone-incoming-row"
                  data-kind={row.kind}
                  className={rowClass}
                >
                  <div className="min-w-0">
                    <b className="font-semibold">{t(INCOMING_KIND_TEXT[row.kind])}</b>
                    <p className={`${small} text-dfxBlue-400`}>
                      {t('{{sats}} sats', { sats: String(row.amountSats) })} ·{' '}
                      {row.confirmations > 0
                        ? t('Confirmed in block {{height}}', { height: String(row.height) })
                        : t('Not confirmed yet')}
                    </p>
                    <p className={mono}>
                      <span className="sr-only">{t('Transaction ID')}: </span>
                      {row.txid}
                    </p>
                  </div>
                  <ExplorerLink
                    url={waystoneExplorerLink(account, 'tx', row.txid)}
                    testId="waystone-incoming-link"
                    t={t}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className={`mt-1 ${small}`}>{t('Nothing received yet.')}</p>
          )}
          <h3 className="mt-4 text-base font-bold">{t('Payments')}</h3>
          {readyState.account.payments.length > 0 ? (
            <ul aria-label={t('Payments')} className={card}>
              {readyState.account.payments.map((payment) => (
                <PaymentRow key={payment.id} payment={payment} account={readyState.account} t={t} />
              ))}
            </ul>
          ) : (
            <p className={`mt-1 ${small}`}>{t('No payments yet.')}</p>
          )}
          {sheet === 'receive' && (
            <ReceiveSheet address={readyState.address.address} onClose={() => setSheet(undefined)} t={t} />
          )}
          {sheet === 'send' && sendSheetOf(state, readyState, () => setSheet(undefined), t)}
        </>
      )}
    </section>
  );
}
