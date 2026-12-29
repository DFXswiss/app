import {
  sparkSendSizeError,
  sparkSendSwapError,
  type SparkWalletLnurlShown,
  type WalletDestination,
} from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import type { SparkBoundDestination } from '@dfx.swiss/wallet';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import { useEffect, useMemo, useRef, useState, type JSX, type MutableRefObject } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { parseSats } from './passkey-bitcoin';
import {
  PASSKEY_ERROR_ANSWER_TOO_LARGE,
  PASSKEY_ERROR_FEE_CHANGED,
  PASSKEY_ERROR_LNURL_MISMATCH,
  PASSKEY_ERROR_SEND_TOO_LARGE,
  passkeyErrorMessage,
  passwordConfirmationText,
  SPARK_SEND_FAILURE_TEXTS,
  SPARK_SEND_REFUSAL_TEXTS,
  SPARK_SEND_SWAP_ERROR_TEXTS,
} from './passkey-error-text';
import { formatFiatValue, useFiatValue, type SendFiat } from './passkey-fiat-value';
import { fiatKey, type WalletCurrency } from './passkey-price';
import { NETWORK_UNAVAILABLE } from './passkey-network-receive';
import { sparkNetworkFor, sparkStatusText, usePasskeySpark } from './passkey-spark';
import {
  bindScannedDestination,
  DESTINATION_NOT_SCANNED,
  scannedInvoiceExpiresAt,
  scannedReceiver,
} from './passkey-scanned-destination';
import {
  sparkSendAheadUntaken,
  sparkSendStartedAhead,
  takeSparkSendAhead,
  type CancellingWallet,
} from './passkey-spark-ahead';
import PasskeySparkDeviceLnurl, { type SparkLnurlDevice } from './passkey-spark-device-lnurl';
import PasskeySparkLookup, { SPARK_LOOKUP_LOOKING, sparkLookupKind, type SparkLookups } from './passkey-spark-lookup';
import { PasskeySparkMerchantConfirm, SparkMerchantStatus } from './passkey-spark-merchant';
import {
  PasskeySparkOpenSends,
  sparkSendCanBeTakenUp,
  sparkSendDeclineOnly,
  sparkSendDeviceSigned,
  SPARK_OPEN_SCAN_AGAIN,
  SPARK_OPEN_SIGNED,
  SPARK_OPEN_UNBOUND,
  type SparkSendNetworks,
} from './passkey-spark-open';
import { FIELD, LABEL, PILL_OFF, PILL_ON, PRIMARY, QUIET } from './passkey-spark-receive';
import { useLightningBack } from './passkey-send-back';
import { AMOUNT_FROM_CODE, DangerNotice, DESTINATION_UNSUPPORTED } from './passkey-transfer';
import { TEST_VALUE_HINT } from './passkey-wallet-card';

// Paying over Lightning and Spark. wallet-api said what the scanned, pasted or typed text is (POST
// /v1/wallet/destination); this screen lets the Spark wallet of the package pay that answer (`sendDestination` of
// useSparkWallet) on Continue, and shows its stages: the prepared amount, fee and total the user confirms, then the
// signature and the final status. Only with a package that has `cancelSend`, a payment whose amount the answer names is
// prepared by itself, and one left before that confirmation is cancelled. Of a scanned invoice it reads only the expiry,
// with the package's decoder (`scannedInvoiceExpiresAt`), for a confirm step whose offer names none. It converts no
// amount and decides nothing about a payment: an amount in fiat goes to wallet-api as typed (`amountFiat`), which
// converts it, and only `mayPayAgain` of the package's result allows a new payment. Without a destination the view shows the
// unfinished payments wallet-api lists (passkey-spark-open.tsx) and goes on with one of them. Of a payment the device
// keeps only the package's record of what the user started here (`sendRecords` of wallet-client.ts; CONTRIBUTING.md,
// "The device never stores wallet data", item 4), until the payment ends, the sign-out, or a week at the latest.

// Shown while a send of an earlier view of this page that the user has not confirmed is still under way (a confirm step
// that was left is declined, one that ended is cleared) before this view starts its own.
export const SPARK_SEND_EARLIER = 'The earlier payment is being closed.';
// A send of an earlier view that the user confirmed and that is on its way (verified, swapped, signed or followed): it
// is not closed but followed by the package to its end, and this view shows that end before it starts its own.
export const SPARK_SEND_EARLIER_ON_WAY = 'The earlier payment is on its way.';
export const SPARK_SEND_EARLIER_SENT = 'The earlier payment was sent.';

// A send of an earlier view that the user confirmed and that ended because wallet-api asks for a new confirmation
// (`transaction-confirmation-restart`): it is not started again from the view of another code, which shows this.
export const SPARK_SEND_EARLIER_RESTART =
  'The earlier payment was not sent: it needs a new confirmation. Scan its code again to pay it.';

// The stages of a send after the user's yes: it is followed to its end, never declined or cleared.
const ON_ITS_WAY_STAGES: readonly string[] = ['verifying', 'swapping', 'signing', 'following'];

// The ends of a send before anything was signed because the user said no or the confirmation was cancelled (the decline
// of the confirm step, the passkey or password prompt that gave nothing): such a send was never confirmed.
const DECLINED_END_CODES: readonly string[] = [
  'spark-send-declined',
  'user-declined',
  'passkey-declined',
  'confirmation-cancelled',
  'ceremony-cancelled',
];

// The sends the user confirmed in this tab (the confirming click, or a stage after the yes that a view saw), by their
// request and request id, and the confirm steps (prepared sends) the yes was given to. They outlive the view that
// confirmed them: the view of the next code reads them, so a confirmed send that ended before any view saw it on its way
// still shows its end (SparkEarlierEnd), and is never cleared unseen or announced as being closed. A mark is removed
// once that end was shown and left, and whenever the send is no longer a confirmed one: it is back at a confirm step the
// yes was not given to (Try again, a renewed or repeated confirm step, a payment taken up again), or it ended declined
// or cancelled before anything was signed (DECLINED_END_CODES).
let confirmedRequests = new WeakSet<object>();
let confirmedSteps = new WeakSet<object>();
const confirmedIds = new Set<string>();

// The scans whose payment was started, by the answer object each check gives: a payment with a fixed amount is prepared
// by itself once per scan. The set outlives the view, so neither a second render, a second mount (StrictMode, a session
// that paused) nor a failed preparation starts one again; the same code scanned again is a new answer.
let startedScans = new WeakSet<WalletDestination>();

// Whether the payment of a scan was started: by its view, or by the send page beside the destination check.
function scanStarted(scan: WalletDestination): boolean {
  return startedScans.has(scan) || sparkSendStartedAhead(scan);
}

// Forgets every mark (each test starts without the confirmed sends and the started scans of another).
export function forgetSparkSendConfirmations(): void {
  startedScans = new WeakSet<WalletDestination>();
  confirmedRequests = new WeakSet<object>();
  confirmedSteps = new WeakSet<object>();
  confirmedIds.clear();
}

interface SendIdentity {
  request?: object;
  clientRequestId?: string;
}

// What names a send across its stages: its request object and the request id of the package (of the stage, of the
// prepared send or of the request).
function sendIdentity(sending: unknown): SendIdentity {
  const stage = sending as {
    request?: { clientRequestId?: unknown };
    clientRequestId?: unknown;
    prepared?: { clientRequestId?: unknown };
  };
  const request = typeof stage.request === 'object' && stage.request !== null ? stage.request : undefined;
  const id = [stage.clientRequestId, stage.prepared?.clientRequestId, request?.clientRequestId].find(
    (value): value is string => typeof value === 'string' && value !== '',
  );
  return { request, clientRequestId: id };
}

export function markSparkSendConfirmed(sending: unknown): void {
  const { request, clientRequestId } = sendIdentity(sending);
  if (request) confirmedRequests.add(request);
  if (clientRequestId !== undefined) confirmedIds.add(clientRequestId);
  const { prepared } = sending as { prepared?: unknown };
  if (prepared) confirmedSteps.add(prepared as object);
}

// Whether the send is no confirmed one (any more): it waits at a confirm step the yes was not given to, or it ended
// declined or cancelled before anything was signed.
export function sparkSendUnconfirmed(sending: { stage: string; prepared?: unknown; code?: unknown }): boolean {
  if (sending.stage === 'confirming') return !confirmedSteps.has(sending.prepared as object);
  return sending.stage === 'failed' && DECLINED_END_CODES.includes(sending.code as string);
}

export function sparkSendConfirmed(sending: unknown): boolean {
  const { request, clientRequestId } = sendIdentity(sending);
  return (
    (request !== undefined && confirmedRequests.has(request)) ||
    (clientRequestId !== undefined && confirmedIds.has(clientRequestId))
  );
}

function forgetSparkSendConfirmed(sending: unknown): void {
  const { request, clientRequestId } = sendIdentity(sending);
  // Only the end of an earlier send is forgotten, and an earlier send always names its request (`earlier`).
  confirmedRequests.delete(request as object);
  if (clientRequestId !== undefined) confirmedIds.delete(clientRequestId);
}

// The passkey confirmation of a Lightning payment while wallet-api's transactionPasskeyConfirmation is on: the click
// on the confirming button opens the prompt (`confirmSend()` of the hook), the package sends the assertion to
// wallet-api, which binds it to the destination, the amount, the fee and the request of this payment.
export const PASSKEY_PROMPT = 'Confirm with your passkey…';
// The prompt gave no assertion (the package's `passkey-declined`): nothing was signed, the package closed the send.
export const PASSKEY_NOT_CONFIRMED_TITLE = 'The passkey was not confirmed';
export const PASSKEY_NOT_CONFIRMED = 'The passkey was not confirmed. Nothing was sent.';
const PASSKEY_DECLINED = 'passkey-declined';
// wallet-api closed the send because it asks for the passkey and the send carried none (the feature was switched on
// meanwhile; the hook's code). Nothing was sent; the payment starts again once and then asks the passkey first.
export const TRANSACTION_CONFIRMATION_RESTART = 'transaction-confirmation-restart';
export const PASSKEY_RESTART = 'Nothing was sent yet. Confirm this payment with your passkey.';
// On a confirm step whose click opens the passkey prompt.
export const PASSKEY_REQUIRED_HINT = 'Your passkey is asked when you confirm.';
// The same steps for an e-mail account, which has no passkey and confirms with its wallet password (the password gate
// of sparkEmailConfirmer in wallet-client.ts), never the passkey (owner decision of 2026-12-15, CONTRIBUTING.md). They
// reuse the app's texts of that confirmation: the introduction of its password prompt (PASSKEY_CONFIRM_PASSWORD_INTRO
// of passkey-confirm-password.tsx, a test pins it) on the confirm step and while the prompt is open, and wallet-api's
// neutral sentence of a confirmation it asks for when the payment starts again.
export const PASSWORD_REQUIRED_HINT = 'Enter the password of your wallet to confirm this payment.';
export const PASSWORD_RESTART = 'Please confirm this payment. Nothing was sent.';
export const SPARK_SEND_FAILED = 'The payment could not be completed';
export const SPARK_SEND_UNKNOWN = 'The result of this payment is not known yet. Do not pay it again.';
export const SPARK_SEND_INCOMPLETE = 'This payment cannot be confirmed: its amount, fee or total is missing.';
export const SPARK_SEND_RENEWED = 'The amount or the fee has changed. Please check the payment again.';

// While a payment is prepared, and in place of its fee and total until wallet-api named them.
export const SPARK_PREPARING = 'Preparing the payment…';
export const SPARK_NOT_KNOWN_YET = 'Not known yet';

// What the destination is, in the words of the wallet; a kind wallet-api adds later shows without a name.
const KIND_LABELS: Record<string, string> = { bolt11: 'Lightning invoice', sparkAddress: 'Spark address' };

// After a payment whose fee changed: prepares the payment again, which shows the fee that holds now.
export const SPARK_NEW_OFFER = 'Show the new offer';

// The confirmed fee is binding (owner decision Q5): the package signs only the amount and fee shown here.
export const SPARK_FEE_BINDING =
  'This fee is binding: if the payment would cost more after you confirm, nothing is sent.';

// A payment that needs a leaf swap first (`swapSats` of the prepared send): the value of the wallet's leaves that go to
// the service provider, which sends leaves of the same total back. Nothing enforces that return, so the user must see
// the value before the yes (the package's contract), and the limit of one confirmation (SPARK_SWAP_MAX_SATS of
// @dfx.swiss/wallet, 1,000,000 sats; owner decision of 2026-12-15).
export const SPARK_SWAP_LABEL = 'Exchanged first';
export const SPARK_SWAP_EXPLAINED =
  'Before this payment, {{sats}} sats of your Lightning balance are exchanged with the service provider, which sends ' +
  'the same value back in the amounts this payment needs. With your confirmation you trust the service provider ' +
  'with this value.';
export const SPARK_SWAP_LIMIT =
  'At most 1,000,000 sats can be exchanged for one payment. A payment that needs more cannot be made; try a smaller ' +
  'amount.';
export const SPARK_SWAPPING = 'Exchanging sats with the service provider…';

// The final status of a send that was not paid (`outcome` of the package's result).
const NOT_PAID: Record<string, string> = {
  failed: 'The payment failed. Nothing was sent.',
  refused: 'The payment was refused. Nothing was sent.',
  expired: 'The payment expired. Nothing was sent.',
};

// The codes of a send whose confirmed fee no longer held: a package that costs more was not signed.
const FEE_CHANGED_CODES: readonly string[] = ['spark-fee-increased', 'confirmed-payment-changed'];

type Unit = 'sats' | 'fiat';
type SparkSending = SparkWalletInterface['sending'];
type FailedSend = Extract<SparkSending, { stage: 'failed' }>;

export interface SparkSendEntry {
  // The destination answer names the amount (of the invoice, or of the code): none is entered.
  fixed: boolean;
  unit: Unit;
  amount: string;
  currency: WalletCurrency;
}

// What `sendDestination` of the Spark wallet takes as the amount the user entered.
export type SparkSendEntered = NonNullable<Parameters<SparkWalletInterface['sendDestination']>[0]>;

// What the user entered, as the package takes it, or undefined while the amount is missing. Sats are whole numbers as
// on the Bitcoin send; a fiat amount goes to wallet-api as typed; a destination answer with an amount takes none.
// The payment request itself is the package's (`sendDestination` builds it from wallet-api's destination answer):
// which amount is paid, the invoice's, the code's or the entered one, is not decided here, and neither is whether
// an amount can be paid.
export function sparkSendEntered(entry: SparkSendEntry): SparkSendEntered | undefined {
  if (entry.fixed) return {};
  if (entry.unit === 'fiat') {
    const amount = entry.amount.trim();
    return amount === '' ? undefined : { amountFiat: { amount, currency: fiatKey(entry.currency) } };
  }
  const amount = parseSats(entry.amount);
  return amount === undefined ? undefined : { amountSats: Number(amount) };
}

// Where wallet-api read the amount of its destination answer (`amountSource`): `uri` is the amount of the scanned or
// pasted code around an invoice or address that names none.
const AMOUNT_OF_CODE = 'uri';
export const SPARK_AMOUNT_OTHER = 'The code names another amount ({{amount}} sats). The amount of the invoice is paid.';

// What the confirm step must show before the payment can be confirmed: the amount, the fee and the total of the
// prepared send, each a number of sats. The package's contract is that the screen shows all three.
export function preparedShown(prepared: { amountSat?: unknown; feeSat?: unknown; totalSat?: unknown }): boolean {
  return [prepared.amountSat, prepared.feeSat, prepared.totalSat].every(
    (value) => typeof value === 'number' && Number.isFinite(value),
  );
}

// The sentence for a send that ended without a payment, by wallet-api's `errorCode`: too large to sign (the package's
// answer, `sparkSendSizeError`: too many leaves is the amount's sentence, an answer of the device too large to store
// its own), a leaf swap that did not go as confirmed (`sparkSendSwapError`), a signature refused on the way, or an
// invoice that ran out; undefined for every other code, which shows the final status alone.
export function sparkSendEndText(send: { errorCode?: string | null }): string | undefined {
  const size = sparkSendSizeError(send);
  if (size !== undefined)
    return size === 'answer-too-large' ? PASSKEY_ERROR_ANSWER_TOO_LARGE : PASSKEY_ERROR_SEND_TOO_LARGE;
  const swap = sparkSendSwapError(send);
  if (swap !== undefined) return SPARK_SEND_SWAP_ERROR_TEXTS[swap];
  const code = send.errorCode;
  if (typeof code !== 'string') return undefined;
  for (const texts of [SPARK_SEND_REFUSAL_TEXTS, SPARK_SEND_FAILURE_TEXTS]) {
    if (Object.prototype.hasOwnProperty.call(texts, code)) return texts[code];
  }
  return undefined;
}

interface SparkSendProps {
  // What wallet-api answered for the text; undefined when the page shows the unfinished payments wallet-api lists.
  destination?: WalletDestination;
  currency: WalletCurrency;
  // Values in the display currency (switch walletFiatValues), from wallet-api's value route; absent, none are shown.
  fiat?: SendFiat;
  // The networks wallet-api offers now (`networks`): the unfinished payments take up a send only on its own network.
  networks: SparkSendNetworks;
  onBack: () => void;
  onDone: () => void;
}

// The leaf swap of a prepared payment: its value in sats and, while wallet-api names one, in the display currency (the
// value route computes it; this page converts nothing), what the swap means and the limit of one confirmation.
function SparkSwap({ sats, fiat }: { sats: number; fiat?: SendFiat }): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const value = useFiatValue(fiat, String(sats));
  return (
    <div className="grid gap-2" data-testid="passkey-spark-send-swap">
      <Rows rows={[[t(SPARK_SWAP_LABEL), `${sats} ${t('sats')}`]]} />
      {value && fiat ? (
        <p className="text-right text-sm leading-[1.43] text-dfxGray-800" data-testid="passkey-spark-send-swap-fiat">
          {formatFiatValue(value.value, fiat.currency, locale)}
          {value.testValue ? (
            // A test value of wallet-api carries the hint of the wallet card, as on the Bitcoin send.
            <span className="block" data-testid="passkey-spark-send-swap-fiat-test">
              {t(TEST_VALUE_HINT)}
            </span>
          ) : null}
        </p>
      ) : null}
      <p className="text-sm leading-[1.43] text-dfxBlue-800">{t(SPARK_SWAP_EXPLAINED, { sats })}</p>
      <p className="text-sm leading-[1.43] text-dfxGray-800" data-testid="passkey-spark-send-swap-limit">
        {t(SPARK_SWAP_LIMIT)}
      </p>
    </div>
  );
}

// The stages of a send before the user's yes, in which leaving its view cancels it. `idle` is one of them: a send that
// was just started still shows as `idle` until the next render, and with no send at all `cancelSend` does nothing.
const CANCELLABLE_STAGES: readonly string[] = ['idle', 'checking', 'preparing', 'confirming'];

// The scanned text of `destination`, while its answer is the one the Spark wallet checked last.
function scannedTextOf(wallet: SparkWalletInterface, destination: WalletDestination | undefined): string | undefined {
  const checked = wallet.destination;
  return destination !== undefined && checked?.status === 'ready' && checked.destination === destination
    ? checked.input
    : undefined;
}

// Cancels the send a view with a destination started itself (`ownSend`), once, when the view is left before the user's
// yes; answers whether it did. Never any other send, also not one that names the same code (one taken up from the
// unfinished payments, a send of an earlier view), and never one the user confirmed.
function cancelSendOfView(
  wallet: SparkWalletInterface,
  destination: WalletDestination | undefined,
  ownSend: MutableRefObject<boolean>,
  // Set while the view is on a payment started before this scan ("Show the payment that is on its way", or one that was
  // under way when the view opened), also once that payment got a new offer here.
  followsOpen: MutableRefObject<boolean>,
  // The state the view started its latest attempt from: while the wallet still shows it, that attempt is under way.
  startedFrom: MutableRefObject<SparkSending | undefined>,
): boolean {
  const { sending } = wallet;
  const { cancelSend } = wallet as CancellingWallet;
  if (!cancelSend || !destination || !ownSend.current || followsOpen.current) return false;
  if (!CANCELLABLE_STAGES.includes(sending.stage) && sending !== startedFrom.current) return false;
  if (sending.stage === 'confirming' && !sparkSendUnconfirmed(sending)) return false;
  ownSend.current = false;
  cancelSend();
  return true;
}

export default function PasskeySparkSend(props: SparkSendProps): JSX.Element {
  const { translate } = useSettingsContext();
  const spark = usePasskeySpark();
  // Whether this view started the send the wallet is on (SparkSendFlow), or the send page did for its scan beside the
  // destination check and hands it over, to one view only; kept here, since the flow is not mounted while the session
  // pauses.
  const ownSend = useRef(props.destination !== undefined && sparkSendAheadUntaken(props.destination));
  const followsOpen = useRef(false);
  // Whether the send the wallet is on is the payment of this scan: one that was started before it is not, also not one
  // of the same code or one that got a new offer here.
  const ofScan = useRef(ownSend.current);
  const startedFrom = useRef<SparkSending | undefined>(undefined);
  // However the view is left (its Back, the page header, Home, another page), a payment without the user's yes is
  // cancelled. A session that pauses keeps the view, and React's second mount in StrictMode is no leaving: it follows
  // before the promise does. The wallet is the last open one, also when Lightning ends in the same render.
  const latest = useRef<{ wallet?: SparkWalletInterface; destination?: WalletDestination }>({});
  latest.current = {
    wallet: spark?.status === 'open' ? spark.wallet : latest.current.wallet,
    destination: props.destination,
  };
  const cancelLeft = (): void => {
    const { wallet, destination } = latest.current;
    if (wallet) cancelSendOfView(wallet, destination, ownSend, followsOpen, startedFrom);
  };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    if (props.destination) takeSparkSendAhead(props.destination);
    return () => {
      mounted.current = false;
      void Promise.resolve().then(() => {
        if (!mounted.current) cancelLeft();
      });
    };
  }, []);
  // When the Spark session closes together with this view or under it, that promise comes too late: the session then
  // cancels the payment itself, before it is disconnected (passkey-spark.tsx).
  const cancelOnClose = spark?.status === 'open' ? spark.cancelOnClose : undefined;
  useEffect(() => {
    if (!cancelOnClose) return undefined;
    cancelOnClose.current = cancelLeft;
    return () => {
      cancelOnClose.current = undefined;
    };
  }, [cancelOnClose]);
  const status = spark ? sparkStatusText(spark) : DESTINATION_UNSUPPORTED;
  // Without a running Spark session nothing can be paid over Lightning: the page says so and tries nothing.
  if (!spark || spark.status !== 'open' || status !== undefined) {
    return (
      <div className="grid gap-3" data-testid="passkey-spark-send-off">
        <DangerNotice
          title={translate('screens/home', DESTINATION_UNSUPPORTED)}
          hint={status === DESTINATION_UNSUPPORTED ? undefined : translate('screens/home', status as string)}
        />
        <button type="button" className={QUIET} onClick={props.onBack}>
          {translate('screens/home', 'Back')}
        </button>
      </div>
    );
  }
  return (
    <SparkSendFlow
      {...props}
      wallet={spark.wallet}
      ownSend={ownSend}
      followsOpen={followsOpen}
      ofScan={ofScan}
      startedFrom={startedFrom}
      lookups={spark.lookups}
      deviceLnurl={spark.deviceLnurl}
      byPassword={spark.confirmation === 'password'}
    />
  );
}

// The codes of a send of a lookup that ended because its invoice ran out or no longer passed the check of the device
// (wallet-api's 410 `SparkInvoiceExpired`, the device's `spark-lnurl-mismatch`): a new lookup of the same target gets a
// new invoice, which the device checks again; nothing was signed.
export const SPARK_LOOKUP_RENEW_CODES: readonly string[] = ['SparkInvoiceExpired', 'spark-lnurl-mismatch'];
export const SPARK_LOOKUP_RENEW = 'Get a new invoice';

// Whether the running send is the one whose checked invoice the confirmation showed: the send of that lookup, or (owner
// decision D2, `lookupId` empty) the send of exactly that invoice the device fetched itself.
export function sparkSendOfShown(
  request: { lookupId?: string; lnurlInvoice?: { bolt11: string } } | undefined,
  shown: { shown: SparkWalletLnurlShown; invoice: string },
): boolean {
  if (shown.shown.lookupId !== '') return request?.lookupId === shown.shown.lookupId;
  const bolt11 = request?.lnurlInvoice?.bolt11;
  return (
    typeof bolt11 === 'string' &&
    bolt11
      .trim()
      .toLowerCase()
      .replace(/^lightning:/, '') === shown.invoice
  );
}

// What a send request names of the code it was started for.
interface SparkSendNames {
  destination?: string;
  scanned?: string;
  lookupId?: string;
  lnurlInvoice?: unknown;
}

// Whether a send was started for another code than the one a view shows (`destination`, read from `scanned`): its
// request names another destination or scanned text, or it pays a lookup or a fetched invoice while the view shows an
// invoice or a Spark address.
export function namesAnotherCode(
  request: SparkSendNames,
  destination: WalletDestination,
  scanned: string | undefined,
): boolean {
  if (request.destination !== undefined && request.destination !== destination.normalized) return true;
  if (request.scanned !== undefined && request.scanned !== scanned) return true;
  return (request.lookupId !== undefined || request.lnurlInvoice !== undefined) && !sparkLookupKind(destination.kind);
}

function Rows({ rows }: { rows: [string, string][] }): JSX.Element {
  return (
    <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300">
      {rows.map(([label, value]) => (
        <div
          key={label}
          className="grid min-h-[44px] grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-t border-dfxGray-400 px-4 py-2 first:border-t-0"
        >
          <dt className="text-base text-dfxBlue-400">{label}</dt>
          <dd className="min-w-0 break-words text-right text-base font-semibold text-dfxBlue-800">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// How a send of an earlier view ended that the user had confirmed and this view followed on its way: paid, not paid
// with the reason, not known yet, or failed with its sentence. Continue starts this view's own payment; Back leaves it.
function SparkEarlierEnd({
  sending,
  failureText,
  onContinue,
  onBack,
}: {
  sending: Extract<SparkSending, { stage: 'done' | 'failed' }>;
  failureText: (failed: FailedSend) => string;
  onContinue: () => void;
  onBack: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  let notice: JSX.Element;
  let outcome: string;
  if (sending.stage === 'failed' && sending.code === TRANSACTION_CONFIRMATION_RESTART) {
    // Nothing was sent; the payment is not started again here (it belongs to another code), so it needs a new scan.
    outcome = 'restart';
    notice = <DangerNotice title={t(NOT_PAID.failed)} hint={t(SPARK_SEND_EARLIER_RESTART)} />;
  } else if (sending.stage === 'failed') {
    outcome = 'error';
    notice = <DangerNotice title={t(SPARK_SEND_FAILED)} hint={t(failureText(sending))} />;
  } else {
    const { result } = sending;
    outcome = result.outcome;
    const notPaid = NOT_PAID[result.outcome];
    const endText = sparkSendEndText(result.send);
    if (result.outcome === 'published') {
      const sent: [string, string][] = [];
      if (result.send.amountSat !== null) sent.push([t('Amount'), `${result.send.amountSat} ${t('sats')}`]);
      if (result.send.feeSat !== null) sent.push([t('Network fee'), `${result.send.feeSat} ${t('sats')}`]);
      notice = (
        <>
          <p role="status" className="pt-4 text-center text-base font-semibold text-dfxBlue-800">
            {t(SPARK_SEND_EARLIER_SENT)}
          </p>
          {sent.length > 0 ? <Rows rows={sent} /> : null}
        </>
      );
    } else if (notPaid !== undefined) {
      notice = <DangerNotice title={t(notPaid)} hint={endText === undefined ? undefined : t(endText)} />;
    } else {
      notice = (
        <p role="status" className="rounded-[16px] bg-[#fcf6e1] p-3 text-sm text-dfxBlue-800">
          {t(SPARK_SEND_UNKNOWN)}
        </p>
      );
    }
  }
  return (
    <div className="grid gap-3" data-testid="passkey-spark-send-earlier-end" data-outcome={outcome}>
      {notice}
      <button type="button" className={PRIMARY} onClick={onContinue}>
        {t('Continue')}
      </button>
      <button type="button" className={QUIET} onClick={onBack}>
        {t('Back')}
      </button>
    </div>
  );
}

function SparkSendFlow({
  destination,
  currency,
  fiat,
  networks,
  onBack,
  onDone,
  wallet,
  ownSend,
  followsOpen,
  ofScan,
  startedFrom,
  lookups,
  deviceLnurl,
  byPassword,
}: SparkSendProps & {
  wallet: SparkWalletInterface;
  // Whether this view started the send the wallet is on (PasskeySparkSend keeps it).
  ownSend: MutableRefObject<boolean>;
  // Whether it is on a payment started before this scan, which leaving never cancels (cancelSendOfView).
  followsOpen: MutableRefObject<boolean>;
  // Whether it is on the payment of this scan, for which alone the scan's amount, notes and expiry are shown.
  ofScan: MutableRefObject<boolean>;
  // The state the latest attempt of this view was started from (cancelSendOfView).
  startedFrom: MutableRefObject<SparkSending | undefined>;
  lookups?: SparkLookups;
  deviceLnurl?: SparkLnurlDevice;
  // An e-mail session: its sends are confirmed with the wallet password, and no text names a passkey.
  byPassword: boolean;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const { getPrices } = useWalletApi();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const time = (at: string | number) => new Date(at).toLocaleString(locale);
  const { sending } = wallet;
  const fixed = destination?.amountSats !== undefined;
  const [unit, setUnit] = useState<Unit>('sats');
  const [amount, setAmount] = useState('');
  // An amount in fiat is offered only while wallet-api names a price of the display currency; it converts.
  const [fiatOffered, setFiatOffered] = useState(false);
  // The lookup whose invoice ran out before the signature: the next lookup renews it (SPARK_LOOKUP_RENEW).
  const [renewOf, setRenewOf] = useState<string>();
  // The round of the device's own requests of a third-party server (owner decision D2): a new round fetches the pay
  // request and a new invoice again (SPARK_LOOKUP_RENEW of such a send).
  const [deviceRound, setDeviceRound] = useState(0);

  // A view with a destination shows no send of another scanned code. A send the wallet is still on whose request names
  // another destination or scanned text than this view (a confirm step of an earlier code that was left, a payment of
  // it that ended), and that this view did not start itself (`ownSend`), is not paid here: one that waits for its
  // confirmation is declined unsigned and one that ended is cleared (SPARK_SEND_EARLIER). One the user confirmed and
  // that is on its way (`earlierOnWay`) is followed by the package to its end: the view says so
  // (SPARK_SEND_EARLIER_ON_WAY), then shows how it ended, and starts clean when the user goes on. Without a destination
  // the view starts nothing by itself: it shows what wallet-api lists as unfinished, or the send the wallet is still on.
  const scannedNow = scannedTextOf(wallet, destination);
  const sent = (sending as { request?: SparkSendNames }).request;
  const earlier =
    sending.stage !== 'idle' &&
    !ownSend.current &&
    destination !== undefined &&
    sent !== undefined &&
    namesAnotherCode(sent, destination, scannedNow);
  // A send after the user's yes, whichever view sees it on its way, is a confirmed one (markSparkSendConfirmed). A send
  // back at a confirm step the yes was not given to, or one that ended declined or cancelled, is not (any more).
  const unconfirmed = sparkSendUnconfirmed(sending);
  if (ON_ITS_WAY_STAGES.includes(sending.stage)) markSparkSendConfirmed(sending);
  else if (unconfirmed) forgetSparkSendConfirmed(sending);
  // The earlier send was confirmed by the user (in its own view, or seen on its way after the yes, by this view or an
  // earlier one): it is followed and its end is shown, whatever stage this view first sees it in; never cleared unseen.
  // Once it is back at a confirm step, or ended declined, it is closed as one that was not confirmed.
  const earlierOnWay = useRef(false);
  if (!earlier || unconfirmed) earlierOnWay.current = false;
  else if (ON_ITS_WAY_STAGES.includes(sending.stage) || sparkSendConfirmed(sending)) earlierOnWay.current = true;
  const followedEarlier = earlier && earlierOnWay.current;
  // A new destination starts with a clean send (the package keeps a send that is under way). Once, when the view opens.
  // A send the user confirmed that has ended is not cleared: its end is shown first (SparkEarlierEnd). Neither is the
  // end of this scan's own payment when the view opens again after the session paused.
  useEffect(() => {
    if (destination && !scanStarted(destination) && !sparkSendConfirmed(sending)) wallet.resetSend();
  }, []);
  useEffect(() => {
    if (!earlier || followedEarlier) return;
    if (sending.stage === 'confirming') wallet.declineSend();
    else if (sending.stage === 'done' || sending.stage === 'failed') wallet.resetSend();
  }, [earlier, followedEarlier, sending.stage]);
  const startSend = (run: () => Promise<void>): void => {
    ownSend.current = true;
    startedFrom.current = sending;
    void run();
  };
  // The same payment again after it failed; whose payment it is stays as it was.
  const retrySend = (): void => {
    startedFrom.current = sending;
    void wallet.retrySend();
  };
  const startSendOfScan = (run: () => Promise<void>): void => {
    ofScan.current = true;
    followsOpen.current = false;
    startSend(run);
  };

  // The device reads the scanned text itself and pays only what it read (passkey-scanned-destination.ts): an answer of
  // wallet-api that names another destination or amount is `refused`, so nothing is prepared or offered, and the path
  // and the receiver shown are the device's.
  const read = useMemo((): { paid?: SparkBoundDestination['paid']; refused: boolean } => {
    if (destination === undefined || scannedNow === undefined) return { refused: false };
    try {
      return { paid: bindScannedDestination(scannedNow, destination).paid, refused: false };
    } catch {
      return { refused: true };
    }
  }, [destination, scannedNow]);
  // `sendDestination` pays the destination the Spark wallet checked last (`scannedNow`).
  const pay = (scan: WalletDestination, entered: SparkSendEntered): void => {
    startedScans.add(scan);
    startSendOfScan(() => wallet.sendDestination(entered));
  };
  // A destination whose amount is fixed is prepared by itself, once per scan, as soon as the view shows it: the fee is
  // there earlier, and nothing is signed before the user confirms the prepared amount, fee and total. A payment the
  // scanned text alone fixes is started already, beside the destination check (passkey-spark-ahead.ts). A lookup asks
  // its server first, and an amount to enter waits for Continue. So does every payment with a package that cannot
  // cancel: what starts by itself must end when the view is left.
  const prepares =
    (wallet as CancellingWallet).cancelSend !== undefined &&
    destination !== undefined &&
    fixed &&
    !sparkLookupKind(destination.kind) &&
    scannedNow !== undefined &&
    !read.refused &&
    sending.stage === 'idle' &&
    !scanStarted(destination);
  useEffect(() => {
    if (prepares && !scanStarted(destination)) pay(destination, {});
  }, [prepares, destination]);

  useEffect(() => {
    // A lookup asks its amount in sats only (wallet-api's lookup takes no fiat amount).
    if (!destination || fixed || sparkLookupKind(destination.kind)) return undefined;
    let current = true;
    getPrices().then(
      (prices) => {
        if (current) setFiatOffered(typeof prices?.bitcoin?.[fiatKey(currency)] === 'number');
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [destination, fixed, currency]);

  // wallet-api closed the send because it asks for the passkey and the send carried none (transactionPasskeyConfirmation
  // was switched on meanwhile; the hook's code `transaction-confirmation-restart`): nothing was sent. The payment is started again
  // once, as the package asks (`retrySend()`), and it then asks the passkey first; the page says so as a step of the
  // payment. A second such end is shown like any other failure. Only a payment of this view is started again: an
  // earlier payment of another code that ended so shows its end instead (SparkEarlierEnd).
  const restartPending =
    !earlier &&
    sending.stage === 'failed' &&
    sending.code === TRANSACTION_CONFIRMATION_RESTART &&
    sending.request !== undefined;
  const restarted = useRef(false);
  // The payment that was started again has left the failed state (it is being prepared or confirmed).
  const underWay = useRef(false);
  const [passkeyRestart, setPasskeyRestart] = useState(false);
  const [restartEnded, setRestartEnded] = useState(false);
  useEffect(() => {
    if (sending.stage === 'idle' || sending.stage === 'done') {
      restarted.current = false;
      underWay.current = false;
      setPasskeyRestart(false);
      setRestartEnded(false);
    } else if (!restartPending) {
      underWay.current = restarted.current;
    } else if (!restarted.current) {
      restarted.current = true;
      setPasskeyRestart(true);
      retrySend();
    } else if (underWay.current) {
      setRestartEnded(true);
    }
  }, [sending.stage, restartPending, wallet.retrySend]);

  // Scan to pay: what the device checked of the invoice and the confirmation showed (`lnurl` of the prepared send), so
  // that the paying and the paid state name the same receiver. Only for the send of that lookup, or of that invoice the
  // device fetched itself (owner decision D2: `lookupId` empty, the invoice is the one of the request).
  const shownRef = useRef<{ shown: SparkWalletLnurlShown; invoice: string } | undefined>(undefined);
  if (sending.stage === 'confirming' && sending.prepared.lnurl) {
    const { invoice } = sending.prepared.destination as { invoice?: unknown };
    shownRef.current = { shown: sending.prepared.lnurl, invoice: String(invoice) };
  }
  const merchant =
    shownRef.current !== undefined && sending.stage !== 'idle' && sparkSendOfShown(sending.request, shownRef.current)
      ? shownRef.current.shown
      : undefined;

  // The invoice of the merchant confirmation ran out: the send is declined unsigned, and once the package has closed
  // it, a new invoice of the same target is looked up (wallet-api compares its amount with the one shown).
  const [renewing, setRenewing] = useState<string>();
  const resetSend = wallet.resetSend;
  useEffect(() => {
    if (renewing === undefined || (sending.stage !== 'done' && sending.stage !== 'failed')) return;
    // An invoice the device fetched itself (no lookup): the device fetches a new one.
    if (renewing === '') setDeviceRound((round) => round + 1);
    else setRenewOf(renewing);
    setRenewing(undefined);
    resetSend();
  }, [renewing, sending.stage, resetSend]);

  // The sentence of a failed send. An e-mail session reads the words of its password confirmation for every code whose
  // own text speaks of the passkey, also in place of wallet-api's sentence of such a code (passwordConfirmationText).
  const failureText = (failed: FailedSend): string => {
    const password = byPassword ? passwordConfirmationText(failed.code) : undefined;
    if (password !== undefined) return password;
    if (failed.code === PASSKEY_DECLINED) return PASSKEY_NOT_CONFIRMED;
    if (FEE_CHANGED_CODES.includes(failed.code)) return PASSKEY_ERROR_FEE_CHANGED;
    return failed.userMessage ?? passkeyErrorMessage({ code: failed.code });
  };

  // The user's yes: the send is marked as confirmed before the hook's confirmSend runs in the same click (it opens the
  // passkey prompt itself), so every later view follows it to its end.
  const confirm = (): void => {
    markSparkSendConfirmed(sending);
    void wallet.confirmSend();
  };
  // Left before the yes, the view's own payment is cancelled under the conditions of cancelSendOfView, so it leaves no
  // unfinished payment and no blocked invoice behind; any other payment stays as it is.
  const leave = (): void => {
    cancelSendOfView(wallet, destination, ownSend, followsOpen, startedFrom);
    wallet.resetSend();
    onBack();
  };
  // The end of an earlier confirmed send was shown: only now it counts as seen.
  const earlierSeen = (next: () => void): void => {
    forgetSparkSendConfirmed(sending);
    next();
  };
  // Left at the confirm step: cancelled, which frees the page for a new scan of the same code at once; a payment this
  // view did not start (one taken up from the unfinished ones) is declined. The package closes both unsigned.
  const decline = (): void => {
    if (!cancelSendOfView(wallet, destination, ownSend, followsOpen, startedFrom)) wallet.declineSend();
    onBack();
  };
  // The Back of the page header: a payment that waits for its confirmation is declined, as by the Back of the confirm
  // step, before the camera opens again; from every other step the view is left as by its own Back.
  useLightningBack(() => (sending.stage === 'confirming' ? decline() : leave()));
  const back = (
    <button type="button" className={QUIET} onClick={leave}>
      {t('Back')}
    </button>
  );
  // What the confirmation is called: the passkey of a passkey session, the wallet password of an e-mail session.
  const restartText = byPassword ? PASSWORD_RESTART : PASSKEY_RESTART;
  const requiredHint = byPassword ? PASSWORD_REQUIRED_HINT : PASSKEY_REQUIRED_HINT;
  const status = (text: string, testId: string): JSX.Element => (
    <p role="status" className="py-6 text-center text-dfxGray-800" data-testid={testId}>
      {t(text)}
    </p>
  );
  // What the scanned code says of the payment, from the first screen to the confirmation: what it is, its receiver as
  // the device read it from the scanned text, in full, the amount and when the invoice runs out.
  const factsOf = (shown: WalletDestination, amounts: [string, string][]): [string, string][] => {
    const facts: [string, string][] = [[t('To'), read.paid ? scannedReceiver(read.paid) : (sent?.destination ?? '')]];
    if (KIND_LABELS[shown.kind]) facts.unshift([t('Payment'), t(KIND_LABELS[shown.kind])]);
    facts.push(...amounts);
    if (shown.expiresAt !== undefined) facts.push([t('Expires'), time(shown.expiresAt)]);
    return facts;
  };
  const notes = destination ? (
    <>
      {fixed && destination.amountSource === AMOUNT_OF_CODE ? (
        // The invoice or address names no amount; the one shown is the code's, and it is what will be paid.
        <p className="text-sm leading-[1.43] text-dfxGray-800" data-testid="passkey-spark-send-amount-from-code">
          {t(AMOUNT_FROM_CODE)}
        </p>
      ) : null}
      {destination.uriAmountSats !== undefined ? (
        // The code around the invoice names another amount than the invoice: only a note, the invoice's is paid.
        <p
          role="note"
          className="rounded-[16px] bg-[#fcf6e1] p-3 text-sm text-dfxBlue-800"
          data-testid="passkey-spark-send-amount-other"
        >
          {t(SPARK_AMOUNT_OTHER, { amount: destination.uriAmountSats })}
        </p>
      ) : null}
    </>
  ) : null;
  const fixedAmount: [string, string][] = fixed ? [[t('Amount'), `${destination.amountSats} ${t('sats')}`]] : [];
  // The payment while it is prepared: receiver and amount at once, the fee and the total once wallet-api named them.
  // The Back of the page header leaves it. With a package that has `cancelSend` that cancels the view's own payment, but
  // none started before this scan (cancelSendOfView); a payment that is not cancelled stays unfinished.
  const preparing = (shown: WalletDestination, amounts: [string, string][]): JSX.Element => (
    <div className="grid gap-3" data-testid="passkey-spark-send-payment">
      <Rows
        rows={factsOf(shown, [
          ...amounts,
          [t('Network fee'), t(SPARK_NOT_KNOWN_YET)],
          [t('Total'), t(SPARK_NOT_KNOWN_YET)],
        ])}
      />
      {notes}
      {status(SPARK_PREPARING, 'passkey-spark-send-preparing')}
    </div>
  );

  if (followedEarlier) {
    if (sending.stage !== 'done' && sending.stage !== 'failed') {
      return status(SPARK_SEND_EARLIER_ON_WAY, 'passkey-spark-send-earlier-on-way');
    }
    return (
      <SparkEarlierEnd
        sending={sending}
        failureText={failureText}
        onContinue={() => earlierSeen(wallet.resetSend)}
        onBack={() => earlierSeen(leave)}
      />
    );
  }
  if (earlier) return status(SPARK_SEND_EARLIER, 'passkey-spark-send-earlier');
  if (renewing !== undefined) return status(SPARK_LOOKUP_LOOKING, 'passkey-spark-send-renewing');

  if (sending.stage === 'idle') {
    // No destination to pay: the unfinished payments of the account, as wallet-api lists them.
    if (!destination) return <PasskeySparkOpenSends wallet={wallet} networks={networks} onBack={leave} />;
    if (read.refused) {
      return (
        <div className="grid gap-3" data-testid="passkey-spark-send-not-scanned">
          <DangerNotice title={t(SPARK_SEND_FAILED)} hint={t(DESTINATION_NOT_SCANNED)} />
          {back}
        </div>
      );
    }
    // The effect above starts it right after this render.
    if (prepares) return preparing(destination, fixedAmount);
    const scanned = scannedNow;
    const { paid } = read;
    if (sparkLookupKind(destination.kind)) {
      // A payment link, an LNURL-pay or a Lightning address: the text the wallet checked goes to wallet-api's lookup,
      // and the send pays the invoice of the lookup (`lookupId`), which the device checks before it signs. A
      // third-party server (`resolver` `device` of the device's own read, owner decision D2): the device fetches the
      // invoice itself and the send pays exactly that invoice (`lnurlInvoice`).
      const byDevice = paid !== undefined && 'resolver' in paid && paid.resolver === 'device';
      if (scanned === undefined || (byDevice ? !deviceLnurl : !lookups)) {
        return (
          <div className="grid gap-3" data-testid="passkey-spark-send-off">
            <DangerNotice title={t(DESTINATION_UNSUPPORTED)} />
            {back}
          </div>
        );
      }
      if (byDevice) {
        return (
          <PasskeySparkDeviceLnurl
            key={`${scanned}#${deviceRound}`}
            input={scanned}
            lnurl={deviceLnurl as SparkLnurlDevice}
            onInvoice={(lnurlInvoice) => startSendOfScan(() => wallet.send({ lnurlInvoice }))}
            onBack={leave}
          />
        );
      }
      return (
        <PasskeySparkLookup
          key={renewOf ?? scanned}
          input={scanned}
          renew={renewOf}
          lookups={lookups as SparkLookups}
          onInvoice={(lookup) => startSendOfScan(() => wallet.send({ lookupId: lookup.id, scanned }))}
          onBack={leave}
        />
      );
    }
    const usedUnit: Unit = fiatOffered ? unit : 'sats';
    const entered = sparkSendEntered({ fixed, unit: usedUnit, amount, currency });
    // The amount to enter. With a fixed amount only while the Spark wallet holds another answer (nothing can be paid),
    // when this scan's payment was started before and is gone (it is not started again by itself), or with a package
    // that cannot cancel.
    return (
      <div className="grid gap-3" data-testid="passkey-spark-send-entry">
        <Rows rows={factsOf(destination, fixedAmount)} />
        {notes}
        {fixed ? null : (
          <>
            {fiatOffered ? (
              <div className="flex items-center justify-center gap-2">
                {(['sats', 'fiat'] as Unit[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={usedUnit === item}
                    onClick={() => {
                      setUnit(item);
                      setAmount('');
                    }}
                    className={usedUnit === item ? PILL_ON : PILL_OFF}
                  >
                    {item === 'sats' ? t('sats') : currency}
                  </button>
                ))}
              </div>
            ) : null}
            <label className={LABEL}>
              {usedUnit === 'sats' ? t('Amount (sats)') : t('Amount ({{currency}})', { currency })}
              <input
                type="text"
                inputMode={usedUnit === 'sats' ? 'numeric' : 'decimal'}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                className={FIELD}
              />
            </label>
          </>
        )}
        <p className="text-sm leading-[1.43] text-dfxGray-800">
          {t('The amount in sats and the fee are shown before you confirm.')}
        </p>
        <button
          type="button"
          className={PRIMARY}
          disabled={entered === undefined || scanned === undefined}
          onClick={() => pay(destination, entered as SparkSendEntered)}
        >
          {t('Continue')}
        </button>
        {back}
      </div>
    );
  }

  if (sending.stage === 'confirming') {
    const { prepared } = sending;
    // The payment can be confirmed only while its amount, fee and total are on the screen: the user confirms exactly
    // these sats, and the request names no other bound.
    const shown = preparedShown(prepared);
    // A send of a lookup names no destination; with what the device checked it is shown as the merchant confirmation
    // below, and without it (a package that names none) no receiver is shown.
    // In full: the device signs it only when it is what it read in the scanned text (`scanned` of the request).
    const to = sending.request.destination ?? '';
    const rows: [string, string][] = [[t('To'), to]];
    if (shown) {
      rows.push(
        [t('Amount'), `${prepared.amountSat} ${t('sats')}`],
        [t('Network fee'), `${prepared.feeSat} ${t('sats')}`],
        [t('Total'), `${prepared.totalSat} ${t('sats')}`],
      );
    }
    if (prepared.amountFiat) {
      rows.push([
        t('Amount you entered'),
        `${prepared.amountFiat.amount} ${prepared.amountFiat.currency.toUpperCase()}`,
      ]);
    }
    if (prepared.rate) {
      rows.push([
        t('Price of 1 BTC'),
        `${prepared.rate.price} ${prepared.rate.currency.toUpperCase()} (${time(prepared.rate.time)})`,
      ]);
    }
    // The expiry stored with the prepared send, else the one the device read in the scanned invoice.
    const invoiceExpiresAt =
      prepared.invoiceExpiresAt ?? (ofScan.current ? scannedInvoiceExpiresAt(read.paid) : undefined);
    if (invoiceExpiresAt !== undefined) rows.push([t('Expires'), time(invoiceExpiresAt)]);
    rows.push([t('Offer valid until'), time(prepared.expiresAt)]);
    const renewed =
      prepared.renewals > 0 ? (
        <p role="status" className="rounded-[16px] bg-[#fcf6e1] p-3 text-sm text-dfxBlue-800">
          {t(SPARK_SEND_RENEWED)}
        </p>
      ) : null;
    const details = (
      <>
        {typeof prepared.swapSats === 'number' ? <SparkSwap sats={prepared.swapSats} fiat={fiat} /> : null}
        {shown ? (
          <p className="text-sm leading-[1.43] text-dfxGray-800" data-testid="passkey-spark-send-fee-binding">
            {t(SPARK_FEE_BINDING)}
          </p>
        ) : null}
        {passkeyRestart || sending.passkeyRequired ? (
          <p
            role="status"
            className="text-sm leading-[1.43] text-dfxBlue-800"
            data-testid={passkeyRestart ? 'passkey-spark-send-passkey-restart' : 'passkey-spark-send-passkey-asked'}
          >
            {t(passkeyRestart ? restartText : requiredHint)}
          </p>
        ) : null}
      </>
    );
    const checkedLookup = prepared.lnurl;
    if (checkedLookup) {
      // Scan to pay: the merchant confirmation of what the device checked.
      return (
        <PasskeySparkMerchantConfirm
          prepared={prepared}
          shown={checkedLookup}
          complete={shown}
          notices={
            <>
              {renewed}
              {shown ? null : <DangerNotice title={t(SPARK_SEND_INCOMPLETE)} />}
            </>
          }
          details={details}
          onConfirm={confirm}
          onRefresh={wallet.renewSend}
          onDecline={decline}
          onNewInvoice={() => {
            setRenewing(checkedLookup.lookupId);
            wallet.declineSend();
          }}
        />
      );
    }
    // A send of a lookup or of an invoice the device fetched whose package names nothing the device checked is not
    // confirmed.
    const unchecked = sending.request.lookupId !== undefined || sending.request.lnurlInvoice !== undefined;
    return (
      <div className="grid gap-3" data-testid="passkey-spark-send-confirm">
        {renewed}
        {unchecked ? <DangerNotice title={t(PASSKEY_ERROR_LNURL_MISMATCH)} /> : null}
        {shown ? (
          <p className="pt-2 text-center text-[32px] font-bold leading-[1.1] tabular-nums text-dfxBlue-800">
            {prepared.totalSat} {t('sats')}
          </p>
        ) : (
          <DangerNotice title={t(SPARK_SEND_INCOMPLETE)} />
        )}
        <Rows rows={rows} />
        {ofScan.current ? notes : null}
        {details}
        {/* The hook's confirmSend runs in the click itself: it has opened the passkey prompt when it returns. */}
        <button type="button" className={PRIMARY} disabled={!shown || unchecked} onClick={confirm}>
          {t('Confirm and send')}
        </button>
        <button type="button" className={QUIET} onClick={wallet.renewSend}>
          {t('Refresh the offer')}
        </button>
        <button type="button" className={QUIET} onClick={decline}>
          {t('Back')}
        </button>
      </div>
    );
  }

  if (sending.stage === 'done') {
    const { result } = sending;
    const paid = result.outcome === 'published';
    const notPaid = NOT_PAID[result.outcome];
    // Why the send ended without a payment, in a sentence, by wallet-api's code of the send.
    const endText = sparkSendEndText(result.send);
    if (paid && merchant) {
      // Scan to pay: paid to the receiver the user confirmed, with what wallet-api stored with the send.
      return (
        <div className="grid gap-3" data-testid="passkey-spark-send-done" data-outcome={result.outcome}>
          <SparkMerchantStatus shown={merchant} paid amountSat={result.send.amountSat} feeSat={result.send.feeSat} />
          <button
            type="button"
            className={PRIMARY}
            onClick={() => {
              wallet.resetSend();
              onDone();
            }}
          >
            {t('Done')}
          </button>
        </div>
      );
    }
    if (paid || notPaid !== undefined) {
      // The amounts as wallet-api stored them with the send; a send that was never prepared names none.
      const sent: [string, string][] = [];
      if (result.send.amountSat !== null) sent.push([t('Amount'), `${result.send.amountSat} ${t('sats')}`]);
      if (result.send.feeSat !== null) sent.push([t('Network fee'), `${result.send.feeSat} ${t('sats')}`]);
      return (
        <div className="grid gap-3" data-testid="passkey-spark-send-done" data-outcome={result.outcome}>
          {paid ? (
            <h2 className="pt-4 text-center text-base font-semibold text-dfxBlue-800">
              <span role="status">{t('Payment sent')}</span>
            </h2>
          ) : (
            <DangerNotice title={t(notPaid)} hint={endText === undefined ? undefined : t(endText)} />
          )}
          {sent.length > 0 ? <Rows rows={sent} /> : null}
          {result.mayPayAgain ? (
            <button type="button" className={PRIMARY} onClick={leave}>
              {t('New payment')}
            </button>
          ) : null}
          <button
            type="button"
            className={result.mayPayAgain ? QUIET : PRIMARY}
            onClick={() => {
              wallet.resetSend();
              onDone();
            }}
          >
            {t('Done')}
          </button>
        </div>
      );
    }
    // `open`: the send is not signed yet. It can be taken up again when wallet-api lists it and the package says so
    // for its row (`takeUp`: it carries its request id); the package then asks wallet-api for the same send.
    // `unknown`, `pending` and anything the package adds later: not known yet, read again, never paid again.
    // A send whose network wallet-api no longer offers (`networks` changed meanwhile) is not taken up again here.
    const open = result.outcome === 'open' && sparkSendCanBeTakenUp(wallet.sends.open, sending.sendId, networks);
    // An open send this device holds no code of (`declineOnly` in the list): declined, or paid by a new scan.
    // One of which this device signed a package before (`deviceSigned`): the warning that it may still complete.
    if (result.outcome === 'open' && sparkSendDeclineOnly(wallet.sends.open, sending.sendId)) {
      const signedHere = sparkSendDeviceSigned(wallet.sends.open, sending.sendId);
      return (
        <div
          className="grid gap-3"
          data-testid="passkey-spark-send-done"
          data-outcome={signedHere ? 'signed' : 'unbound'}
        >
          <p role="status" className="rounded-[16px] bg-[#fcf6e1] p-3 text-sm text-dfxBlue-800">
            {t(signedHere ? SPARK_OPEN_SIGNED : SPARK_OPEN_UNBOUND)}
          </p>
          <button type="button" className={PRIMARY} onClick={leave}>
            {t(SPARK_OPEN_SCAN_AGAIN)}
          </button>
          <button type="button" className={QUIET} onClick={() => void wallet.declineOpenSend(sending.sendId)}>
            {t('Decline this payment')}
          </button>
          <button type="button" className={QUIET} onClick={onDone}>
            {t('Done')}
          </button>
        </div>
      );
    }
    // A send the list would take up but whose network wallet-api no longer offers: the page names that network.
    const listed = wallet.sends.open.find((send) => send.id === sending.sendId);
    const refused =
      result.outcome === 'open' &&
      !open &&
      listed !== undefined &&
      sparkSendCanBeTakenUp(wallet.sends.open, sending.sendId, { Spark: true, Lightning: true })
        ? sparkNetworkFor(listed)
        : undefined;
    return (
      <div
        className="grid gap-3"
        data-testid="passkey-spark-send-done"
        data-outcome={result.outcome}
        data-refused={refused}
      >
        <p role="status" className="rounded-[16px] bg-[#fcf6e1] p-3 text-sm text-dfxBlue-800">
          {refused !== undefined
            ? t(NETWORK_UNAVAILABLE, { network: t(refused) })
            : t(open ? 'This payment was started but not confirmed yet.' : SPARK_SEND_UNKNOWN)}
        </p>
        {open ? (
          <button type="button" className={PRIMARY} onClick={() => void wallet.resumeSend(sending.sendId)}>
            {t('Continue this payment')}
          </button>
        ) : (
          <button type="button" className={PRIMARY} onClick={() => void wallet.followSend(sending.sendId)}>
            {t('Check again')}
          </button>
        )}
        <button type="button" className={QUIET} onClick={onDone}>
          {t('Done')}
        </button>
      </div>
    );
  }

  if (sending.stage === 'failed') {
    const openSendId = sending.openSendId;
    // The passkey confirmation: the prompt gave no assertion, so the package signed nothing and closed the
    // send; Try again starts the same payment intent again and asks the passkey after the new confirmation. An e-mail
    // session reads no passkey in its title either.
    const declined = sending.code === PASSKEY_DECLINED && !byPassword;
    // The first restart is on its way (see above): a step of the payment, not a failure.
    if (restartPending && passkeyRestart && !restartEnded) return status(restartText, 'passkey-spark-send-restart');
    // The confirmed fee is binding: a package that costs more was not signed. A new payment shows the fee that holds.
    const feeChanged = FEE_CHANGED_CODES.includes(sending.code);
    // The same for the package after a leaf swap: not the confirmed payment, so not signed; a new payment shows it.
    const swapChanged = sending.code === 'spark-swap-changed';
    // A payment that needs a swap above the cap fails the same way when it is tried again as it is: the way out is a
    // smaller amount (Back), so the page offers no Try again for it.
    const swapCapped = sending.code === 'spark-swap-too-large';
    // A payment this device signed before (`spark-send-signed`) is never tried again: only a new scan, with the warning
    // that the earlier payment may still complete.
    const signedBefore = sending.code === 'spark-send-signed';
    const again = sending.request;
    // A send of a lookup whose invoice ran out or no longer passed the device's check: a new invoice of the same target
    // (for an invoice the device fetched itself, `''`: the device fetches a new one).
    const renewLookup = SPARK_LOOKUP_RENEW_CODES.includes(sending.code)
      ? (again?.lookupId ?? (again?.lnurlInvoice !== undefined ? '' : undefined))
      : undefined;
    return (
      <div className="grid gap-3" data-testid="passkey-spark-send-failed" data-code={sending.code}>
        <DangerNotice
          title={t(declined ? PASSKEY_NOT_CONFIRMED_TITLE : SPARK_SEND_FAILED)}
          hint={t(failureText(sending))}
        />
        {renewLookup !== undefined ? (
          <button
            type="button"
            className={PRIMARY}
            onClick={() => {
              if (renewLookup === '') setDeviceRound((round) => round + 1);
              else setRenewOf(renewLookup);
              wallet.resetSend();
            }}
          >
            {t(SPARK_LOOKUP_RENEW)}
          </button>
        ) : (feeChanged || swapChanged) && again ? (
          <button
            type="button"
            className={PRIMARY}
            onClick={() => {
              // A new payment intent: the same request without the id of the one that ended, started by this view.
              const { clientRequestId: _ended, ...request } = again;
              // The new offer of a payment this view did not start (one taken up before the scan) stays that payment.
              if (!ownSend.current) followsOpen.current = true;
              startSend(() => wallet.send(request));
            }}
          >
            {t(SPARK_NEW_OFFER)}
          </button>
        ) : openSendId !== undefined ? (
          <button
            type="button"
            className={PRIMARY}
            onClick={() => {
              // That payment was started before this scan: leaving the view never cancels it, also once it is continued.
              // The user asked to see it here, so it is no `earlier` one to close either: `ownSend` stays.
              followsOpen.current = true;
              ofScan.current = false;
              void wallet.followSend(openSendId);
            }}
          >
            {t('Show the payment that is on its way')}
          </button>
        ) : signedBefore ? (
          <button type="button" className={PRIMARY} onClick={leave}>
            {t(SPARK_OPEN_SCAN_AGAIN)}
          </button>
        ) : !swapCapped && sending.retryable !== false && sending.request ? (
          <button type="button" className={PRIMARY} onClick={retrySend}>
            {t('Try again')}
          </button>
        ) : null}
        {back}
      </div>
    );
  }

  if (sending.stage === 'checking' || sending.stage === 'preparing') {
    // A payment taken up from the unfinished ones, or started before this scan: this page holds no code of it. The
    // invoice of a lookup is confirmed with what the device checked of it; until then no receiver is shown.
    if (!destination || !ofScan.current || sparkLookupKind(destination.kind)) {
      return status(SPARK_PREPARING, 'passkey-spark-send-preparing');
    }
    // An entered amount as the user entered it: wallet-api converts an amount in fiat.
    const { amountSats, amountFiat } = sending.request ?? {};
    const entered: [string, string][] = [];
    if (amountFiat)
      entered.push([t('Amount you entered'), `${amountFiat.amount} ${amountFiat.currency.toUpperCase()}`]);
    else if (amountSats !== undefined) entered.push([t('Amount'), `${amountSats} ${t('sats')}`]);
    return preparing(destination, fixed ? fixedAmount : entered);
  }
  // The passkey confirmation: wallet-api checks the assertion of the click before the package signs. An e-mail session's
  // password prompt is open meanwhile.
  if (sending.stage === 'verifying') {
    return status(byPassword ? PASSWORD_REQUIRED_HINT : PASSKEY_PROMPT, 'passkey-spark-send-verifying');
  }
  // The confirmed leaf swap runs; the package that follows is signed without a second question.
  if (sending.stage === 'swapping') return status(SPARK_SWAPPING, 'passkey-spark-send-swapping');
  // The send of a lookup on its way: the receiver the user confirmed, until the package follows it to its end.
  if (merchant) {
    return (
      <div className="grid gap-3" data-testid="passkey-spark-send-sending">
        <SparkMerchantStatus shown={merchant} paid={false} />
      </div>
    );
  }
  return status('Sending…', 'passkey-spark-send-sending');
}
