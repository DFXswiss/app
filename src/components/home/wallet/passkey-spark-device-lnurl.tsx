import type { SparkWalletLnurlInvoice } from '@dfx.swiss/core';
import type { SparkLnurlPayRequest } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { parseSats } from './passkey-bitcoin';
import {
  SPARK_LOOKUP_AMOUNT_HINT,
  SPARK_LOOKUP_FAILED,
  SPARK_LOOKUP_FAILURE_TEXTS,
  SPARK_LOOKUP_LOOKING,
  SPARK_LOOKUP_OTHER,
  SPARK_LOOKUP_RECEIVER,
} from './passkey-spark-lookup';
import { SparkMerchantPending } from './passkey-spark-merchant';
import { FIELD, LABEL, PRIMARY, QUIET } from './passkey-spark-receive';
import { DangerNotice } from './passkey-transfer';

// Scan to pay of a Lightning address or an LNURL-pay of a third-party server (owner decision D2, reversed flow):
// wallet-api only said what the text is (POST /v1/wallet/destination answers `resolver` `device`) and asks nothing
// there. The device fetches the pay request from the scanned server itself, this view shows it and asks the amount,
// and the device fetches the invoice of that amount itself and checks it (@dfx.swiss/wallet `fetchSparkLnurlPayRequest`
// and `fetchSparkLnurlInvoice`, through `sparkLnurl` of wallet-client.ts). Exactly that invoice goes to the Spark send
// (`send({ lnurlInvoice })`), whose package the device signs only when it pays that invoice. This view reads no link
// and decodes no invoice itself.

// The device's two requests, with the environment and Spark network of the open wallet (wallet-client.ts).
export interface SparkLnurlDevice {
  payRequest: (scanned: string) => Promise<SparkLnurlPayRequest>;
  invoice: (payRequest: SparkLnurlPayRequest, amountSats: number) => Promise<SparkWalletLnurlInvoice>;
}

export const SPARK_DEVICE_FETCHING_HINT =
  "The wallet asks the receiver's server for the invoice itself. Nothing is paid yet.";
// Follows SPARK_LOOKUP_AMOUNT_HINT in the same sentence pair, so it does not name the payment request again.
export const SPARK_DEVICE_RANGE = 'It accepts {{min}} to {{max}} sats.';
export const SPARK_DEVICE_ADDRESS = 'Lightning address';
export const SPARK_DEVICE_UNREACHABLE =
  "The wallet could not reach the receiver's server. The server may not allow requests from this app, or the connection is down. Nothing was paid.";

/** The sentence of a failed request or check of the device; nothing was paid in any case. */
export function sparkDeviceFailureText(caught: unknown): string {
  const failure = caught as { code?: unknown; mismatch?: unknown } | null;
  if (failure?.code === 'spark-lnurl-unreachable') return SPARK_DEVICE_UNREACHABLE;
  if (failure?.code === 'spark-lnurl-mismatch') {
    return failure.mismatch === 'lnurl-offer'
      ? SPARK_LOOKUP_FAILURE_TEXTS.malformedAnswer
      : SPARK_LOOKUP_FAILURE_TEXTS.invoiceMismatch;
  }
  return SPARK_LOOKUP_OTHER;
}

type View =
  // The sats of the invoice the device asks for, once an amount is known.
  | { step: 'fetching'; amountSats?: number }
  | { step: 'amount'; payRequest: SparkLnurlPayRequest }
  | { step: 'error'; text: string; payRequest?: SparkLnurlPayRequest };

interface SparkDeviceLnurlProps {
  // The text that was scanned, pasted or typed, as wallet-api's destination check took it.
  input: string;
  // The receiver as the device read it from that text (the Lightning address or the link), shown while it is fetched.
  receiver?: string;
  lnurl: SparkLnurlDevice;
  // The invoice the device fetched and checked: the payment goes on with exactly it.
  onInvoice: (invoice: SparkWalletLnurlInvoice) => void;
  onBack: () => void;
}

export default function PasskeySparkDeviceLnurl({
  input,
  receiver,
  lnurl,
  onInvoice,
  onBack,
}: SparkDeviceLnurlProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const [view, setView] = useState<View>({ step: 'fetching' });
  const [amount, setAmount] = useState('');
  // Only the newest request changes the view; a view that is gone changes nothing.
  const generation = useRef(0);

  async function fetchInvoice(payRequest: SparkLnurlPayRequest, sats: number): Promise<void> {
    const gen = ++generation.current;
    setView({ step: 'fetching', amountSats: sats });
    try {
      const invoice = await lnurl.invoice(payRequest, sats);
      if (gen === generation.current) onInvoice(invoice);
    } catch (caught) {
      if (gen === generation.current) setView({ step: 'error', text: sparkDeviceFailureText(caught), payRequest });
    }
  }

  async function begin(): Promise<void> {
    const gen = ++generation.current;
    setView({ step: 'fetching' });
    try {
      const payRequest = await lnurl.payRequest(input);
      if (gen !== generation.current) return;
      // A pay request of exactly one amount needs no entry: its invoice is fetched at once and shown for confirmation.
      if (payRequest.minSats === payRequest.maxSats) {
        await fetchInvoice(payRequest, payRequest.minSats);
        return;
      }
      setAmount('');
      setView({ step: 'amount', payRequest });
    } catch (caught) {
      if (gen === generation.current) setView({ step: 'error', text: sparkDeviceFailureText(caught) });
    }
  }

  useEffect(() => {
    void begin();
    return () => {
      generation.current += 1;
    };
  }, []);

  const back = (
    <button type="button" className={QUIET} onClick={onBack}>
      {t('Back')}
    </button>
  );

  if (view.step === 'fetching') {
    // The screen of the merchant confirmation it leads to, with what is not known yet as such; nothing is paid before
    // the confirmation.
    return (
      <SparkMerchantPending
        testId="passkey-spark-device-fetching"
        receiver={receiver}
        amountSat={view.amountSats}
        progress={{ text: SPARK_LOOKUP_LOOKING, testId: 'passkey-spark-device-progress', nothingSent: true }}
        actions={
          <>
            <p className="text-center text-sm leading-[1.43] text-dfxGray-800">{t(SPARK_DEVICE_FETCHING_HINT)}</p>
            {back}
          </>
        }
      />
    );
  }

  if (view.step === 'error') {
    const { payRequest } = view;
    return (
      <div className="grid gap-3" data-testid="passkey-spark-device-error">
        <DangerNotice title={t(SPARK_LOOKUP_FAILED)} hint={t(view.text)} />
        <button
          type="button"
          className={PRIMARY}
          onClick={() => (payRequest ? setView({ step: 'amount', payRequest }) : void begin())}
        >
          {t('Try again')}
        </button>
        {back}
      </div>
    );
  }

  const { payRequest } = view;
  const sats = parseSats(amount);
  const value = sats === undefined ? undefined : Number(sats);
  const inRange = value !== undefined && value >= payRequest.minSats && value <= payRequest.maxSats;
  const rows: [string, string][] = [[t('Description'), payRequest.description]];
  if (payRequest.address) rows.push([t(SPARK_DEVICE_ADDRESS), payRequest.address]);
  rows.push([t(SPARK_LOOKUP_RECEIVER), payRequest.host]);
  return (
    <div className="grid gap-3" data-testid="passkey-spark-device-amount">
      <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300">
        {rows.map(([label, text]) => (
          <div
            key={label}
            className="grid min-h-[44px] grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-t border-dfxGray-400 px-4 py-2 first:border-t-0"
          >
            <dt className="text-base text-dfxBlue-400">{label}</dt>
            <dd className="min-w-0 break-words text-right text-base font-semibold text-dfxBlue-800">{text}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm leading-[1.43] text-dfxGray-800">
        {t(SPARK_LOOKUP_AMOUNT_HINT)} {t(SPARK_DEVICE_RANGE, { min: payRequest.minSats, max: payRequest.maxSats })}
      </p>
      <label className={LABEL}>
        {t('Amount (sats)')}
        <input
          type="text"
          inputMode="numeric"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className={FIELD}
        />
      </label>
      <button
        type="button"
        className={PRIMARY}
        disabled={!inRange}
        onClick={() => void fetchInvoice(payRequest, value as number)}
      >
        {t('Continue')}
      </button>
      {back}
    </div>
  );
}
