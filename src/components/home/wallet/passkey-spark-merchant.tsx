import type { SparkWalletLnurlShown, SparkWalletPreparedSend } from '@dfx.swiss/core';
import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  SparkPaymentHeadline,
  SparkPaymentRows,
  SparkPaymentTitle,
  SparkProgress,
  type SparkFact,
  type SparkProgressProps,
} from './passkey-spark-payment';
import { PRIMARY, QUIET } from './passkey-spark-receive';
import { DangerNotice } from './passkey-transfer';

// The merchant confirmation of scan to pay: the prepared send of a lookup, as the device checked it before the user is
// asked (`lnurl` of the package's prepared send, README of @dfx.swiss/wallet, "Scan to pay"). Only fields the device
// verified are shown (security review A2): the receiver is the description the device found bound to the invoice (the
// `text/plain` entry of the metadata whose hash the invoice carries); the fiat amount is the one the package read from
// that bound text (the DFX API's `<payee> - <CCY> <amount>`), shown after the sats as the amount the invoice text names;
// the server is the host of the scanned code. wallet-api's merchant name, fiat amount and host are never shown. The
// sats are the headline; they, the fee and the total are those the device signs after the yes; the invoice runs out
// at `expiresAt` (the earlier of the quote's
// and the invoice's expiry), and after that the payment can only go on with a new invoice of the same target. The
// confirming click calls the package's confirmSend itself, so the passkey prompt of wallet-api's
// transactionPasskeyConfirmation opens inside the click. This view computes no amount and decides nothing about the
// payment.

export const SPARK_MERCHANT_BOUND =
  'The receiver and the amount are those of the invoice your wallet checked. Nothing is paid before you confirm.';
// The fiat amount the bound invoice text names (never wallet-api's word).
export const SPARK_MERCHANT_FIAT = 'Amount in the invoice text';
export const SPARK_MERCHANT_VALID = 'Valid for {{time}}';
export const SPARK_MERCHANT_EXPIRED = 'This invoice has run out. Nothing was paid.';
export const SPARK_MERCHANT_PAYING = 'Paying {{merchant}}…';
export const SPARK_MERCHANT_PAID = 'Paid to {{merchant}}';
export const SPARK_MERCHANT_SERVER = 'Server';

// The time left until `expiresAt`, in whole seconds, never below zero; zero for a time that cannot be read.
export function sparkSecondsLeft(expiresAt: string, now: number): number {
  const end = Date.parse(expiresAt);
  return Number.isFinite(end) ? Math.max(0, Math.floor((end - now) / 1000)) : 0;
}

// Minutes and seconds, as a countdown shows them: 9:05, 0:59, 0:00.
export function sparkCountdown(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// The fiat amount of a payment link in its currency, as the locale writes it; as named for a currency it cannot write.
export function sparkFiatText(fiat: { asset: string; amount: number }, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: fiat.asset }).format(fiat.amount);
  } catch {
    return `${fiat.amount} ${fiat.asset}`;
  }
}

// The figures of a scan to pay in sats: the prepared send's, or those wallet-api stored with the send.
export interface SparkMerchantFigures {
  amountSat?: number | null;
  feeSat?: number | null;
  totalSat?: number | null;
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

// The rows of a scan to pay in the order of security review A2: the sats, the fee and the total, then the fiat amount
// the bound invoice text names, then the scanned server. A figure that is no number is the grey bar of a fact not known
// yet while the payment is under way (`pending`), and no row once it has ended.
function merchantRows(
  t: Translate,
  locale: string,
  shown: SparkWalletLnurlShown | undefined,
  figures: SparkMerchantFigures,
  pending: boolean,
): [string, SparkFact][] {
  const rows: [string, SparkFact][] = [];
  const figure = (label: string, value: number | null | undefined): void => {
    if (typeof value === 'number') rows.push([label, `${value} ${t('sats')}`]);
    else if (pending) rows.push([label, null]);
  };
  figure(t('Amount (sats)'), figures.amountSat);
  figure(t('Network fee'), figures.feeSat);
  figure(t('Total'), figures.totalSat);
  if (shown?.fiat) rows.push([t(SPARK_MERCHANT_FIAT), sparkFiatText(shown.fiat, locale)]);
  if (shown?.host) rows.push([t(SPARK_MERCHANT_SERVER), shown.host]);
  return rows;
}

// The total as the headline: the figure, the bar while it is not known yet, or none once the payment has ended.
function merchantHeadline(t: Translate, totalSat: number | null | undefined, pending: boolean): SparkFact | undefined {
  if (typeof totalSat === 'number') return `${totalSat} ${t('sats')}`;
  return pending ? null : undefined;
}

// The place of the countdown of the confirmation on the screens before and after it, at the same height, so that the
// countdown does not move the progress or the button (rows and details of the checked invoice still may); it shows nothing and is hidden from screen readers.
function CountdownPlace({ t }: { t: Translate }): JSX.Element {
  return (
    <p aria-hidden="true" className="invisible text-center text-sm font-semibold tabular-nums">
      {t(SPARK_MERCHANT_VALID, { time: sparkCountdown(0) })}
    </p>
  );
}

// The steady screen of a scan to pay before the device has checked an invoice: while the payment request is looked
// up, while the device fetches the invoice itself and while the payment of that invoice is prepared. The receiver and
// the figures are not known yet, except `amountSat`: the sats the current lookup or device fetch requests (an entered
// amount, or the one amount of a pay request with a single amount) and, while preparing, the amount of the invoice the
// device checked itself or the sats the lookup of the paid invoice asked for; the progress stands where the confirm button will be, below the place of the countdown and of the sentence about
// the checked invoice, which the confirmation shows there.
export function SparkMerchantPending({
  progress,
  receiver,
  amountSat,
  testId,
  actions,
}: {
  progress: SparkProgressProps;
  // The receiver as the device read it from the scanned text (the Lightning address or the link), if known.
  receiver?: string;
  amountSat?: number;
  testId: string;
  actions?: ReactNode;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t: Translate = (key, values) => translate('screens/home', key, values);
  const rows = merchantRows(t, locale, undefined, { amountSat }, true);
  if (receiver) rows.push([t('To'), receiver]);
  return (
    <div className="grid gap-3" data-testid={testId}>
      <div className="grid gap-1 pt-2 text-center">
        <SparkPaymentTitle text={null} />
        <SparkPaymentHeadline text={null} />
      </div>
      <SparkPaymentRows rows={rows} />
      <CountdownPlace t={t} />
      <p aria-hidden="true" className="invisible text-sm leading-[1.43]">
        {t(SPARK_MERCHANT_BOUND)}
      </p>
      <SparkProgress {...progress} />
      {actions}
    </div>
  );
}

interface MerchantConfirmProps {
  prepared: SparkWalletPreparedSend;
  shown: SparkWalletLnurlShown;
  // Amount, fee and total are numbers of sats: only then can the payment be confirmed.
  complete: boolean;
  // What the confirm step says besides: a renewal, a missing figure (`notices`); the leaf swap, the binding fee and
  // the passkey step of transactionPasskeyConfirmation (`details`), as for every Lightning payment.
  notices?: ReactNode;
  details?: ReactNode;
  // The package's confirmSend: the click handler itself.
  onConfirm: () => void;
  onRefresh: () => void;
  onDecline: () => void;
  // The invoice ran out: the payment goes on with a new invoice of the same target.
  onNewInvoice: () => void;
  clock?: () => number;
}

export function PasskeySparkMerchantConfirm({
  prepared,
  shown,
  complete,
  notices,
  details,
  onConfirm,
  onRefresh,
  onDecline,
  onNewInvoice,
  clock = Date.now,
}: MerchantConfirmProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const [now, setNow] = useState(clock);
  useEffect(() => {
    const timer = setInterval(() => setNow(clock()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = sparkSecondsLeft(shown.expiresAt, now);
  const expired = left === 0;

  // Without all three figures none is shown as if it were the payment (and nothing can be confirmed).
  const rows = merchantRows(t, locale, shown, complete ? prepared : {}, false);

  return (
    <div className="grid gap-3" data-testid="passkey-spark-merchant-confirm">
      {notices}
      <div className="grid gap-1 pt-2 text-center">
        <SparkPaymentTitle text={shown.description} />
        <SparkPaymentHeadline text={complete ? `${prepared.totalSat} ${t('sats')}` : undefined} />
      </div>
      <SparkPaymentRows rows={rows} />
      {expired ? (
        <DangerNotice title={t(SPARK_MERCHANT_EXPIRED)} testId="passkey-spark-merchant-expired" />
      ) : (
        <p
          role="timer"
          aria-live="off"
          className="text-center text-sm font-semibold tabular-nums text-dfxBlue-800"
          data-testid="passkey-spark-merchant-countdown"
        >
          {t(SPARK_MERCHANT_VALID, { time: sparkCountdown(left) })}
        </p>
      )}
      <p className="text-sm leading-[1.43] text-dfxGray-800">{t(SPARK_MERCHANT_BOUND)}</p>
      {details}
      {expired ? (
        <button type="button" className={PRIMARY} onClick={onNewInvoice}>
          {t('Get a new invoice')}
        </button>
      ) : (
        // The package's confirmSend is the click handler itself: it has opened the passkey prompt when it returns.
        <button type="button" className={PRIMARY} disabled={!complete} onClick={onConfirm}>
          {t('Confirm and send')}
        </button>
      )}
      {expired ? null : (
        <button type="button" className={QUIET} onClick={onRefresh}>
          {t('Refresh the offer')}
        </button>
      )}
      <button type="button" className={QUIET} onClick={onDecline}>
        {t('Back')}
      </button>
    </div>
  );
}

// The confirmed scan to pay on its way and paid, on the screen of its confirmation: the bound description the user
// confirmed, the figures and the server. On its way the figures are those of the confirmed prepared send (the device
// signs exactly them) and the progress stands where the confirm button was, by default "Paying <receiver>…"; paid, the
// figures are those wallet-api stored with the send, and the place of the button says to whom it was paid. Ended
// without a payment (`end`), the confirmed figures stay and the place of the button holds the notice of the end.
export function SparkMerchantStatus({
  shown,
  paid,
  amountSat,
  feeSat,
  totalSat,
  notices,
  details,
  progress,
  end,
}: {
  shown: SparkWalletLnurlShown;
  paid: boolean;
  // What stands above the payment, as above it on the confirm step (the place of a renewal's notice).
  notices?: ReactNode;
  // What the confirm step said of the payment besides its figures (the leaf swap, the binding fee), kept in place.
  details?: ReactNode;
  progress?: Omit<SparkProgressProps, 'nothingSent'>;
  end?: ReactNode;
} & SparkMerchantFigures): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t: Translate = (key, values) => translate('screens/home', key, values);
  const pending = !paid;
  const rows = merchantRows(t, locale, shown, { amountSat, feeSat, totalSat }, pending);
  const testId = paid
    ? 'passkey-spark-merchant-paid'
    : end !== undefined
      ? 'passkey-spark-merchant-ended'
      : 'passkey-spark-merchant-paying';
  return (
    <div className="grid gap-3" data-testid={testId}>
      {notices}
      <div className="grid gap-1 pt-2 text-center">
        <SparkPaymentTitle text={shown.description} />
        <SparkPaymentHeadline text={merchantHeadline(t, totalSat, pending)} />
      </div>
      {rows.length > 0 ? <SparkPaymentRows rows={rows} /> : null}
      <CountdownPlace t={t} />
      <p className="text-sm leading-[1.43] text-dfxGray-800">{t(SPARK_MERCHANT_BOUND)}</p>
      {details}
      {paid ? (
        <p className="flex min-h-[52px] items-center justify-center text-center text-base font-semibold text-dfxBlue-800">
          <span role="status">{t(SPARK_MERCHANT_PAID, { merchant: shown.description })}</span>
        </p>
      ) : end !== undefined ? (
        end
      ) : (
        // After the yes: the progress never says that nothing was sent.
        <SparkProgress
          text={progress?.text ?? SPARK_MERCHANT_PAYING}
          values={progress?.values ?? { merchant: shown.description }}
          testId={progress?.testId ?? 'passkey-spark-merchant-progress'}
          nothingSent={false}
        />
      )}
    </div>
  );
}
