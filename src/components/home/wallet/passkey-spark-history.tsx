import type { SparkWalletInterface } from '@dfx.swiss/react';
import { useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useClipboard } from '../../../hooks/clipboard.hook';
import { shortMiddle } from './passkey-bitcoin';
import PasskeySheet from './passkey-sheet';
import { sparkStatusText, usePasskeySpark } from './passkey-spark';

// The received and sent Lightning payments of the wallet, in the History view of the home page (owner decision of
// 2026-12-14). The list is wallet-api's (`GET /v1/wallet/spark/payments`), read and paged by the Spark wallet of the
// package (`payments` and `loadMorePayments()` of useSparkWallet): each entry is shown exactly as wallet-api answers
// it. Nothing is derived, merged, sorted or filtered here and nothing is kept in the browser. The Lightning payments
// are a section of their own under the history: one list in time order together with the Bitcoin entries would be
// list logic of this app, and that list belongs to wallet-api. wallet-api's merged history is that list: while the
// History view shows it, it lists the Lightning payments itself and the home page shows no section of their own.

export const SPARK_PAYMENTS_TITLE = 'Lightning payments';
export const SPARK_PAYMENT_TITLE = 'Lightning payment';
export const SPARK_PAYMENTS_LOADING = 'Loading the Lightning payments…';
export const SPARK_PAYMENTS_EMPTY = 'No Lightning payments yet.';
export const SPARK_PAYMENTS_FAILED = 'The Lightning payments could not be updated.';

export type SparkPayment = SparkWalletInterface['payments']['items'][number];

// wallet-api's closed sets, in the words of the wallet.
const DIRECTION: Record<SparkPayment['direction'], string> = { in: 'Received', out: 'Sent' };
const STATUS: Record<SparkPayment['status'], string> = { pending: 'Pending', completed: 'Completed', failed: 'Failed' };
const KIND: Record<SparkPayment['kind'], string> = { lightning: 'Lightning', spark: 'Spark' };

const STATUS_TONE: Record<SparkPayment['status'], string> = {
  pending: 'text-dfxYellow-700',
  completed: 'text-dfxGray-800',
  failed: 'text-dfxRedBlue-400',
};
const ICON_TONE: Record<SparkPayment['status'], string> = {
  pending: 'bg-[#fcf6e1] text-dfxYellow-700',
  completed: 'bg-dfxGray-300 text-dfxBlue-800',
  failed: 'bg-dfxGray-300 text-dfxRedBlue-400',
};
const ICONS: Record<SparkPayment['direction'], string> = {
  in: 'M17 7L7 17M15 17H7V9',
  out: 'M7 17L17 7M9 7h8v8',
};

// Who the payment was with, as far as wallet-api names it: the description of the invoice, else the invoice or the
// Spark address in short form; undefined when it names none of them.
export function sparkPaymentParty(
  payment: Pick<SparkPayment, 'description' | 'invoice' | 'address'>,
): string | undefined {
  if (payment.description) return payment.description;
  const target = payment.invoice ?? payment.address;
  return target ? shortMiddle(target, 14, 10) : undefined;
}

// Renders nothing while Spark is off or its session could not be built: the Lightning notice of the home says why.
export default function PasskeySparkHistory(): JSX.Element | null {
  const spark = usePasskeySpark();
  if (!spark || spark.status !== 'open') return null;
  return <SparkPayments wallet={spark.wallet} running={sparkStatusText(spark) === undefined} />;
}

function SparkPayments({ wallet, running }: { wallet: SparkWalletInterface; running: boolean }): JSX.Element | null {
  const { translate, locale } = useSettingsContext();
  const { copy, isCopying } = useClipboard();
  // The payment whose detail view is open, by wallet-api's id: the view shows the entry of the list as it is now.
  const [openId, setOpenId] = useState<string>();
  const t = (key: string) => translate('screens/home', key);
  const time = (iso: string) => new Date(iso).toLocaleString(locale);
  const sats = (amount: number) => `${amount} ${t('sats')}`;
  const { payments } = wallet;
  const never = payments.loadedAt === null;
  const failed = payments.errorCode !== undefined;
  // Nothing was read yet and the session does not run: there is no list. PasskeySparkNotice says why, where it needs a word.
  if (never && !failed && !running) return null;
  const shown = payments.items.find((payment) => payment.id === openId);

  return (
    <section
      className="mt-[32px] grid text-left text-dfxBlue-800"
      aria-label={t(SPARK_PAYMENTS_TITLE)}
      data-testid="passkey-spark-history"
    >
      <h3 className="text-base font-bold leading-[1.5]">{t(SPARK_PAYMENTS_TITLE)}</h3>
      {failed ? (
        <div role="alert" className="py-2 text-dfxRedBlue-400" data-testid="passkey-spark-history-failed">
          <p>{t(SPARK_PAYMENTS_FAILED)}</p>
          <button type="button" className="min-h-[44px] underline" onClick={() => void wallet.refresh()}>
            {t('Try again')}
          </button>
        </div>
      ) : null}
      {never && !failed ? (
        <p role="status" className="py-5 text-dfxGray-800" data-testid="passkey-spark-history-loading">
          {t(SPARK_PAYMENTS_LOADING)}
        </p>
      ) : null}
      {!never && payments.items.length === 0 ? (
        <p className="py-5 text-dfxGray-800" data-testid="passkey-spark-history-empty">
          {t(SPARK_PAYMENTS_EMPTY)}
        </p>
      ) : null}
      {payments.items.map((payment) => {
        const party = sparkPaymentParty(payment);
        return (
          <button
            key={payment.id}
            type="button"
            data-testid="passkey-spark-payment"
            data-status={payment.status}
            className="grid min-h-[64px] w-full cursor-pointer grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 border-b border-dfxGray-400 py-3 text-left hover:bg-dfxGray-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            onClick={() => setOpenId(payment.id)}
          >
            <span className={`grid h-10 w-10 place-items-center rounded-[12px] ${ICON_TONE[payment.status]}`}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={ICONS[payment.direction]} />
              </svg>
            </span>
            {/* Spans, not divs: the row is a button, which only takes phrasing content. */}
            <span className="block min-w-0">
              <span className="block text-base font-semibold leading-normal">{t(DIRECTION[payment.direction])}</span>
              {party !== undefined ? (
                <span className="block break-words text-sm leading-[1.43] text-dfxGray-800 [hyphens:auto]">
                  {party}
                </span>
              ) : null}
              <span className="block text-sm leading-[1.43] text-dfxGray-800">{time(payment.time)}</span>
              <span className={`block text-sm font-semibold leading-[1.43] ${STATUS_TONE[payment.status]}`}>
                {t(STATUS[payment.status])}
              </span>
            </span>
            <span className="block text-right">
              <span className="block whitespace-nowrap text-base font-semibold">{sats(payment.amountSats)}</span>
              <span className="block whitespace-nowrap text-sm leading-[1.43] text-dfxGray-800">
                {t('Network fee')} {sats(payment.feeSats)}
              </span>
            </span>
          </button>
        );
      })}
      {payments.hasMore ? (
        <button
          type="button"
          className="mt-2 min-h-[48px] w-full rounded-[12px] border border-dfxGray-500 px-3 text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 disabled:text-dfxGray-800"
          disabled={payments.loadingMore}
          aria-busy={payments.loadingMore || undefined}
          data-testid="passkey-spark-history-more"
          // The next page is the package's: it reads older payments from wallet-api and appends them.
          onClick={() => void wallet.loadMorePayments()}
        >
          {t(payments.loadingMore ? 'Loading…' : 'Show more')}
        </button>
      ) : null}
      {shown ? (
        <PasskeySheet title={t(SPARK_PAYMENT_TITLE)} onClose={() => setOpenId(undefined)}>
          <div className="grid gap-4" data-testid="passkey-spark-payment-detail" data-status={shown.status}>
            <p className="pt-2 text-center text-base font-semibold text-dfxBlue-800">{t(DIRECTION[shown.direction])}</p>
            <p className="text-center text-[32px] font-bold leading-[1.1] tabular-nums text-dfxBlue-800">
              {sats(shown.amountSats)}
            </p>
            <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300">
              {(
                [
                  [t('Status'), t(STATUS[shown.status])],
                  [t('Amount'), sats(shown.amountSats)],
                  [t('Network fee'), sats(shown.feeSats)],
                  [t('Date'), time(shown.time)],
                  [t('Payment'), t(KIND[shown.kind])],
                  [t('Description'), shown.description],
                  [t('Lightning invoice'), shown.invoice],
                  [t('Spark address'), shown.address],
                ] as [string, string | null][]
              ).map(([label, value]) =>
                // wallet-api names a field it does not know as null: the view leaves that row out.
                value ? (
                  <div
                    key={label}
                    className="grid min-h-[44px] grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-t border-dfxGray-400 px-4 py-2 first:border-t-0"
                  >
                    <dt className="text-base text-dfxBlue-400">{label}</dt>
                    <dd className="min-w-0 break-all text-right text-base font-semibold text-dfxBlue-800">{value}</dd>
                  </div>
                ) : null,
              )}
            </dl>
            {(
              [
                ['Copy invoice', shown.invoice],
                ['Copy address', shown.address],
              ] as [string, string | null][]
            ).map(([label, value]) =>
              value ? (
                <button
                  key={label}
                  type="button"
                  className="min-h-[48px] w-full rounded-[12px] border border-dfxGray-500 px-3 text-[15px] font-semibold focus-visible:outline focus-visible:outline-2"
                  onClick={() => copy(value)}
                >
                  {t(isCopying ? 'Copied' : label)}
                </button>
              ) : null,
            )}
          </div>
        </PasskeySheet>
      ) : null}
    </section>
  );
}
