import type { WalletLnurlCreateLookupRequest, WalletLnurlLookup } from '@dfx.swiss/core';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { parseSats } from './passkey-bitcoin';
import { SparkMerchantPending } from './passkey-spark-merchant';
import { FIELD, LABEL, PRIMARY, QUIET } from './passkey-spark-receive';
import { DangerNotice, paymentErrorText } from './passkey-transfer';

// Scan to pay: a payment link (OpenCryptoPay), an LNURL-pay or a Lightning address. wallet-api said what the scanned,
// pasted or typed text is (POST /v1/wallet/destination answers `lnurlPay` or `lightningAddress`, only for a host on
// its list and while its lookup is on); this view hands the same text to wallet-api's lookup (POST
// /v1/wallet/lnurl/lookups), whose sync service asks the merchant's server, and waits for the answer (GET
// /v1/wallet/lnurl/lookups/:id). It reads no link, decodes no invoice and converts no amount: what the text is, which
// method a payment link offers, the invoice and whether its amount fits are wallet-api's answer, and the device checks
// the invoice again before it signs (README of @dfx.swiss/wallet, "Scan to pay"). An amount is asked only where the
// pay request leaves it open (`amountRequired`).

// The kinds of wallet-api's destination answer that are paid through a lookup.
export const SPARK_LOOKUP_KINDS: readonly string[] = ['lnurlPay', 'lightningAddress'];

export function sparkLookupKind(kind: string): boolean {
  return SPARK_LOOKUP_KINDS.includes(kind);
}

// The routes of wallet-api's lookup, as useWalletApi names them, with the session of the open wallet.
export interface SparkLookups {
  createLnurlLookup: (request: WalletLnurlCreateLookupRequest) => Promise<WalletLnurlLookup>;
  getLnurlLookup: (id: string, waitSeconds?: number) => Promise<WalletLnurlLookup>;
  renewLnurlLookup: (id: string) => Promise<WalletLnurlLookup>;
}

// How long one read waits for the sync service (wallet-api allows at most 20 seconds), and how many reads one lookup
// gets before the view says that the merchant's server takes long: about two minutes, longer than wallet-api keeps a
// lookup pending.
export const SPARK_LOOKUP_WAIT_SECONDS = 20;
export const SPARK_LOOKUP_ROUNDS = 6;

export const SPARK_LOOKUP_LOOKING = 'Looking up the payment request…';
export const SPARK_LOOKUP_LOOKING_HINT = "The wallet asks the merchant's server for the invoice. Nothing is paid yet.";
export const SPARK_LOOKUP_SLOW = "The merchant's server has not answered yet.";
export const SPARK_LOOKUP_SLOW_HINT = 'Nothing was paid. You can wait a little longer or try again later.';
export const SPARK_LOOKUP_WAIT_MORE = 'Keep waiting';
export const SPARK_LOOKUP_FAILED = 'This payment request cannot be paid';
export const SPARK_LOOKUP_UNSUPPORTED = 'This payment request is not supported';
export const SPARK_LOOKUP_AMOUNT_HINT = 'This payment request leaves the amount to you. Enter it in sats.';
export const SPARK_LOOKUP_NEW_AMOUNT = 'Show the new amount';
export const SPARK_LOOKUP_OTHER_AMOUNT = 'Enter another amount';
export const SPARK_LOOKUP_RECEIVER = 'Receiver';

// wallet-api's codes of a lookup that ended without an invoice (`errorCode`, src/lnurl/lnurl-offer.ts of wallet-api),
// each with its sentence. A code wallet-api adds later shows SPARK_LOOKUP_OTHER.
export const SPARK_LOOKUP_FAILURE_TEXTS: Readonly<Record<string, string>> = {
  hostNotAllowed:
    'This payment request leads to a server the wallet does not pay. Nothing was paid. Please check the code with the receiver.',
  notPayRequest:
    'This code is not a payment request, for example a voucher to withdraw money. The wallet does not support it.',
  noLightning: 'This payment link offers no Lightning payment. The wallet cannot pay it.',
  expired: 'This payment link has expired. Nothing was paid. Please ask the receiver for a new one.',
  amountChanged:
    'The receiver changed the amount since you saw it. Nothing was paid. Check the new amount before you pay.',
  amountOutOfRange: 'This amount is not accepted by this payment request. Enter another amount.',
  nothingToPay: 'There is nothing to pay for this payment link right now. Please ask the receiver for a new one.',
  refused: "The receiver's server refused this payment request. Nothing was paid.",
  unreachable: "The receiver's server could not be reached. Nothing was paid. Please try again.",
  malformedAnswer: "The receiver's server sent an answer the wallet cannot read. Nothing was paid.",
  invoiceMismatch: 'The invoice of the receiver does not match the payment request. Nothing was paid.',
};
export const SPARK_LOOKUP_OTHER = 'This payment request cannot be paid. Nothing was paid.';

// The codes of a payment request the wallet does not support at all: the view says "not supported".
export const SPARK_LOOKUP_UNSUPPORTED_CODES: readonly string[] = ['noLightning', 'notPayRequest'];
// The codes after which the same lookup may be tried again as it is.
export const SPARK_LOOKUP_RETRY_CODES: readonly string[] = ['unreachable'];

export function sparkLookupFailureText(code: string | null): string {
  return code !== null && Object.prototype.hasOwnProperty.call(SPARK_LOOKUP_FAILURE_TEXTS, code)
    ? SPARK_LOOKUP_FAILURE_TEXTS[code]
    : SPARK_LOOKUP_OTHER;
}

type View =
  | { step: 'looking' }
  | { step: 'slow'; id: string }
  | { step: 'amount'; lookup: WalletLnurlLookup }
  | { step: 'failed'; lookup: WalletLnurlLookup }
  | { step: 'error'; text: string }
  | { step: 'found' };

interface SparkLookupProps {
  // The text that was scanned, pasted or typed, as wallet-api's destination check took it.
  input: string;
  // The receiver as the device read it from that text (the link or the Lightning address), shown while it is looked up.
  receiver?: string;
  // A new lookup of the target of an earlier one instead (POST …/:id/renew, the invoice ran out before the
  // signature): wallet-api compares the new amount with the one seen before (`amountChanged`).
  renew?: string;
  lookups: SparkLookups;
  // A lookup that ended with an invoice: the payment goes on with it (`lookupId` of the Spark send), with the sats that
  // lookup asked for (the amount the visitor entered), shown while the payment is prepared.
  onInvoice: (lookup: WalletLnurlLookup, requestedSats?: number) => void;
  onBack: () => void;
}

export default function PasskeySparkLookup({
  input,
  receiver,
  renew,
  lookups,
  onInvoice,
  onBack,
}: SparkLookupProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const [view, setView] = useState<View>({ step: 'looking' });
  const [amount, setAmount] = useState('');
  // The sats the newest lookup asks for (the amount the visitor entered), shown while it is looked up; none for a lookup
  // without an amount and for a renewal, whose amount is not known before its answer.
  const [requested, setRequested] = useState<number>();
  const requestedRef = useRef<number | undefined>(undefined);
  const request = (sats: number | undefined): void => {
    requestedRef.current = sats;
    setRequested(sats);
  };
  // Only the newest lookup changes the view; a view that is gone changes nothing.
  const generation = useRef(0);

  async function follow(gen: number, first: WalletLnurlLookup): Promise<void> {
    let lookup = first;
    for (let round = 0; lookup.status === 'pending' && round < SPARK_LOOKUP_ROUNDS; round += 1) {
      lookup = await lookups.getLnurlLookup(lookup.id, SPARK_LOOKUP_WAIT_SECONDS);
      if (gen !== generation.current) return;
    }
    if (lookup.status === 'invoice') {
      setView({ step: 'found' });
      onInvoice(lookup, requestedRef.current);
    } else if (lookup.status === 'amountRequired') {
      setAmount('');
      setView({ step: 'amount', lookup });
    } else if (lookup.status === 'pending') {
      setView({ step: 'slow', id: lookup.id });
    } else {
      setView({ step: 'failed', lookup });
    }
  }

  async function run(begin: () => Promise<WalletLnurlLookup>): Promise<void> {
    const gen = ++generation.current;
    setView({ step: 'looking' });
    try {
      const first = await begin();
      if (gen !== generation.current) return;
      await follow(gen, first);
    } catch (caught) {
      if (gen !== generation.current) return;
      // wallet-api's sentence for the user (a host that is not listed, a lookup that is off, too many lookups).
      setView({ step: 'error', text: paymentErrorText(caught) });
    }
  }

  function lookUp(create: WalletLnurlCreateLookupRequest): void {
    request(create.amountSats);
    void run(() => lookups.createLnurlLookup(create));
  }

  function begin(): void {
    if (renew !== undefined) {
      request(undefined);
      void run(() => lookups.renewLnurlLookup(renew));
    } else lookUp({ input });
  }

  useEffect(() => {
    begin();
    return () => {
      generation.current += 1;
    };
  }, []);

  const back = (
    <button type="button" className={QUIET} onClick={onBack}>
      {t('Back')}
    </button>
  );

  if (view.step === 'looking' || view.step === 'found') {
    // The screen of the merchant confirmation it leads to, with what is not known yet as such; nothing is paid before
    // the confirmation.
    return (
      <SparkMerchantPending
        testId="passkey-spark-lookup-looking"
        receiver={receiver}
        amountSat={requested}
        progress={{ text: SPARK_LOOKUP_LOOKING, testId: 'passkey-spark-lookup-progress', nothingSent: true }}
        actions={
          <>
            <p className="text-center text-sm leading-[1.43] text-dfxGray-800">{t(SPARK_LOOKUP_LOOKING_HINT)}</p>
            {back}
          </>
        }
      />
    );
  }

  if (view.step === 'slow') {
    const { id } = view;
    return (
      <div className="grid gap-3" data-testid="passkey-spark-lookup-slow">
        <DangerNotice title={t(SPARK_LOOKUP_SLOW)} hint={t(SPARK_LOOKUP_SLOW_HINT)} />
        <button
          type="button"
          className={PRIMARY}
          onClick={() => void run(() => lookups.getLnurlLookup(id, SPARK_LOOKUP_WAIT_SECONDS))}
        >
          {t(SPARK_LOOKUP_WAIT_MORE)}
        </button>
        {back}
      </div>
    );
  }

  if (view.step === 'error') {
    return (
      <div className="grid gap-3" data-testid="passkey-spark-lookup-error">
        <DangerNotice title={t(SPARK_LOOKUP_FAILED)} hint={t(view.text)} />
        <button type="button" className={PRIMARY} onClick={begin}>
          {t('Try again')}
        </button>
        {back}
      </div>
    );
  }

  if (view.step === 'amount') {
    const { offer } = view.lookup;
    const sats = parseSats(amount);
    const rows: [string, string][] = [];
    if (offer?.description) rows.push([t('Description'), offer.description]);
    if (offer?.host) rows.push([t(SPARK_LOOKUP_RECEIVER), offer.host]);
    return (
      <div className="grid gap-3" data-testid="passkey-spark-lookup-amount">
        {rows.length > 0 ? (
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
        ) : null}
        <p className="text-sm leading-[1.43] text-dfxGray-800">{t(SPARK_LOOKUP_AMOUNT_HINT)}</p>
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
          disabled={sats === undefined}
          onClick={() => lookUp({ input, amountSats: Number(sats) })}
        >
          {t('Continue')}
        </button>
        {back}
      </div>
    );
  }

  const failed = view.lookup;
  const code = failed.errorCode;
  const unsupported = code !== null && SPARK_LOOKUP_UNSUPPORTED_CODES.includes(code);
  return (
    <div className="grid gap-3" data-testid="passkey-spark-lookup-failed" data-code={code ?? undefined}>
      <DangerNotice
        title={t(unsupported ? SPARK_LOOKUP_UNSUPPORTED : SPARK_LOOKUP_FAILED)}
        hint={t(sparkLookupFailureText(code))}
      />
      {code === 'amountChanged' ? (
        // A new lookup of the same text without the amount seen before: the new amount is then shown, and paid only
        // after the confirmation shows it.
        <button type="button" className={PRIMARY} onClick={() => lookUp({ input })}>
          {t(SPARK_LOOKUP_NEW_AMOUNT)}
        </button>
      ) : code === 'amountOutOfRange' ? (
        <button type="button" className={PRIMARY} onClick={() => setView({ step: 'amount', lookup: failed })}>
          {t(SPARK_LOOKUP_OTHER_AMOUNT)}
        </button>
      ) : code !== null && SPARK_LOOKUP_RETRY_CODES.includes(code) ? (
        <button type="button" className={PRIMARY} onClick={begin}>
          {t('Try again')}
        </button>
      ) : null}
      {back}
    </div>
  );
}
