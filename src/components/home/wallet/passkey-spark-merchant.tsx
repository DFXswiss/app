import type { SparkWalletLnurlShown, SparkWalletPreparedSend } from '@dfx.swiss/core';
import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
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

  const rows: [string, string][] = [];
  if (complete) {
    rows.push(
      [t('Amount (sats)'), `${prepared.amountSat} ${t('sats')}`],
      [t('Network fee'), `${prepared.feeSat} ${t('sats')}`],
      [t('Total'), `${prepared.totalSat} ${t('sats')}`],
    );
  }
  if (shown.fiat) rows.push([t(SPARK_MERCHANT_FIAT), sparkFiatText(shown.fiat, locale)]);
  if (shown.host) rows.push([t(SPARK_MERCHANT_SERVER), shown.host]);

  return (
    <div className="grid gap-3" data-testid="passkey-spark-merchant-confirm">
      {notices}
      <div className="grid gap-1 pt-2 text-center">
        <h2 className="text-[24px] font-bold leading-[1.2] text-dfxBlue-800" data-testid="passkey-spark-merchant">
          {shown.description}
        </h2>
        {complete ? (
          <p className="text-[32px] font-bold leading-[1.1] tabular-nums text-dfxBlue-800">
            {prepared.totalSat} {t('sats')}
          </p>
        ) : null}
      </div>
      <Rows rows={rows} />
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

// What the paying and the paid state say about the receiver: the bound description the user confirmed.
export function SparkMerchantStatus({
  shown,
  paid,
  amountSat,
  feeSat,
}: {
  shown: SparkWalletLnurlShown;
  paid: boolean;
  amountSat?: number | null;
  feeSat?: number | null;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const rows: [string, string][] = [];
  if (typeof amountSat === 'number') rows.push([t('Amount (sats)'), `${amountSat} ${t('sats')}`]);
  if (typeof feeSat === 'number') rows.push([t('Network fee'), `${feeSat} ${t('sats')}`]);
  if (shown.fiat) rows.push([t(SPARK_MERCHANT_FIAT), sparkFiatText(shown.fiat, locale)]);
  return (
    <div className="grid gap-3" data-testid={paid ? 'passkey-spark-merchant-paid' : 'passkey-spark-merchant-paying'}>
      <h2 className="pt-4 text-center text-base font-semibold text-dfxBlue-800">
        <span role="status">
          {t(paid ? SPARK_MERCHANT_PAID : SPARK_MERCHANT_PAYING, { merchant: shown.description })}
        </span>
      </h2>
      {rows.length > 0 ? <Rows rows={rows} /> : null}
    </div>
  );
}
