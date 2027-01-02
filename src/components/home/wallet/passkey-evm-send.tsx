import type {
  WalletAssetRegistry,
  WalletEvmAccount,
  WalletEvmFeeChoice,
  WalletEvmNetworkId,
  WalletEvmPayment,
} from '@dfx.swiss/core';
import type { EvmPaymentReview } from '@dfx.swiss/wallet';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { browserLanguages, typedSeparator } from './passkey-bitcoin';
import { CANCEL_REVIEW_TITLE } from './passkey-cancel-payment';
import {
  evmAssetOf,
  evmAssets,
  evmNetworkLabel,
  nativeAmount,
  parseAssetAmount,
  reviewAmount,
  type EvmAsset,
} from './passkey-evm-assets';
import {
  EVM_ERROR_NOT_REGISTERED,
  EVM_RECORDS_UNAVAILABLE,
  evmErrorText,
  type EvmText,
} from './passkey-evm-error-text';
import EvmOutgoing from './passkey-evm-outgoing';
import {
  clearEvmProgress,
  evmAccount,
  getEvmProgress,
  keptEvmPayment,
  payEvm,
  readEvmOutcome,
  restoreEvmPayments,
  retryEvmPayment,
  subscribeEvmPayment,
  takeEvmOutcome,
  type EvmProgress,
  type EvmReplaced,
} from './passkey-evm-payment';
import { evmSimulated } from './passkey-evm-receive';
import type { EvmShown } from './passkey-evm-records';
import type { EvmRegistration } from './passkey-evm-registration';
import {
  PASSKEY_ERROR_AMOUNT,
  PASSKEY_ERROR_DESTINATION,
  PASSKEY_ERROR_PAYMENT_IN_FLIGHT,
  PASSKEY_ERROR_SESSION,
  passkeyErrorCode,
} from './passkey-error-text';
import { formatFiatValue, PRICES_NOT_CURRENT } from './passkey-fiat-value';
import {
  evmAccountNews,
  evmPaymentNews,
  liveReadRefused,
  liveRetryDelay,
  liveVersionPolled,
  noteNews,
  useLiveVersion,
} from './passkey-live';
import { useOnline } from './passkey-offline';
import { useFollowedPayment } from './passkey-payment-status';
import { formatAssetBalance } from './passkey-portfolio';
import { fiatKey, type WalletCurrency } from './passkey-price';
import { getOpenPasskey, sameSession } from './passkey-session';
import { SPEED_UP_TITLE_OUTGOING } from './passkey-speed-up';
import { PAYMENT_MAY_HAVE_BEEN_SENT, PAYMENT_RESUBMIT_HINT } from './passkey-submit';
import {
  CHOICE_OFF,
  CHOICE_ON,
  DangerNotice,
  GroupedAddress,
  SEND_PRIMARY,
  SendLines,
  SendTxid,
  type FeeChoice,
} from './passkey-transfer';
import { useSendPageStep } from './passkey-wallet-page';

export const EVM_NO_ASSETS = 'No asset can be sent on these networks right now.';
export const EVM_ASSETS_FAILED = 'The assets could not be loaded. Please try again.';
export const EVM_MAXIMUM_HINT = 'The highest amount that can be sent. You see it before you confirm.';
// The storage of the device does not answer: whether an earlier payment has an outcome is not known (restoreEvmPayments).
export const EVM_RECORDS_UNREADABLE =
  'The storage of this browser does not respond, so the wallet cannot tell whether an earlier payment is still open. No new payment starts until it can, so that nothing is paid twice.';
// Every environment but Production (evmSimulated).
export const EVM_SIMULATED =
  'This is a test environment: these networks are simulated and no real funds move. Their coins are worth nothing.';
export const EVM_FEE_AT_MOST = 'Network fee (at most)';
export const EVM_L1_FEE =
  'This includes an estimated {{fee}} that the network charges for its base layer. That part can still change.';
export const EVM_SPEED_UP_BODY =
  'The wallet sends this payment again with a higher network fee. Recipient and amount stay the same. Only one of the two transactions can be carried out.';
export const EVM_CANCEL_BODY =
  'The wallet replaces this payment with one that moves nothing. Until that is confirmed, the original payment can still arrive.';
export const EVM_CANCEL_SENT = 'The cancellation was sent.';
export const EVM_CANCEL_MAY_BE_SENT = 'The cancellation may have been sent.';
export const EVM_CANCEL_RESUBMIT = 'Try again submits this same cancellation again.';
export const EVM_SPEED_UP_MAY_BE_SENT = 'The speed-up may have been sent.';
export const EVM_SPEED_UP_RESUBMIT = 'Try again submits this same speed-up again.';
// A payment whose page ended during the submit: this device has no signed transaction to submit again.
export const EVM_ASK_HINT =
  'Try again asks the wallet service what became of it. A new payment can start as soon as that is known.';
export const EVM_NOT_CARRIED_OUT = 'The network did not carry out this payment.';

const FEES: { choice: WalletEvmFeeChoice & FeeChoice; label: string }[] = [
  { choice: 'slow', label: 'Slow' },
  { choice: 'normal', label: 'Normal' },
  { choice: 'fast', label: 'Fast' },
];

const FIELD =
  'w-full rounded-[12px] border border-dfxGray-500 bg-white px-3 text-base text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:text-dfxGray-800';
const LABEL = 'text-sm font-semibold text-dfxBlue-800';

type Review = Readonly<EvmPaymentReview>;
type Loaded<T> = { value: T; error?: never } | { value?: never; error: unknown };
type Accounts = Partial<Record<WalletEvmNetworkId, Loaded<WalletEvmAccount>>>;
// The reads of one network's account: how many started, the newest one shown, whether a read other than the safety poll's
// was due and has not succeeded yet, and what the last answer said (noteNews).
interface AccountReads {
  started: number;
  shown: number;
  undelivered: boolean;
  news: { current: string | undefined };
}
type FieldError = { field: 'recipient' | 'amount'; text: string };
// The payment being prepared or reviewed. `open` ends with the way back and with the page: a review that arrives later
// is declined, and the package releases what it prepared.
interface Run {
  open: boolean;
  network?: WalletEvmNetworkId;
  answer?: (confirmed: boolean) => void;
}

/**
 * Sending on the EVM networks: the asset, the network, the recipient, the amount and the fee choice on one page, then
 * the review of the transaction this device checked, the confirmation and the result, and the payments that are still on
 * their way with Speed up and Cancel. wallet-api names the assets, balances, fees and the maximum; the wallet package
 * checks and signs. The page computes and decides nothing of a payment. The form, Speed up and Cancel show only on the
 * networks of wallet-api's newest offer and once the EVM address is confirmed (passkey-evm-registration.ts); a payment
 * the user confirmed shows until its outcome is known, whatever wallet-api offers.
 */
export default function PasskeyEvmSend({
  networks,
  registration,
  onRegister,
  loadRegistry,
  currency,
  onChanged,
  onDone,
}: {
  /** The EVM networks of wallet-api's newest offer. */
  networks: readonly WalletEvmNetworkId[];
  registration: EvmRegistration;
  /** Try again after a failed registration. */
  onRegister: () => void;
  loadRegistry: () => Promise<WalletAssetRegistry>;
  currency: WalletCurrency;
  /** A payment was sent, or may have been: the wallet reads its balances again. */
  onChanged: () => void;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const progress = useSyncExternalStore(subscribeEvmPayment, getEvmProgress, getEvmProgress);
  const step = useSendPageStep();
  const live = useLiveVersion();
  const online = useOnline();
  const [attempt, setAttempt] = useState(0);
  const [registry, setRegistry] = useState<Loaded<WalletAssetRegistry>>();
  const [accounts, setAccounts] = useState<Accounts>({});
  const [chosen, setChosen] = useState<{ key?: string; network?: WalletEvmNetworkId }>({});
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [max, setMax] = useState(false);
  const [fee, setFee] = useState<WalletEvmFeeChoice>('normal');
  const [fieldError, setFieldError] = useState<FieldError>();
  const [failure, setFailure] = useState<EvmText>();
  const [preparing, setPreparing] = useState(false);
  const [review, setReview] = useState<Review>();
  const run = useRef<Run>({ open: false });
  const accountReads = useRef<Partial<Record<WalletEvmNetworkId, AccountReads>>>({});
  const accountsLive = useRef(live);
  const outcomeNews = useRef<string | undefined>(undefined);
  const id = useId();
  const networkList = networks.join(',');
  const registered = registration === 'confirmed';

  const assets = useMemo(
    () =>
      (registry?.value ? evmAssets(registry.value, networks) : []).map((asset) => ({
        ...asset,
        networkName: evmNetworkLabel(asset.networkName, t),
      })),
    // `networks` is new on every render of the desk; its content decides.
    [registry, networkList, translate],
  );
  const loadRef = useRef(loadRegistry);
  loadRef.current = loadRegistry;

  // The form shows only once this device knows whether an earlier payment still has no outcome (restoreEvmPayments): then
  // the page shows that payment instead. While the device cannot say so, there is no form, and Try again asks it again.
  useEffect(() => {
    let alive = true;
    Promise.all([loadRef.current(), restoreEvmPayments()])
      .then(([value]) => alive && setRegistry({ value }))
      .catch((error: unknown) => alive && setRegistry({ error }));
    return () => {
      alive = false;
    };
  }, [attempt]);

  // The balances and the payments on their way, of every offered network: read once the address is confirmed, on
  // wallet-api's live event and after a payment. A read that fails keeps the last answer and is repeated until one
  // succeeds, unless wallet-api refuses it for good. A newer read ends the repetitions, not the answer of this one: an
  // answer shows unless a later read was shown already, so events in quick succession hold nothing back. A change that
  // only the safety poll finds is logged as a lost event (noteNews), as in passkey-payment-status.ts.
  useEffect(() => {
    const polledVersion = accountsLive.current !== live && liveVersionPolled();
    accountsLive.current = live;
    if (!registered) {
      // Another wallet registers its own address: nothing of the one before may stand in for its answer.
      setAccounts((current) => (Object.keys(current).length === 0 ? current : {}));
      Object.values(accountReads.current).forEach((reads) => {
        reads.undelivered = false;
        reads.news.current = undefined;
      });
      return undefined;
    }
    if (!online) return undefined;
    let stopped = false;
    const retries: ReturnType<typeof setTimeout>[] = [];
    const start = (network: WalletEvmNetworkId): void => {
      const reads = (accountReads.current[network] ??= {
        started: 0,
        shown: 0,
        undelivered: false,
        news: { current: undefined },
      });
      // Not while a read an event asked for is still to be repeated: this one delivers what that event announced.
      const polled = polledVersion && !reads.undelivered;
      if (!polled) reads.undelivered = true;
      read(network, reads, polled, 0);
    };
    const read = (network: WalletEvmNetworkId, reads: AccountReads, polled: boolean, failures: number): void => {
      const session = getOpenPasskey();
      const started = ++reads.started;
      const current = () => session !== undefined && sameSession(getOpenPasskey(), session);
      Promise.resolve()
        .then(() => evmAccount(network))
        .then(
          (value) => {
            if (!current() || started < reads.shown) return;
            reads.shown = started;
            // The newest read alone says that nothing is owed: an older answer may be from before the last event.
            if (started === reads.started) reads.undelivered = false;
            noteNews(reads.news, evmAccountNews(value), polled);
            setAccounts((known) => ({ ...known, [network]: { value } }));
          },
          (error: unknown) => {
            if (stopped || !current()) return;
            setAccounts((known) => (known[network]?.value ? known : { ...known, [network]: { error } }));
            // A refusal for good ends the delivery of what was announced: nothing is owed any more.
            if (liveReadRefused(error)) {
              reads.undelivered = false;
              return;
            }
            retries.push(setTimeout(() => read(network, reads, polled, failures + 1), liveRetryDelay(failures)));
          },
        );
    };
    networks.forEach(start);
    return () => {
      stopped = true;
      retries.forEach((retry) => clearTimeout(retry));
    };
  }, [networkList, registered, live, online, attempt, progress?.status]);

  // The state of the payment the page shows follows wallet-api's events, as that of a Bitcoin payment does: an open
  // outcome settles by itself, and a payment that was sent shows when it is not carried out after all. Not while Try
  // again asks for it. A change that only the safety poll finds is logged as a lost event, as in useSubmittedPayment.
  const followedId =
    progress?.status === 'unknown' || progress?.status === 'done' ? progress.review.prepareId : undefined;
  // A later read is compared with what the submit answered.
  useEffect(() => {
    if (progress?.status === 'done') outcomeNews.current = evmPaymentNews(progress.payment);
    return () => {
      outcomeNews.current = undefined;
    };
  }, [followedId]);
  useFollowedPayment(followedId, readEvmOutcome, (outcome, { polled }) => {
    if (followedId === undefined) return;
    // No outcome is an answer all the same: one the safety poll finds after it was announced by no event.
    if (outcome === undefined) outcomeNews.current ??= '';
    else noteNews(outcomeNews, outcome.status === 'done' ? evmPaymentNews(outcome.payment) : outcome.status, polled);
    void takeEvmOutcome(followedId, outcome).then((settled) => {
      if (!settled) return;
      setFailure(undefined);
      onChanged();
    });
  });

  function leaveRun(): void {
    run.current.open = false;
    run.current.answer?.(false);
    setPreparing(false);
    setReview(undefined);
  }

  // Leaving the page declines what is not confirmed yet. A confirmed payment goes on, and its result shows on return.
  useEffect(
    () => () => {
      run.current.open = false;
      run.current.answer?.(false);
    },
    [],
  );

  // wallet-api no longer offers the network of the payment that is being prepared or reviewed: it is declined. One the
  // user confirmed goes on to its outcome.
  useEffect(() => {
    const { open, network } = run.current;
    if (!open || network === undefined || networks.includes(network)) return;
    if (getEvmProgress()?.status !== 'submitting') leaveRun();
  }, [networkList]);

  const submitting = progress?.status === 'submitting';
  const setBack = step?.setBack;
  const canLeaveRun = (preparing || review !== undefined) && !submitting;
  // The one way back, top left: from a payment that is being prepared or reviewed to the form.
  useEffect(() => {
    setBack?.(canLeaveRun ? leaveRun : undefined);
    return () => setBack?.(undefined);
  }, [setBack, canLeaveRun]);

  async function pay(
    network: WalletEvmNetworkId,
    start: Parameters<typeof payEvm>[0],
    replaced?: EvmReplaced,
  ): Promise<void> {
    // A second tap before the page changed starts nothing.
    if (run.current.open) return;
    const own: Run = { open: true, network };
    run.current = own;
    setFailure(undefined);
    setFieldError(undefined);
    setPreparing(true);
    try {
      await payEvm(
        start,
        (shown) =>
          new Promise<boolean>((resolve) => {
            if (!own.open) {
              resolve(false);
              return;
            }
            own.answer = resolve;
            setPreparing(false);
            setReview(shown);
          }),
        replaced,
      );
      onChanged();
    } catch (error) {
      // The user went back: that is no failure. Neither is a closed password prompt of a speed-up or a cancellation: the
      // original payment goes on, and the page says nothing, as the cancellation of a Bitcoin payment does.
      const declined = replaced !== undefined && passkeyErrorCode(error) === 'send-cancelled';
      if (own.open && !declined) setFailure(evmErrorText(error, assets, replaced?.kind));
    } finally {
      if (run.current === own) {
        own.open = false;
        setPreparing(false);
        setReview(undefined);
      }
    }
  }

  function confirmReview(): void {
    run.current.answer?.(true);
  }

  // The confirmed payment, or the one to confirm: its outcome, once there is one, takes the place of the review.
  const shown = progress?.status === 'submitting' ? progress.review : progress === undefined ? review : undefined;
  if (shown !== undefined) {
    return (
      <EvmReview review={shown} assets={assets} currency={currency} submitting={submitting} onConfirm={confirmReview} />
    );
  }
  if (progress !== undefined && progress.status !== 'submitting' && progress.status !== 'refused') {
    return (
      <EvmOutcome
        progress={progress}
        assets={assets}
        onRetry={() => {
          retryEvmPayment()
            .then(onChanged)
            .catch((error: unknown) => setFailure(evmErrorText(error, assets, progress.review.kind)));
        }}
        failure={failure}
        onDone={() => {
          clearEvmProgress();
          onDone();
        }}
      />
    );
  }

  if (preparing) {
    return (
      <p role="status" className="px-4 pt-6 text-base text-dfxGray-800" data-testid="passkey-evm-preparing">
        {t('Preparing the payment…')}
      </p>
    );
  }
  if (registry?.value === undefined || registration === 'waiting') {
    return registry === undefined || registry.value !== undefined ? (
      <p role="status" className="px-4 pt-6 text-base text-dfxGray-800">
        {t('Loading assets')}
      </p>
    ) : (
      <div className="grid gap-4 px-4 pt-4" data-testid="passkey-evm-assets-failed">
        <p role="alert" className="text-base text-dfxGray-800">
          {t(loadFailure(registry.error))}
        </p>
        <button type="button" className={SEND_PRIMARY} onClick={() => setAttempt((value) => value + 1)}>
          {t('Try again')}
        </button>
      </div>
    );
  }

  const sendable = assets.filter((asset) => asset.send);
  const selected =
    sendable.find(
      (asset) => asset.key === chosen.key && (chosen.network === undefined || asset.network === chosen.network),
    ) ?? sendable[0];
  const outgoing = networks.flatMap((network) => accounts[network]?.value?.outgoing ?? []);
  const shownFailure =
    failure ??
    (progress?.status === 'refused' ? evmErrorText(progress.error, assets, progress.review.kind) : undefined);
  const notice = shownFailure && (
    <DangerNotice testId="passkey-evm-failure" title={t(shownFailure.text, shownFailure.values)} />
  );
  const list = (
    <EvmOutgoing
      payments={outgoing}
      assets={assets}
      onSpeedUp={(payment) => replace(payment, 'speedUp')}
      onCancel={(payment) => replace(payment, 'cancel')}
    />
  );

  function replace(payment: WalletEvmPayment, kind: 'speedUp' | 'cancel'): void {
    const { network, prepareId } = payment;
    const target = { network, prepareId, kept: keptEvmPayment(prepareId) };
    void pay(
      network,
      (send, confirm) =>
        kind === 'speedUp' ? send.speedUp({ ...target, fee: 'fast' }, confirm) : send.cancelPayment(target, confirm),
      { kind, prepareIds: payment.replaces ? [payment.replaces, prepareId] : [prepareId] },
    );
  }

  // wallet-api has not confirmed this wallet's address: no form, no Speed up and no Cancel.
  if (!registered) {
    return (
      <div className="grid gap-4 px-4 pt-4" data-testid="passkey-evm-unregistered">
        {notice}
        <p role="alert" className="text-base text-dfxGray-800">
          {t(EVM_ERROR_NOT_REGISTERED)}
        </p>
        <button type="button" className={SEND_PRIMARY} onClick={onRegister}>
          {t('Try again')}
        </button>
      </div>
    );
  }

  if (selected === undefined) {
    return (
      <div className="grid gap-6 px-4 pt-4">
        {notice}
        <p role="status" className="text-base text-dfxGray-800" data-testid="passkey-evm-no-assets">
          {t(EVM_NO_ASSETS)}
        </p>
        {list}
      </div>
    );
  }

  const kinds = sendable.filter((asset, index) => sendable.findIndex((item) => item.key === asset.key) === index);
  const forms = sendable.filter((asset) => asset.key === selected.key);
  const account = accounts[selected.network];
  // wallet-api still sends a payment of this network, also one from another device: it prepares no other one before that.
  const unresolved = account?.value?.unresolved === true;
  const balance = account?.value?.balances.find((item) => item.assetId === selected.id)?.amount;
  const errorOf = (field: FieldError['field']) => (fieldError?.field === field ? fieldError.text : undefined);

  function submit(asset: EvmAsset): void {
    const to = recipient.trim();
    if (to === '') {
      setFieldError({ field: 'recipient', text: PASSKEY_ERROR_DESTINATION });
      return;
    }
    const units = max ? 'max' : parseAssetAmount(amount, asset.decimals, typedSeparator(browserLanguages()));
    if (units === undefined) {
      setFieldError({ field: 'amount', text: amount.trim() === '' ? 'Enter an amount' : PASSKEY_ERROR_AMOUNT });
      return;
    }
    const { network, asset: contract } = asset;
    void pay(network, (send, confirm) =>
      send.send({ network, asset: contract, recipient: to, amount: units, fee }, confirm),
    );
  }

  return (
    <section className="mx-auto grid w-full max-w-[520px] gap-5 px-4 pb-6 pt-4" data-testid="passkey-evm-send">
      {notice}
      {evmSimulated() && <SimulatedNotice />}
      {unresolved && (
        <p role="status" className="text-base text-dfxGray-800" data-testid="passkey-evm-unresolved">
          {t(PASSKEY_ERROR_PAYMENT_IN_FLIGHT)}
        </p>
      )}
      {unresolved && list}
      <div className="grid gap-1">
        <label htmlFor={`${id}-asset`} className={LABEL}>
          {t('Asset')}
        </label>
        <select
          id={`${id}-asset`}
          className={`${FIELD} h-[52px]`}
          value={selected.key}
          onChange={(event) => {
            const key = event.target.value;
            // The network stays where the asset exists on it.
            const stays = sendable.some((asset) => asset.key === key && asset.network === selected.network);
            setChosen({ key, network: stays ? selected.network : undefined });
          }}
        >
          {kinds.map((asset) => (
            <option key={asset.key} value={asset.key}>
              {asset.name === asset.symbol ? asset.symbol : `${asset.symbol} · ${asset.name}`}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1">
        <label htmlFor={`${id}-network`} className={LABEL}>
          {t('Network')}
        </label>
        <select
          id={`${id}-network`}
          className={`${FIELD} h-[52px]`}
          value={selected.network}
          onChange={(event) => setChosen({ key: selected.key, network: event.target.value as WalletEvmNetworkId })}
        >
          {forms.map((asset) => (
            <option key={asset.network} value={asset.network}>
              {asset.networkName}
            </option>
          ))}
        </select>
        {account?.error !== undefined && (
          <p role="status" className="text-sm text-dfxGray-800" data-testid="passkey-evm-account-failed">
            {t(evmErrorText(account.error, assets).text)}
          </p>
        )}
      </div>
      <div className="grid gap-1">
        <label htmlFor={`${id}-recipient`} className={LABEL}>
          {t('Recipient')}
        </label>
        <textarea
          id={`${id}-recipient`}
          className={`${FIELD} min-h-[72px] break-all py-3 font-mono text-sm`}
          value={recipient}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore="true"
          data-lpignore="true"
          data-form-type="other"
          aria-invalid={errorOf('recipient') ? true : undefined}
          aria-describedby={errorOf('recipient') ? `${id}-recipient-error` : undefined}
          onChange={(event) => {
            setRecipient(event.target.value);
            setFieldError(undefined);
          }}
        />
        <FieldErrorText id={`${id}-recipient-error`} text={errorOf('recipient')} t={t} />
      </div>
      <div className="grid gap-1">
        <label htmlFor={`${id}-amount`} className={LABEL}>
          {t('Amount ({{currency}})', { currency: selected.symbol })}
        </label>
        <div className="flex gap-2">
          <input
            id={`${id}-amount`}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className={`${FIELD} h-[52px] min-w-0 flex-1 tabular-nums`}
            value={max ? '' : amount}
            placeholder={max ? t('Maximum') : '0'}
            disabled={max}
            aria-invalid={errorOf('amount') ? true : undefined}
            aria-describedby={`${id}-amount-hint${errorOf('amount') ? ` ${id}-amount-error` : ''}`}
            onChange={(event) => {
              setAmount(event.target.value);
              setFieldError(undefined);
            }}
          />
          <button
            type="button"
            aria-pressed={max}
            className={max ? CHOICE_ON : CHOICE_OFF}
            onClick={() => {
              setMax(!max);
              setFieldError(undefined);
            }}
          >
            {t('Maximum')}
          </button>
        </div>
        <p id={`${id}-amount-hint`} className="text-sm text-dfxGray-800" data-testid="passkey-evm-available">
          {max
            ? t(EVM_MAXIMUM_HINT)
            : balance !== undefined
              ? t('Available {{amount}}', { amount: formatAssetBalance(balance, selected) })
              : null}
        </p>
        <FieldErrorText id={`${id}-amount-error`} text={errorOf('amount')} t={t} />
      </div>
      <div className="grid gap-2" role="group" aria-labelledby={`${id}-fee`}>
        <span id={`${id}-fee`} className={LABEL}>
          {t('Network fee')}
        </span>
        <div className="flex flex-wrap gap-2">
          {FEES.map(({ choice, label }) => (
            <button
              key={choice}
              type="button"
              aria-pressed={fee === choice}
              className={fee === choice ? CHOICE_ON : CHOICE_OFF}
              onClick={() => setFee(choice)}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      <button type="button" className={SEND_PRIMARY} disabled={unresolved} onClick={() => submit(selected)}>
        {t('Continue')}
      </button>
      {!unresolved && list}
    </section>
  );
}

type Translate = (key: string, values?: Record<string, string>) => string;

// Why there is no form: this device cannot read what it kept of earlier payments, the session has ended, or the assets
// are missing.
function loadFailure(error: unknown): string {
  const code = passkeyErrorCode(error);
  if (code === EVM_RECORDS_UNAVAILABLE) return EVM_RECORDS_UNREADABLE;
  return code === 'SessionRequired' ? PASSKEY_ERROR_SESSION : EVM_ASSETS_FAILED;
}

function SimulatedNotice(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <p className="text-sm text-dfxGray-800" data-testid="passkey-evm-simulated">
      {translate('screens/home', EVM_SIMULATED)}
    </p>
  );
}

function FieldErrorText({ id, text, t }: { id: string; text?: string; t: Translate }): JSX.Element | null {
  return text === undefined ? null : (
    <p id={id} role="alert" className="text-sm text-[#ae445f]">
      {t(text)}
    </p>
  );
}

// The heading of a step takes the focus, so a screen reader announces the step.
function StepHeading({ children }: { children: string }): JSX.Element {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <h2 ref={ref} tabIndex={-1} className="text-[20px] font-bold text-dfxBlue-800 focus:outline-none">
      {children}
    </h2>
  );
}

const REVIEW_TEXTS: Record<Review['kind'], { title: string; body?: string; confirm: string }> = {
  payment: { title: 'Check the payment', confirm: 'Confirm and send' },
  speedUp: { title: SPEED_UP_TITLE_OUTGOING, body: EVM_SPEED_UP_BODY, confirm: 'Speed up' },
  cancel: { title: CANCEL_REVIEW_TITLE, body: EVM_CANCEL_BODY, confirm: 'Cancel payment' },
};

// The amount of the payment a review or a result is about: what the checked transaction moves, and for a cancellation,
// whose transaction moves nothing, the payment it stops (undefined for an asset the registry no longer lists).
function paymentAmount(review: EvmShown, assets: readonly EvmAsset[]): string | undefined {
  if (review.kind !== 'cancel') return reviewAmount(review, assets);
  const asset = evmAssetOf(assets, review.network, review.payment.asset);
  return asset && formatAssetBalance(review.payment.amount, asset);
}

function networkName({ network }: EvmShown, assets: readonly EvmAsset[], t: Translate): string {
  return assets.find((asset) => asset.network === network)?.networkName ?? evmNetworkLabel(network, t);
}

// Every figure is the package's review of the transaction it will sign; the values in the display currency are
// wallet-api's.
function EvmReview({
  review,
  assets,
  currency,
  submitting,
  onConfirm,
}: {
  review: Review;
  assets: readonly EvmAsset[];
  currency: WalletCurrency;
  submitting: boolean;
  onConfirm: () => void;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t: Translate = (key, values) => translate('screens/home', key, values);
  const [confirmed, setConfirmed] = useState(false);
  const { title, body, confirm } = REVIEW_TEXTS[review.kind];
  const fiat = FeatureFlags.walletFiatValues ? review.fiat : undefined;
  const values = fiat?.[fiatKey(currency)];
  const amount = paymentAmount(review, assets);
  const fee = nativeAmount(review.feeCeiling, review.network, assets);
  const l1Fee = review.l1DataFee > BigInt(0) ? nativeAmount(review.l1DataFee, review.network, assets) : undefined;
  const withFiat = (text: string, value: string | null | undefined) => (
    <>
      <span className="break-all">{text}</span>
      {value != null && (
        <span className="block text-sm font-normal text-dfxGray-800">{formatFiatValue(value, currency, locale)}</span>
      )}
    </>
  );
  return (
    <section
      className="mx-auto grid w-full max-w-[520px] gap-4 px-4 pb-6 pt-4"
      data-testid="passkey-evm-review"
      aria-busy={submitting || confirmed}
    >
      <StepHeading>{t(title)}</StepHeading>
      {body && <p className="text-base text-dfxGray-800">{t(body)}</p>}
      <SendLines
        lines={[
          ...(amount === undefined
            ? []
            : [{ label: t('Amount'), value: withFiat(amount, values?.amount), testId: 'passkey-evm-amount' }]),
          {
            label: t('Recipient'),
            value: <GroupedAddress address={review.payment.recipient} />,
            testId: 'passkey-evm-recipient',
          },
          { label: t('Network'), value: networkName(review, assets, t), testId: 'passkey-evm-network' },
          ...(fee === undefined
            ? []
            : [{ label: t(EVM_FEE_AT_MOST), value: withFiat(fee, values?.fee), testId: 'passkey-evm-fee' }]),
        ]}
      />
      {l1Fee !== undefined && (
        <p className="text-sm text-dfxGray-800" data-testid="passkey-evm-l1-fee">
          {t(EVM_L1_FEE, { fee: l1Fee })}
        </p>
      )}
      {(evmSimulated() || review.fiat?.testValue) && <SimulatedNotice />}
      {values && fiat?.stale && <p className="text-sm text-dfxGray-800">{t(PRICES_NOT_CURRENT)}</p>}
      <button
        type="button"
        className={SEND_PRIMARY}
        // Nothing is confirmed while the review cannot say what it costs (the assets are not loaded).
        disabled={submitting || confirmed || fee === undefined}
        onClick={() => {
          setConfirmed(true);
          onConfirm();
        }}
      >
        {t(submitting || confirmed ? 'Sending…' : confirm)}
      </button>
    </section>
  );
}

// What may have been sent when a submit got no answer, and what Try again does while this device has the signed bytes.
const MAY_BE_SENT: Record<Review['kind'], string> = {
  payment: PAYMENT_MAY_HAVE_BEEN_SENT,
  speedUp: EVM_SPEED_UP_MAY_BE_SENT,
  cancel: EVM_CANCEL_MAY_BE_SENT,
};
const RESUBMIT_HINT: Record<Review['kind'], string> = {
  payment: PAYMENT_RESUBMIT_HINT,
  speedUp: EVM_SPEED_UP_RESUBMIT,
  cancel: EVM_CANCEL_RESUBMIT,
};

function doneTitle(review: EvmShown, payment: WalletEvmPayment): string {
  if (payment.state === 'reverted') return EVM_NOT_CARRIED_OUT;
  return review.kind === 'cancel' ? EVM_CANCEL_SENT : 'Payment sent';
}

function EvmOutcome({
  progress,
  assets,
  failure,
  onRetry,
  onDone,
}: {
  progress: Extract<EvmProgress, { status: 'done' | 'unknown' | 'checking' }>;
  assets: readonly EvmAsset[];
  failure?: EvmText;
  onRetry: () => void;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t: Translate = (key, values) => translate('screens/home', key, values);
  const [copied, setCopied] = useState(false);
  const { review } = progress;
  const hash = progress.status === 'done' ? progress.payment.hash : progress.signed?.hash;
  const amount = paymentAmount(review, assets);
  const copy = (text: string) => {
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };
  return (
    <section className="mx-auto grid w-full max-w-[520px] gap-4 px-4 pb-6 pt-4" data-testid="passkey-evm-outcome">
      {progress.status === 'done' ? (
        // A new state is a new heading: it takes the focus and is announced.
        <StepHeading key={progress.payment.state === 'reverted' ? 'reverted' : 'sent'}>
          {t(doneTitle(review, progress.payment))}
        </StepHeading>
      ) : (
        <DangerNotice
          testId="passkey-evm-unknown"
          title={t(MAY_BE_SENT[review.kind])}
          hint={t(progress.signed ? RESUBMIT_HINT[review.kind] : EVM_ASK_HINT)}
          extra={failure && t(failure.text, failure.values)}
        />
      )}
      <SendLines
        lines={[
          ...(amount === undefined ? [] : [{ label: t('Amount'), value: amount }]),
          { label: t('Recipient'), value: <GroupedAddress address={review.payment.recipient} /> },
          { label: t('Network'), value: networkName(review, assets, t) },
          ...(hash
            ? [
                {
                  label: t('Transaction'),
                  value: <SendTxid txid={hash} copied={copied} onCopy={() => copy(hash)} testId="passkey-evm-hash" />,
                },
              ]
            : []),
        ]}
      />
      <p role="status" className="sr-only">
        {copied ? t('Copied') : ''}
      </p>
      <button
        type="button"
        className={SEND_PRIMARY}
        disabled={progress.status === 'checking'}
        onClick={progress.status === 'done' ? onDone : onRetry}
      >
        {t(progress.status === 'done' ? 'Done' : 'Try again')}
      </button>
    </section>
  );
}
