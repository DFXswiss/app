import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { QrBasic } from '../../payment/qr-code';
import {
  openWaystoneWallet,
  WAYSTONE_FEATURE,
  waystoneBalance,
  waystoneEnvironmentAllowed,
  waystoneExplorerLink,
  waystoneMode,
  waystoneWelcomeGrant,
  WAYSTONE_DESTINATION,
  WAYSTONE_MIN_SATS,
  type WaystoneAccount,
  type WaystoneAddress,
  type WaystoneErrorCode,
  type WaystonePayment,
  type WaystonePrepared,
  type WaystoneSent,
  type WaystoneWallet,
  type WaystoneWelcomeGrant,
} from '../../../util/waystone-wallet';
import { ADDRESS_COPIED, TXID_COPIED, useCopyFeedback } from './passkey-copy';
import type { OpenPasskey } from './passkey-session';
import PasskeySheet from './passkey-sheet';
import {
  CopyStatus,
  PasskeyRecipientCapture,
  SEND_RECIPIENT_TEXTS,
  type RecipientCaptureTexts,
} from './passkey-transfer';
import { loadedWalletConfig, useWalletFeature } from './passkey-wallet-features';

// Waystone as a network of the main wallet (/wallet, owner decision of 2026-12-18): the wallet's own stable Waystone
// address, its balance and coins as wallet-api reports them from the chain, Receive (QR code, copy, share), Send
// (recipient typed, pasted or scanned, amount, a review with the fee, the wallet's standard confirmation, the
// submission) and the payments with their status and links to the explorer of waystone.info.
//
// It shows only on the home page of an open wallet, never offline, and only where util/waystone-wallet.ts opens the
// wallet's Waystone wallet (DEV, switch waystoneRegtest, the package's stable keys). It reads the account first and
// goes on only when the answer names the shared mode, the official public test network of waystone.info: only then
// does it register the wallet's address (wallet-api grants the starting test coins once, as a real payment on the
// chain) and name the network. Before that answer it is the neutral "Waystone"; any other mode stops it. There is no
// faucet and no key choice.

type Translate = (key: string, params?: Record<string, string>) => string;

export const WAYSTONE_TITLE = 'Waystone';

/** The name of the network, shown only once wallet-api's account answer names the shared mode. */
export const WAYSTONE_NETWORK_NAME = 'Official public test network of waystone.info';

export const WAYSTONE_VALUE_LABEL = 'TEST NETWORK – no value';

export const WAYSTONE_NOTES = [
  'Test coins on this network have no value.',
  'Test coins come only from the operator of this network. There is no public faucet.',
];

/** How often the account is read while the page is visible. */
export const WAYSTONE_POLL_MS = 5_000;

export const WAYSTONE_ERROR_TEXT: Record<WaystoneErrorCode, string> = {
  'waystone-feature-disabled': 'Waystone is switched off. Nothing was sent.',
  'waystone-regtest-unavailable': 'This environment has no Waystone network. Nothing was sent.',
  'waystone-node-unavailable': 'The Waystone network cannot be reached right now. Nothing was sent.',
  'waystone-faucet-limited': 'No more test coins can be requested right now.',
  'waystone-live-address-mismatch': 'The DFX server registered another address than this wallet. Waystone stopped.',
  'waystone-live-no-address': 'The Waystone address is not registered yet. Please wait a moment and try again.',
  'waystone-live-destination-invalid': 'This is no Waystone address (bcrt1z…).',
  'waystone-live-amount-invalid': 'The amount must be a whole number of at least 1000 sats.',
  'waystone-live-insufficient-funds': 'The balance is too low for this amount and the fee.',
  'waystone-live-utxo-locked': 'Coins of this wallet are held by another payment. Please try again shortly.',
  'waystone-live-prepare-expired': 'The prepared payment expired. Nothing was sent. Please check it again.',
  'waystone-live-prepare-used': 'This payment was already sent once. Nothing was sent again.',
  'waystone-live-submit-refused': 'The DFX server refused the signed payment. Nothing was sent.',
  'waystone-live-prepare-mismatch': 'The prepared payment did not match your input, so nothing was signed.',
  'waystone-live-disposed': 'Waystone was closed. Please open the wallet again.',
  'waystone-request-failed': 'The DFX server did not answer. Please try again in a moment.',
  'confirmation-cancelled': 'The confirmation was cancelled. Nothing was sent.',
  failed: 'Waystone failed. Nothing was sent.',
};

// Refusals no retry can change: Waystone stops, nothing is read or sent any more.
export const WAYSTONE_STOPPING_CODES: ReadonlySet<WaystoneErrorCode> = new Set<WaystoneErrorCode>([
  'waystone-feature-disabled',
  'waystone-regtest-unavailable',
  'waystone-live-disposed',
  'waystone-live-address-mismatch',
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

export const WAYSTONE_RECIPIENT_TEXTS: RecipientCaptureTexts = {
  ...SEND_RECIPIENT_TEXTS,
  hint: 'Point the camera at a Waystone QR code',
  manualTitle: 'Enter address',
  manualLabel: 'Waystone address',
};

type Phase =
  | { step: 'loading' }
  | { step: 'ready' }
  | { step: 'stopped'; code: WaystoneErrorCode | 'wrong-mode' }
  | { step: 'unavailable' };

type Notice = { code: WaystoneErrorCode; retryAfter?: number } | undefined;

type SendStage =
  | { step: 'recipient' }
  | { step: 'amount'; destination: string }
  | { step: 'preparing'; destination: string }
  | { step: 'review'; prepared: WaystonePrepared }
  | { step: 'confirming'; prepared: WaystonePrepared }
  | { step: 'done'; prepared: WaystonePrepared; sent: WaystoneSent };

const card = 'mt-3 overflow-hidden rounded-[16px] bg-dfxGray-300';
const rowClass = 'flex min-h-[60px] items-center justify-between gap-3 border-b border-dfxGray-400 px-4 py-3';
const button =
  'min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
const secondary =
  'min-h-11 rounded-[12px] border border-dfxGray-500 bg-white px-4 text-sm text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:text-dfxGray-800';
const mono = "break-all font-mono text-sm leading-[1.43] [font-feature-settings:'calt'_0]";
const small = 'text-sm leading-[1.43]';

function ErrorLine({ notice, t }: { notice: NonNullable<Notice>; t: Translate }): JSX.Element {
  return (
    <p role="alert" data-testid="waystone-error" className={`mt-3 ${small} text-dfxRedBlue-400`}>
      {t(WAYSTONE_ERROR_TEXT[notice.code])}
      {notice.retryAfter !== undefined && (
        <span className="block">
          {t('Please try again in {{seconds}} seconds.', { seconds: String(notice.retryAfter) })}
        </span>
      )}
    </p>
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
  const txLink = waystoneExplorerLink(account, 'tx', payment.txid);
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
      {txLink && (
        <a
          data-testid="waystone-payment-link"
          className="shrink-0 text-sm text-dfxBlue-800 underline"
          href={txLink}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('Explorer')}
        </a>
      )}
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
  onClose,
  onSent,
  onStop,
  t,
}: {
  wallet: WaystoneWallet;
  balanceSats: number;
  onClose: () => void;
  onSent: () => void;
  onStop: (code: WaystoneErrorCode) => void;
  t: Translate;
}): JSX.Element {
  const [stage, setStage] = useState<SendStage>({ step: 'recipient' });
  const [amount, setAmount] = useState('');
  const [notice, setNotice] = useState<Notice>();
  const [invalidAmount, setInvalidAmount] = useState(false);
  const { copy, feedback } = useCopyFeedback();
  // The sheet ignores an answer that comes after it was closed.
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const busy = stage.step === 'preparing' || stage.step === 'confirming';

  function refuse(code: WaystoneErrorCode, retryAfter?: number): void {
    if (WAYSTONE_STOPPING_CODES.has(code)) onStop(code);
    setNotice({ code, retryAfter });
  }

  async function prepare(destination: string): Promise<void> {
    const typed = amount.trim();
    const sats = Number(typed);
    if (!/^\d+$/.test(typed) || sats < WAYSTONE_MIN_SATS) {
      setInvalidAmount(true);
      setNotice({ code: 'waystone-live-amount-invalid' });
      return;
    }
    setInvalidAmount(false);
    setNotice(undefined);
    setStage({ step: 'preparing', destination });
    const result = await wallet.prepare({ destination, amountSats: sats });
    if (!alive.current) return;
    if (result.kind === 'error') {
      setStage(
        result.code === 'waystone-live-destination-invalid' ? { step: 'recipient' } : { step: 'amount', destination },
      );
      if (result.code === 'waystone-live-amount-invalid') setInvalidAmount(true);
      return refuse(result.code, result.retryAfter);
    }
    setStage({ step: 'review', prepared: result.value });
  }

  async function confirm(prepared: WaystonePrepared): Promise<void> {
    setNotice(undefined);
    setStage({ step: 'confirming', prepared });
    const result = await wallet.confirm(prepared);
    if (!alive.current) return;
    if (result.kind === 'error') {
      // An expired or used prepare cannot be confirmed again: the amount is checked anew.
      const again = result.code === 'waystone-live-prepare-expired' || result.code === 'waystone-live-prepare-used';
      setStage(again ? { step: 'amount', destination: prepared.destination } : { step: 'review', prepared });
      return refuse(result.code, result.retryAfter);
    }
    setStage({ step: 'done', prepared, sent: result.value });
    onSent();
  }

  return (
    <PasskeySheet title={t('Send on Waystone')} onClose={onClose} busy={busy}>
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
        {(stage.step === 'amount' || stage.step === 'preparing') && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void prepare(stage.destination);
            }}
          >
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
            />
            <p className={`mt-1 ${small} text-dfxGray-800`}>
              {t('Confirmed balance: {{sats}} sats', { sats: String(balanceSats) })}
            </p>
            <button type="submit" className={`${button} mt-4`} disabled={busy || amount.trim() === ''}>
              {stage.step === 'preparing' ? t('Checking the payment …') : t('Continue')}
            </button>
          </form>
        )}
        {(stage.step === 'review' || stage.step === 'confirming') && (
          <section aria-labelledby="waystone-review-title">
            <h3 id="waystone-review-title" className="text-base font-bold">
              {t('Check the payment')}
            </h3>
            <dl data-testid="waystone-review" className={card}>
              <div className={rowClass}>
                <dt>{t('To')}</dt>
                <dd className={`${mono} text-right`}>{stage.prepared.destination}</dd>
              </div>
              <div className={rowClass}>
                <dt>{t('Amount')}</dt>
                <dd>{t('{{sats}} sats', { sats: String(stage.prepared.amountSats) })}</dd>
              </div>
              <div className={rowClass}>
                <dt>{t('Network fee')}</dt>
                <dd>{t('{{sats}} sats', { sats: String(stage.prepared.feeSats) })}</dd>
              </div>
              <div className={rowClass}>
                <dt className="font-semibold">{t('Total')}</dt>
                <dd className="font-semibold">
                  {t('{{sats}} sats', { sats: String(stage.prepared.amountSats + stage.prepared.feeSats) })}
                </dd>
              </div>
            </dl>
            <p className={`mt-3 ${small} text-dfxGray-800`}>
              {t('Test coins without value. Your wallet asks you to confirm before anything is signed.')}
            </p>
            <button
              type="button"
              data-testid="waystone-confirm"
              className={`${button} mt-4`}
              disabled={stage.step === 'confirming'}
              onClick={() => void confirm(stage.prepared)}
            >
              {stage.step === 'confirming' ? t('Waiting for your confirmation …') : t('Confirm and send')}
            </button>
          </section>
        )}
        {stage.step === 'done' && (
          <section aria-labelledby="waystone-sent-title">
            <h3 id="waystone-sent-title" role="status" className="text-base font-bold">
              {t('The payment is pending.')}
            </h3>
            <p className={`mt-2 ${small}`}>
              {t('It shows as confirmed once the Waystone network includes it in a block.')}
            </p>
            <p className={`mt-3 ${mono}`}>
              <span className="sr-only">{t('Transaction ID')}: </span>
              {stage.sent.txid}
            </p>
            <button
              type="button"
              className={`${secondary} mt-3`}
              onClick={() => void copy(stage.sent.txid, TXID_COPIED)}
            >
              {t('Copy')}
            </button>
            <CopyStatus feedback={feedback} text={t} testId="waystone-sent-copy-status" />
            <button type="button" className={`${button} mt-4`} onClick={onClose}>
              {t('Done')}
            </button>
          </section>
        )}
        {notice && (
          <div id="waystone-send-error">
            <ErrorLine notice={notice} t={t} />
          </div>
        )}
      </div>
    </PasskeySheet>
  );
}

interface PasskeyWaystoneProps {
  // The open wallet session; its wallet-api calls carry its token.
  open: OpenPasskey;
  // The `useWalletApi` client of that session.
  walletApi: unknown;
  busy?: boolean;
}

// STG and PRD (build or page) render nothing and read nothing for Waystone.
export default function PasskeyWaystone(props: PasskeyWaystoneProps): JSX.Element | null {
  return waystoneEnvironmentAllowed() ? <WaystoneSection {...props} /> : null;
}

function WaystoneSection({ open, walletApi, busy = false }: PasskeyWaystoneProps): JSX.Element | null {
  const { translate } = useSettingsContext();
  // wallet-api's switch, from the config the wallet loads once; off until it reads exactly true.
  const switchedOn = useWalletFeature(WAYSTONE_FEATURE);
  const t: Translate = (key, params) => translate('screens/home', key, params);
  const [wallet, setWallet] = useState<WaystoneWallet>();
  const [phase, setPhase] = useState<Phase>({ step: 'loading' });
  const [account, setAccount] = useState<WaystoneAccount>();
  const [address, setAddress] = useState<WaystoneAddress>();
  const [notice, setNotice] = useState<Notice>();
  const [nodeDown, setNodeDown] = useState(false);
  const [sheet, setSheet] = useState<'receive' | 'send'>();
  const [visible, setVisible] = useState(document.visibilityState !== 'hidden');
  // The wallet of the current session; an answer for another one is dropped.
  const live = useRef<WaystoneWallet | undefined>(undefined);
  const reading = useRef<WaystoneWallet | undefined>(undefined);
  const api = useRef(walletApi);
  api.current = walletApi;
  const token = open.token;

  function stop(target: WaystoneWallet, code: WaystoneErrorCode | 'wrong-mode'): void {
    if (live.current !== target) return;
    live.current = undefined;
    target.dispose();
    setSheet(undefined);
    setPhase({ step: 'stopped', code });
  }

  function refused(target: WaystoneWallet, result: { code: WaystoneErrorCode; retryAfter?: number }): void {
    if (result.code === 'waystone-node-unavailable') setNodeDown(true);
    if (WAYSTONE_STOPPING_CODES.has(result.code)) return stop(target, result.code);
    setNotice({ code: result.code, retryAfter: result.retryAfter });
  }

  async function read(target: WaystoneWallet): Promise<WaystoneAccount | undefined> {
    if (reading.current === target) return undefined;
    reading.current = target;
    let result: Awaited<ReturnType<WaystoneWallet['account']>>;
    try {
      result = await target.account();
    } finally {
      if (reading.current === target) reading.current = undefined;
    }
    if (live.current !== target) return undefined;
    if (result.kind === 'error') {
      refused(target, result);
      return undefined;
    }
    // Only the shared mode is the network this wallet offers; any other mode stops it before anything is registered.
    if (waystoneMode(result.value) !== 'shared') {
      stop(target, 'wrong-mode');
      return undefined;
    }
    setAccount(result.value);
    setNodeDown(result.value.node.status === 'unavailable');
    setNotice(undefined);
    return result.value;
  }

  // The account first, then the wallet's stable address: registering it is what makes wallet-api grant the starting
  // test coins once. The account is read again after it.
  async function start(target: WaystoneWallet): Promise<void> {
    const first = await read(target);
    if (!first || live.current !== target) return;
    const registered = await target.address();
    if (live.current !== target) return;
    if (registered.kind === 'error') return refused(target, registered);
    setAddress(registered.value);
    setPhase({ step: 'ready' });
    await read(target);
  }

  // One Waystone wallet per session while the switch is on; another session, the switch going off or leaving the
  // wallet ends its use.
  useEffect(() => {
    if (!switchedOn) {
      setPhase({ step: 'unavailable' });
      return;
    }
    const opened = openWaystoneWallet(api.current, loadedWalletConfig());
    if (opened.kind === 'unavailable') {
      setPhase({ step: 'unavailable' });
      return;
    }
    const target = opened.wallet;
    live.current = target;
    setWallet(target);
    setPhase({ step: 'loading' });
    setAccount(undefined);
    setAddress(undefined);
    setNotice(undefined);
    setNodeDown(false);
    void start(target);
    return () => {
      if (live.current === target) {
        live.current = undefined;
        target.dispose();
      }
      setWallet(undefined);
      setSheet(undefined);
    };
  }, [token, switchedOn]);

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // The account is read every few seconds while the page is visible and the address is registered.
  useEffect(() => {
    if (!wallet || phase.step !== 'ready' || !visible) return;
    const timer = setInterval(() => void read(wallet), WAYSTONE_POLL_MS);
    return () => clearInterval(timer);
  }, [wallet, phase.step, visible]);

  // Nothing of Waystone where the wallet does not offer it, nor where wallet-api names another mode than shared.
  if (phase.step === 'unavailable' || (phase.step === 'stopped' && phase.code === 'wrong-mode')) return null;

  const shared = phase.step === 'ready' && waystoneMode(account) === 'shared';
  const ready = shared && address !== undefined && account !== undefined && wallet !== undefined;
  const balance = account ? waystoneBalance(account) : { confirmedSats: 0, unconfirmedSats: 0 };
  // The account's answer is newer than the registration's; the registration's grant shows until the account names one.
  const grant = waystoneWelcomeGrant(account) ?? waystoneWelcomeGrant(address);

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
      {phase.step === 'loading' && (
        <p role="status" data-testid="waystone-loading" className={`mt-2 ${small} text-dfxGray-800`}>
          {t('Loading Waystone …')}
        </p>
      )}
      {phase.step === 'stopped' && (
        <p role="alert" data-testid="waystone-stopped" className={`mt-2 ${small} text-dfxRedBlue-400`}>
          {/* wrong-mode returned above: only a code of the package is left. */}
          {t(WAYSTONE_ERROR_TEXT[phase.code as WaystoneErrorCode])}
        </p>
      )}
      {nodeDown && phase.step !== 'stopped' && (
        <div data-testid="waystone-node-unavailable" className={`mt-3 rounded-[16px] bg-dfxGray-300 p-4 ${small}`}>
          <p className="text-dfxRedBlue-400">{t(WAYSTONE_ERROR_TEXT['waystone-node-unavailable'])}</p>
          {wallet && (
            <button
              type="button"
              data-testid="waystone-retry"
              className={`${secondary} mt-3`}
              onClick={() => void (address ? read(wallet) : start(wallet))}
            >
              {t('Try again')}
            </button>
          )}
        </div>
      )}
      {notice && phase.step !== 'stopped' && notice.code !== 'waystone-node-unavailable' && (
        <div>
          <ErrorLine notice={notice} t={t} />
          {wallet && (
            <button
              type="button"
              data-testid="waystone-retry"
              className={`${secondary} mt-2`}
              onClick={() => void (address ? read(wallet) : start(wallet))}
            >
              {t('Try again')}
            </button>
          )}
        </div>
      )}
      {ready && (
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
            {grant && (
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
                {waystoneExplorerLink(account, 'tx', grant.txid) && (
                  <a
                    data-testid="waystone-grant-link"
                    className="shrink-0 text-sm text-dfxBlue-800 underline"
                    href={waystoneExplorerLink(account, 'tx', grant.txid)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('Explorer')}
                  </a>
                )}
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
          {account.utxos.length > 0 ? (
            <ul aria-label={t('Coins')} data-testid="waystone-coins" className={card}>
              {account.utxos.map((utxo) => (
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
                  {waystoneExplorerLink(account, 'tx', utxo.txid) && (
                    <a
                      data-testid="waystone-coin-link"
                      className="shrink-0 text-sm text-dfxBlue-800 underline"
                      href={waystoneExplorerLink(account, 'tx', utxo.txid)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t('Explorer')}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className={`mt-1 ${small}`}>{t('No coins yet.')}</p>
          )}
          <h3 className="mt-4 text-base font-bold">{t('Payments')}</h3>
          {account.payments.length > 0 ? (
            <ul aria-label={t('Payments')} className={card}>
              {account.payments.map((payment) => (
                <PaymentRow key={payment.id} payment={payment} account={account} t={t} />
              ))}
            </ul>
          ) : (
            <p className={`mt-1 ${small}`}>{t('No payments yet.')}</p>
          )}
          {sheet === 'receive' && <ReceiveSheet address={address.address} onClose={() => setSheet(undefined)} t={t} />}
          {sheet === 'send' && (
            <SendSheet
              wallet={wallet}
              balanceSats={balance.confirmedSats}
              onClose={() => setSheet(undefined)}
              onSent={() => void read(wallet)}
              onStop={(code) => stop(wallet, code)}
              t={t}
            />
          )}
        </>
      )}
    </section>
  );
}
