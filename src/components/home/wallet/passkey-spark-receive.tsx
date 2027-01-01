import type { WalletSparkAmountFiat, WalletSparkReceive } from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import { useContext, useEffect, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useClipboard } from '../../../hooks/clipboard.hook';
import { QrBasic } from '../../payment/qr-code';
import { parseSats, shortMiddle } from './passkey-bitcoin';
import { PASSKEY_ERROR_FALLBACK } from './passkey-error-text';
import { GlassDesignContext } from './passkey-glass/context';
import { fiatKey, formatWalletAmount, type WalletCurrency } from './passkey-price';
import { PasskeySparkBalance, sparkStatusText, usePasskeySpark } from './passkey-spark';
import { DangerNotice, RECEIVE_TILE, ReceiveDeposit, TILE_ICON } from './passkey-transfer';

// Receiving over Lightning and Spark: the user asks for a Lightning invoice (BOLT11) or the wallet's Spark address,
// wallet-api answers the payment request (`receive` of the package: pending, then ready or failed), and this screen
// shows it. Nothing is derived or decoded on the device: the Spark address is the one of wallet-api's answer, on the
// network wallet-api runs on, and an amount or a description goes to wallet-api as the user typed it. The package
// follows an invoice until wallet-api has stored its payment or it ran out (`paid`, `paidAt`, `invoiceExpiresAt`,
// `expired` of `receiving`); this screen shows that. A payment to the Spark address shows as incoming and then in the
// Lightning balance above the request, both read on wallet-api's events (passkey-spark-live.ts); the glass design shows
// no balance here, so the desk shows what is incoming below the page.

export type SparkReceiveMethod = 'bolt11' | 'sparkAddress';
const METHODS: SparkReceiveMethod[] = ['bolt11', 'sparkAddress'];

interface MethodTexts {
  label: string;
  pending: string;
  failed: string;
  copy: string;
}

export const SPARK_RECEIVE_TEXTS: Record<SparkReceiveMethod, MethodTexts> = {
  bolt11: {
    label: 'Lightning invoice',
    pending: 'Creating the invoice…',
    failed: 'The invoice could not be created',
    copy: 'Copy invoice',
  },
  sparkAddress: {
    label: 'Spark address',
    pending: 'Loading the Spark address…',
    failed: 'The Spark address could not be loaded',
    copy: 'Copy address',
  },
};

export const PILL = 'min-h-[44px] rounded-full px-4 py-2 text-sm';
export const PILL_ON = `${PILL} bg-dfxBlue-800 text-white`;
export const PILL_OFF = `${PILL} border border-dfxGray-500 bg-white text-dfxBlue-800`;
export const FIELD =
  'h-[52px] w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base font-normal leading-[1.5] text-dfxBlue-800 focus-visible:border-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';
export const LABEL = 'grid gap-2 text-sm font-semibold leading-[1.43] text-dfxBlue-800';
export const PRIMARY =
  'min-h-[52px] w-full rounded-[12px] border border-[transparent] bg-dfxBlue-800 px-4 py-2 text-base font-semibold leading-[1.5] text-white disabled:border-dfxGray-400 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
// Plain text on its ground; the glass design makes it a glass button (`passkey-quiet` in wallet-glass.css).
export const QUIET =
  'passkey-quiet min-h-[44px] w-full rounded-[12px] border-0 bg-[transparent] px-4 py-1 text-sm font-semibold leading-[1.43] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

// The amount field takes whole sats, as the send page does; an empty field asks for an invoice without an amount.
// Anything else is not sent: whether an amount can be received is wallet-api's decision.
export function invoiceAmount(input: string): { sats?: number; valid: boolean } {
  if (input.trim() === '') return { valid: true };
  const sats = parseSats(input);
  return sats === undefined ? { valid: false } : { sats: Number(sats), valid: true };
}

export type SparkReceiveUnit = 'sats' | 'fiat';

// The amount of the invoice as the package takes it (`receive` of useSparkWallet): whole sats as typed, or a fiat
// amount in the display currency as typed, which wallet-api converts and the device checks; an empty field asks for
// an invoice without an amount. Whether a fiat amount is well formed and can be received is not decided here: a
// malformed one comes back as the failure of the receive.
export function invoiceEntered(
  unit: SparkReceiveUnit,
  input: string,
  currency: WalletCurrency,
): { amount?: number | WalletSparkAmountFiat; valid: boolean } {
  if (unit === 'sats') {
    const { sats, valid } = invoiceAmount(input);
    return sats === undefined ? { valid } : { amount: sats, valid };
  }
  const amount = input.trim();
  return amount === '' ? { valid: true } : { amount: { amount, currency: fiatKey(currency) }, valid: true };
}

// What wallet-api answered for an invoice asked for in fiat: the amount as entered and the price of one bitcoin its
// sats were converted with. The app shows both next to the sats; it converts nothing.
export const SPARK_RECEIVE_FIAT_AMOUNT = '{{amount}} {{currency}}';
export const SPARK_RECEIVE_RATE = '1 BTC = {{price}} {{currency}}';

function ReceiveAmount({ receive }: { receive: WalletSparkReceive }): JSX.Element | null {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  if (receive.amountSats === null) return null;
  const { amountFiat, rate } = receive;
  return (
    <div className="grid justify-items-center" data-testid="passkey-spark-receive-amount-block">
      <p className="text-base font-semibold text-dfxBlue-800" data-testid="passkey-spark-receive-amount">
        {receive.amountSats} {t('sats')}
      </p>
      {amountFiat ? (
        <p className="text-sm leading-[1.43] text-dfxBlue-800" data-testid="passkey-spark-receive-fiat">
          {t(SPARK_RECEIVE_FIAT_AMOUNT, { amount: amountFiat.amount, currency: amountFiat.currency.toUpperCase() })}
        </p>
      ) : null}
      {amountFiat && rate ? (
        <p className="text-sm leading-[1.43] text-dfxBlue-400" data-testid="passkey-spark-receive-rate">
          {t(SPARK_RECEIVE_RATE, {
            price: formatWalletAmount(rate.price, locale),
            currency: String(rate.currency).toUpperCase(),
          })}
        </p>
      ) : null}
    </div>
  );
}

// What wallet-api says about the invoice on screen, read by the package while it follows the receive: when it runs
// out, that it was paid and when, or that it ran out unpaid. The app reads no invoice itself.
export const SPARK_RECEIVE_EXPIRES = 'Expires {{time}}';
export const SPARK_RECEIVE_PAID = 'Payment received';
export const SPARK_RECEIVE_PAID_AT = 'Received {{time}}';
export const SPARK_RECEIVE_EXPIRED = 'This invoice has expired.';

// The methods wallet-api offers (`networks` of GET /v1/wallet/config): a Lightning invoice needs the network Lightning,
// the Spark address the network Spark. Only the offered ones show; with one there is no choice.
export function sparkReceiveMethods(lightning: boolean, spark: boolean): SparkReceiveMethod[] {
  return METHODS.filter((method) => (method === 'bolt11' ? lightning : spark));
}

export default function PasskeySparkReceive({
  currency,
  methods,
}: {
  currency: WalletCurrency;
  // The offered methods (sparkReceiveMethods); none offers nothing.
  methods: SparkReceiveMethod[];
}): JSX.Element | null {
  const { translate, locale } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const { copy, isCopying } = useClipboard();
  const spark = usePasskeySpark();
  const { getPrices } = useWalletApi();
  const [picked, setMethod] = useState<SparkReceiveMethod | undefined>(methods[0]);
  // The method on screen is always one of the offered ones: a pick that a new answer of wallet-api no longer offers
  // (for example the invoice after Lightning was switched off) falls back to the first offered method.
  const method: SparkReceiveMethod | undefined = picked !== undefined && methods.includes(picked) ? picked : methods[0];
  const sole = methods.length === 1 ? methods[0] : undefined;
  // The wallet of a running session only: without one the device cannot sign a receive (the balance row says why).
  const open = spark?.status === 'open' && sparkStatusText(spark) === undefined ? spark.wallet : undefined;
  // The Spark address as the only method has nothing to enter: it is asked for at once, as choosing it does.
  useEffect(() => {
    if (sole !== 'sparkAddress' || !open) return;
    if (open.receiving.status !== 'idle' && open.receiving.request.method === 'sparkAddress') return;
    void open.receive('sparkAddress');
  }, [sole, open]);
  const [unit, setUnit] = useState<SparkReceiveUnit>('sats');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  // An amount in fiat is offered, as on the send page, while wallet-api has a price of the display currency.
  const [fiatOffered, setFiatOffered] = useState(false);

  useEffect(() => {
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
  }, [currency]);

  // Spark off, or no method offered: nothing of it renders.
  if (!spark || method === undefined) return null;
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const time = (iso: string) => new Date(iso).toLocaleString(locale);
  // Without a running session the device cannot sign a receive: the balance row says why.
  if (spark.status !== 'open' || sparkStatusText(spark) !== undefined) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto" data-testid="passkey-spark-receive">
        <PasskeySparkBalance currency={currency} />
      </div>
    );
  }
  const { wallet } = spark;
  const texts = SPARK_RECEIVE_TEXTS[method];
  // Only the answer to the method on screen is shown.
  const receiving =
    wallet.receiving.status !== 'idle' && wallet.receiving.request.method === method ? wallet.receiving : undefined;
  const usedUnit: SparkReceiveUnit = fiatOffered ? unit : 'sats';
  const requested = invoiceEntered(usedUnit, amount, currency);
  const share = (navigator as Partial<Pick<Navigator, 'share'>>).share;

  function choose(next: SparkReceiveMethod): void {
    if (next === method) return;
    wallet.resetReceive();
    setMethod(next);
    // The Spark address has nothing to enter: choosing it asks wallet-api for it.
    if (next === 'sparkAddress') void wallet.receive('sparkAddress');
  }

  function createInvoice(): void {
    const text = description.trim();
    void wallet.receive('bolt11', requested.amount, text === '' ? undefined : text);
  }

  let body: JSX.Element;
  if (receiving === undefined && method === 'bolt11') {
    body = (
      <div className="grid gap-3" data-testid="passkey-spark-invoice-form">
        {fiatOffered ? (
          <div className="flex items-center justify-center gap-2" data-testid="passkey-spark-receive-unit">
            {(['sats', 'fiat'] as SparkReceiveUnit[]).map((item) => (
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
            placeholder={t('Optional')}
            onChange={(event) => setAmount(event.target.value)}
            className={FIELD}
          />
        </label>
        <label className={LABEL}>
          {t('Description')}
          <input
            type="text"
            value={description}
            placeholder={t('Optional')}
            onChange={(event) => setDescription(event.target.value)}
            className={FIELD}
          />
        </label>
        <button type="button" className={PRIMARY} disabled={!requested.valid} onClick={createInvoice}>
          {t('Create invoice')}
        </button>
      </div>
    );
  } else if (receiving === undefined || receiving.status === 'pending') {
    // The Spark address has no form: until wallet-api answered, the screen waits.
    body = (
      <p role="status" className="py-4 text-center text-dfxGray-800" data-testid="passkey-spark-receive-pending">
        {t(texts.pending)}
      </p>
    );
  } else if (receiving.status === 'failed') {
    const { request } = receiving;
    body = (
      <div className="grid gap-3" data-testid="passkey-spark-receive-failed">
        <DangerNotice title={t(texts.failed)} hint={t(receiving.userMessage ?? PASSKEY_ERROR_FALLBACK)} />
        {receiving.retryable !== false ? (
          <button
            type="button"
            className={PRIMARY}
            onClick={() =>
              void wallet.receive(request.method, request.amountFiat ?? request.amountSats, request.description)
            }
          >
            {t('Try again')}
          </button>
        ) : null}
        {method === 'bolt11' ? (
          <button type="button" className={QUIET} onClick={wallet.resetReceive}>
            {t('Back')}
          </button>
        ) : null}
      </div>
    );
  } else if (receiving.paid === true || receiving.expired) {
    // wallet-api stored the payment of this invoice, or the invoice ran out unpaid (`paid` and `expired` of the
    // package, which follows the receive): the invoice is no longer offered, neither as a QR code nor to copy.
    const { receive, paid, paidAt } = receiving;
    body = (
      <div
        className="grid gap-3"
        data-testid={paid === true ? 'passkey-spark-receive-paid' : 'passkey-spark-receive-expired'}
      >
        <div className="grid justify-items-center gap-3 rounded-[16px] bg-dfxGray-300 p-4">
          <p role="status" className="text-center text-base font-semibold text-dfxBlue-800">
            {t(paid === true ? SPARK_RECEIVE_PAID : SPARK_RECEIVE_EXPIRED)}
          </p>
          <ReceiveAmount receive={receive} />
          {receive.description ? (
            <p className="max-w-full break-words text-center text-sm text-dfxBlue-800">{receive.description}</p>
          ) : null}
          {paid === true && paidAt !== null ? (
            <p className="text-sm leading-[1.43] text-dfxBlue-400" data-testid="passkey-spark-receive-paid-at">
              {t(SPARK_RECEIVE_PAID_AT, { time: time(paidAt) })}
            </p>
          ) : null}
        </div>
        <button type="button" className={QUIET} onClick={wallet.resetReceive}>
          {t('New invoice')}
        </button>
      </div>
    );
  } else if (glass && method === 'sparkAddress') {
    return <ReceiveDeposit shown={receiving.paymentRequest} whole={false} sign="spark" />;
  } else {
    const { paymentRequest, receive, invoiceExpiresAt } = receiving;
    body = (
      <div className="grid gap-3" data-testid="passkey-spark-receive-ready">
        <div className="grid justify-items-center gap-3 rounded-[16px] bg-dfxGray-300 p-4">
          <div className="aspect-square w-[200px] max-w-full rounded-[12px] bg-white p-[10px]">
            <QrBasic data={paymentRequest} frame={false} />
          </div>
          <ReceiveAmount receive={receive} />
          {receive.description ? (
            <p className="max-w-full break-words text-center text-sm text-dfxBlue-800">{receive.description}</p>
          ) : null}
          {invoiceExpiresAt !== null ? (
            <p className="text-sm leading-[1.43] text-dfxBlue-400" data-testid="passkey-spark-receive-expiry">
              {t(SPARK_RECEIVE_EXPIRES, { time: time(invoiceExpiresAt) })}
            </p>
          ) : null}
          <p
            className="max-w-full break-all text-center font-mono text-sm leading-[1.43] text-dfxBlue-400"
            data-testid="passkey-spark-receive-request"
            aria-label={paymentRequest}
          >
            {shortMiddle(paymentRequest, 16, 12)}
          </p>
        </div>
        <div className="passkey-receive-tiles justify-center" data-columns={typeof share === 'function' ? 3 : 2}>
          <button
            type="button"
            aria-label={t(isCopying ? 'Copied' : texts.copy)}
            onClick={() => copy(paymentRequest)}
            className={`passkey-receive-tile ${RECEIVE_TILE}`}
          >
            <svg
              viewBox="0 0 24 24"
              className={TILE_ICON}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 9h10v10H9zM5 15V5h10" />
            </svg>
            {t(isCopying ? 'Copied' : 'Copy')}
          </button>
          {typeof share === 'function' ? (
            <button
              type="button"
              onClick={() => void share.call(navigator, { text: paymentRequest }).catch(() => undefined)}
              className={`passkey-receive-tile ${RECEIVE_TILE}`}
            >
              <svg
                viewBox="0 0 24 24"
                className={TILE_ICON}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 001 1h12a1 1 0 001-1v-7" />
              </svg>
              {t('Share')}
            </button>
          ) : null}
        </div>
        {method === 'bolt11' ? (
          <button type="button" className={QUIET} onClick={wallet.resetReceive}>
            {t('New invoice')}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto" data-testid="passkey-spark-receive">
      {methods.length > 1 ? (
        <div className="flex shrink-0 items-center justify-center gap-2">
          {methods.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={method === item}
              onClick={() => choose(item)}
              className={method === item ? PILL_ON : PILL_OFF}
            >
              {t(SPARK_RECEIVE_TEXTS[item].label)}
            </button>
          ))}
        </div>
      ) : null}
      {glass ? null : <PasskeySparkBalance currency={currency} />}
      {body}
    </div>
  );
}
