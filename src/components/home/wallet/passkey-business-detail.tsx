import type { JSX } from 'react';
import { useContext, useEffect, useRef, useState } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  assetSymbol,
  BUSINESS_TITLES,
  businessFailed,
  businessExplorerTxUrl,
  businessPending,
  businessRefusal,
  businessStateText,
  dfxStatusTexts,
  entryLegs,
  FEE_KINDS,
  fiatLegsText,
  fiatMovementText,
  fileName,
  formatTime,
  legsText,
  PAYMENT_METHODS,
  SPARK_PAYMENT_METHODS,
  receiptErrorText,
  receiptLanguage,
  returnedText,
  saveFile,
  signedAmount,
  type BusinessChainTransaction,
  type BusinessDetail,
  type BusinessHistoryClient,
} from './passkey-business';
import { useBusinessClient } from './passkey-business-history';
import { GlassDesignContext } from './passkey-glass/context';
import { CopyGlyph } from './passkey-glass/copy-glyph';
import { useLiveVersion } from './passkey-live';
import { fiatKey, isWalletCurrency, readWalletCurrency, type WalletCurrency } from './passkey-price';
import { SALE_PAYOUT_ACCOUNT, SALE_PROCEEDS, SALE_PROCEEDS_ABOUT } from './passkey-sale';
import { getOpenPasskey } from './passkey-session';
import PasskeyTxPending, { TX_CARD, type KnownTransaction } from './passkey-tx-pending';
import { createWalletClient } from './wallet-client';

export const ENTRY_LOAD_ERROR = 'Could not load the transaction.';

// The currency of a receipt: the display currency of the account. Switch walletDataCentral off: the choice this device
// kept (passkey-price.ts). On: as wallet-api stores it (GET /v1/wallet/settings), read when the receipt is asked for;
// the device keeps none then. Without a session, a failed read (403 WalletFeatureDisabled while wallet-api has
// walletSettings off, or any other failure) or an unknown currency in the answer the receipt comes in CHF, as the desk
// shows until that answer.
async function receiptCurrency(): Promise<WalletCurrency> {
  if (!FeatureFlags.walletDataCentral) return readWalletCurrency();
  const session = getOpenPasskey();
  if (!session) return 'CHF';
  try {
    const { currency } = await createWalletClient().walletSettings(session);
    return isWalletCurrency(currency) ? currency : 'CHF';
  } catch {
    return 'CHF';
  }
}

// `other`: the id is no entry of the merged history, or wallet-api has it switched off; the page shows `fallback`.
type View =
  { status: 'loading' } | { status: 'error' } | { status: 'other' } | { status: 'found'; entry: BusinessDetail };

interface Fact {
  label: string;
  value: string;
  tone?: 'pending' | 'failed';
}

const TONES: Record<NonNullable<Fact['tone']>, string> = {
  pending: 'text-[#8A5A00]',
  failed: 'text-dfxRedBlue-400',
};

// One entry of the merged history (GET wallet/history/:id): amounts, times, status, fees, rates, the
// payment method and the chain transactions, as wallet-api answers them, with its PDF receipt.
// Without the merged history (switch off here or in wallet-api, or no client yet) it shows `fallback`, and so it does
// for an id the history does not hold (HistoryEntryNotFound): an old link may carry a Bitcoin txid, which is never a
// history id (a chain transaction there is `c-<network>-<txid>`). The Bitcoin page then finds the payment, or says that
// the wallet does not know the id. A payment that wallet-api still sends or could not send never reaches this page
// from its history row: its hand-off opens the Bitcoin page directly (ConnectPasskey), the only place of Cancel
// payment, also when the history resolves its opaque id. No id is parsed or stored.
export default function PasskeyBusinessDetail({
  id,
  known,
  onBack,
  fallback,
}: {
  id: string;
  // What the history row that opened the page showed of the entry: shown until the answer is in; none for a link.
  known?: KnownTransaction;
  onBack: () => void;
  fallback: JSX.Element;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const { translate, locale, language } = useSettingsContext();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  // The DFX states and reasons carry the translations of the app's transaction screen.
  const tPayment = (key: string) => translate('screens/payment', key);
  const { client, token } = useBusinessClient();
  const clientRef = useRef(client);
  clientRef.current = client;
  const available = client !== undefined;
  const [view, setView] = useState<View>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [receipt, setReceipt] = useState<'idle' | 'busy'>('idle');
  const [receiptError, setReceiptError] = useState<string>();
  const [copied, setCopied] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);

  // A live event of wallet-api (passkey-live.ts) reads the entry again in the background: the shown entry stays until
  // the answer is in, and a failed read keeps it.
  const live = useLiveVersion();
  const liveSeen = useRef(live);

  useEffect(() => {
    const api = clientRef.current;
    if (!api) return;
    const background = liveSeen.current !== live;
    liveSeen.current = live;
    // A new session, entry or attempt re-runs this effect, which cancels the answer of the old one.
    let cancelled = false;
    // A background read keeps what is shown: the found entry, and also the fallback (`other`, the Bitcoin page), which
    // must stay mounted so that a live event or the focus neither flashes its loading state nor drops its open review.
    const keep = (current: View) => background && (current.status === 'found' || current.status === 'other');
    setView((current) => (keep(current) ? current : { status: 'loading' }));
    api
      .getHistoryEntry(id)
      .then((entry) => {
        if (!cancelled) setView({ status: 'found', entry });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const refusal = businessRefusal(error);
        const status = refusal === 'HistoryEntryNotFound' || refusal === 'WalletFeatureDisabled' ? 'other' : 'error';
        setView((current) => (keep(current) && status === 'error' ? current : { status }));
      });
    return () => {
      cancelled = true;
    };
  }, [token, available, id, attempt, live]);

  // Moves focus to the page heading once the answer is in, so a screen reader starts on the new page.
  useEffect(() => {
    if (view.status !== 'loading') heading.current?.focus();
  }, [view.status]);

  async function downloadReceipt(entry: BusinessDetail): Promise<void> {
    // A found entry came through this client; the page shows nothing to download without one.
    const api = clientRef.current as BusinessHistoryClient;
    setReceipt('busy');
    setReceiptError(undefined);
    try {
      const file = await api.getHistoryReceipt(entry.id, {
        currency: fiatKey(await receiptCurrency()),
        language: receiptLanguage(language?.symbol),
      });
      saveFile(file, fileName(file, `dfx-receipt-${entry.id}.pdf`));
    } catch (error) {
      setReceiptError(receiptErrorText(error));
    } finally {
      setReceipt('idle');
    }
  }

  async function copy(value: string): Promise<void> {
    try {
      if (!navigator.clipboard?.writeText) throw new Error();
      await navigator.clipboard.writeText(value);
      setCopied('Transaction ID copied');
    } catch {
      setCopied('Clipboard is not available.');
    }
  }

  if (!available || view.status === 'other') return fallback;

  const button =
    'min-h-[44px] rounded-lg px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
  const title =
    view.status === 'found'
      ? t(view.entry.state === 'unassigned' ? 'Unassigned bank deposit' : BUSINESS_TITLES[view.entry.kind])
      : (view.status === 'loading' && known?.title) || t('Transaction');

  const name = (
    <h1
      ref={heading}
      tabIndex={-1}
      className={`${glass ? 'min-w-0 text-[20px] leading-[1.3]' : 'mt-2 text-2xl'} font-bold focus:outline-none`}
    >
      {title}
    </h1>
  );

  return (
    <main className={`mx-auto w-full max-w-[560px] pb-10 text-left text-dfxBlue-800${glass ? ' passkey-tx-main' : ''}`}>
      <div className="flex items-center gap-2 pt-2">
        {glass ? (
          <button
            type="button"
            data-glass="back"
            aria-label={t('Back')}
            className="grid h-11 w-11 place-items-center focus-visible:outline focus-visible:outline-2"
            onClick={onBack}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-[18px] w-[18px]"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
        ) : (
          <button type="button" className={`${button} -ml-2 flex items-center gap-1`} onClick={onBack}>
            <span aria-hidden="true">←</span>
            {t('Back')}
          </button>
        )}
        {/* In the glass design the title stands beside the back button, as on every other wallet page. */}
        {glass && name}
      </div>
      {!glass && name}
      {view.status === 'loading' &&
        (glass ? (
          <PasskeyTxPending known={known} dateLabel={t('Created')} t={t} />
        ) : (
          <p role="status" className="py-5 text-dfxGray-700">
            {t('Loading transaction…')}
          </p>
        ))}
      {view.status === 'error' && (
        <div className="py-5 text-dfxRed-150">
          <p role="alert">{t(ENTRY_LOAD_ERROR)}</p>
          <button type="button" className={`${button} -ml-4 underline`} onClick={() => setAttempt((n) => n + 1)}>
            {t('Try again')}
          </button>
        </div>
      )}
      {view.status === 'found' && (
        <EntryFacts
          entry={view.entry}
          locale={locale}
          t={t}
          tPayment={tPayment}
          button={button}
          copied={copied}
          onCopy={(value) => void copy(value)}
          receiptBusy={receipt === 'busy'}
          receiptError={receiptError}
          onReceipt={() => void downloadReceipt(view.entry)}
        />
      )}
    </main>
  );
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

// The block-explorer link of a chain transaction, as on the Bitcoin transaction page (passkey-tx-detail.tsx), also while
// it is not confirmed; none for a chain without a public explorer (businessExplorerTxUrl).
function ChainExplorerLink({
  chain,
  button,
  t,
}: {
  chain: BusinessChainTransaction;
  button: string;
  t: Translate;
}): JSX.Element | null {
  const explorer = businessExplorerTxUrl(chain.networkId, chain.txId);
  if (!explorer) return null;
  return (
    <a
      href={explorer}
      target="_blank"
      rel="noopener noreferrer"
      className={`${button} mt-2 flex w-full items-center justify-center border border-dfxGray-500`}
    >
      {t('View in block explorer')}
    </a>
  );
}

function EntryFacts({
  entry,
  locale,
  t,
  tPayment,
  button,
  copied,
  onCopy,
  receiptBusy,
  receiptError,
  onReceipt,
}: {
  entry: BusinessDetail;
  locale: string;
  t: Translate;
  tPayment: (key: string) => string;
  button: string;
  copied?: string;
  onCopy: (value: string) => void;
  receiptBusy: boolean;
  receiptError?: string;
  onReceipt: () => void;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  // A failed or returned entry shows what it paid, and what came back as a fact of its own.
  const split = entryLegs(entry);
  const crypto = legsText(split.legs);
  const fiat = fiatLegsText(split.fiatLegs);
  const returned = returnedText(split);
  const movements = entry.fiatMovements ?? [];
  const pending = businessPending(entry.state);
  const tone = pending ? 'pending' : businessFailed(entry.state) ? 'failed' : undefined;
  const chains = entry.chainTransactions ?? [];
  const facts: Fact[] = [{ label: t('Status'), value: t(businessStateText(entry)), tone }];
  // The state DFX reports for its business transaction (for example KYC required), with its reason when DFX names one.
  const dfxStatus = dfxStatusTexts(entry);
  if (dfxStatus) {
    facts.push({ label: t('DFX status'), value: tPayment(dfxStatus.state) });
    if (dfxStatus.reason) facts.push({ label: t('Reason'), value: tPayment(dfxStatus.reason) });
  }
  const times: [string, string | null | undefined][] = [
    ['Created', entry.times?.created ?? entry.time],
    ['Updated', entry.times?.updated],
    ['Completed', entry.times?.completed],
  ];
  for (const [label, time] of times) {
    const shown = formatTime(time, locale);
    if (shown) facts.push({ label: t(label), value: shown });
  }
  // A sale shows its proceeds, «about» while DFX has not fixed the rate (passkey-sale.ts), and the account they go to.
  const estimated = split.fiatLegs.find((leg) => leg.estimated);
  if (crypto && entry.kind === 'sell' && estimated) {
    facts.push({
      label: t(SALE_PROCEEDS),
      value: t(SALE_PROCEEDS_ABOUT, { amount: estimated.amount, currency: estimated.currency }),
    });
  } else if (crypto && fiat) {
    facts.push({ label: t(entry.kind === 'sell' ? SALE_PROCEEDS : 'Fiat amount'), value: fiat });
  }
  if (entry.kind === 'sell' && entry.payoutAccount) {
    facts.push({ label: t(SALE_PAYOUT_ACCOUNT), value: entry.payoutAccount });
  }
  if (returned) facts.push({ label: t('Returned to you'), value: returned });
  for (const fee of entry.fees ?? []) {
    const unit = fee.currency ?? (fee.assetId ? assetSymbol(fee.assetId) : '');
    facts.push({ label: t(FEE_KINDS[fee.kind]), value: `${fee.amount} ${unit}`.trim() });
  }
  // wallet-api answers a rate as units of `from` per unit of `to` (WalletHistoryRate), as the DFX API's exchange rate is
  // the input per unit of the output: a buy of BTC for CHF reads "1 BTC = 80000 CHF".
  for (const rate of entry.rates ?? []) {
    facts.push({
      label: t(rate.kind === 'final' ? 'Final rate' : 'Exchange rate'),
      value: `1 ${assetSymbol(rate.to)} = ${rate.rate} ${assetSymbol(rate.from)}`,
    });
  }
  if (entry.paymentMethod) facts.push({ label: t('Payment method'), value: t(PAYMENT_METHODS[entry.paymentMethod]) });
  if (entry.dfxReference) facts.push({ label: t('DFX reference'), value: entry.dfxReference });
  // A payment of the Spark wallet: how it was paid and what wallet-api names of it, as the Lightning list shows them.
  const spark = entry.spark;
  if (spark) {
    facts.push({ label: t('Payment'), value: t(SPARK_PAYMENT_METHODS[spark.method]) });
    const named: [string, string | null][] = [
      ['Description', spark.description],
      ['Lightning invoice', spark.invoice],
      ['Spark address', spark.address],
    ];
    for (const [label, value] of named) {
      if (value) facts.push({ label: t(label), value });
    }
  }

  return (
    <>
      <p className={`mt-4 break-words text-3xl font-bold ${pending ? TONES.pending : ''}`}>{crypto || fiat}</p>
      <dl className={glass ? TX_CARD : 'mt-6 overflow-hidden rounded-[16px] bg-dfxGray-300'}>
        {facts.map((fact, index) => (
          <div
            key={`${fact.label}:${index}`}
            className={
              glass ? undefined : 'flex min-h-[52px] items-center justify-between gap-3 border-b border-white px-4 py-3'
            }
          >
            <dt className={glass ? undefined : 'text-dfxGray-800'}>{fact.label}</dt>
            <dd className={`break-all text-right font-semibold ${fact.tone ? TONES[fact.tone] : ''}`}>{fact.value}</dd>
          </div>
        ))}
      </dl>
      {movements.length > 0 && (
        <section className="mt-6" aria-label={t('Balance movements')}>
          <h2 className="mb-2 text-[20px] font-bold leading-[1.3]">{t('Balance movements')}</h2>
          <ul className="overflow-hidden rounded-[16px] bg-dfxGray-300">
            {movements.map((movement) => (
              <li key={movement.id} data-testid="business-fiat-movement" className="border-b border-white px-4 py-3">
                <div className="flex justify-between gap-3">
                  <span className="text-dfxGray-800">{t(fiatMovementText(movement.type))}</span>
                  <span className="font-semibold">
                    {signedAmount(movement.amount, movement.direction, movement.currency)}
                  </span>
                </div>
                {formatTime(movement.time, locale) && (
                  <p className="text-sm text-dfxGray-800">{formatTime(movement.time, locale)}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {chains.length > 0 && (
        <section className="mt-6" aria-label={t('Chain transactions')}>
          <h2 className="mb-2 text-[20px] font-bold leading-[1.3]">{t('Chain transactions')}</h2>
          <ul className="overflow-hidden rounded-[16px] bg-dfxGray-300">
            {chains.map((chain) => (
              <li key={`${chain.networkId}:${chain.txId}`} className="border-b border-white px-4 py-3">
                <div className="flex justify-between gap-3">
                  <span className="text-dfxGray-800">{chain.networkId}</span>
                  <span className={`font-semibold ${chain.confirmed === false ? 'text-[#8A5A00]' : ''}`}>
                    {chain.amount
                      ? signedAmount(chain.amount, chain.direction, assetSymbol(chain.assetId))
                      : assetSymbol(chain.assetId)}
                  </span>
                </div>
                {chain.confirmed === false && <p className="text-sm text-[#8A5A00]">{t('Not confirmed yet')}</p>}
                {formatTime(chain.blockTime, locale) && (
                  <p className="text-sm text-dfxGray-800">{formatTime(chain.blockTime, locale)}</p>
                )}
                <div className="mt-1 flex items-start justify-between gap-2">
                  <span className="min-w-0 break-all font-mono text-sm [font-feature-settings:'calt'_0]">
                    {chain.txId}
                  </span>
                  <button
                    type="button"
                    className={button}
                    aria-label={t('Copy transaction ID')}
                    onClick={() => onCopy(chain.txId)}
                  >
                    <CopyGlyph />
                  </button>
                </div>
                <ChainExplorerLink chain={chain} button={button} t={t} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <p role="status" className="min-h-[1.5rem] pt-2 text-sm text-dfxGray-800">
        {copied ? t(copied) : ''}
      </p>
      <button
        type="button"
        className={`${button} mt-2 flex w-full items-center justify-center border border-dfxGray-500`}
        disabled={receiptBusy}
        onClick={onReceipt}
      >
        {t(receiptBusy ? 'Preparing the receipt…' : 'Download receipt (PDF)')}
      </button>
      {receiptError && (
        <p role="alert" className="pt-2 text-sm text-dfxRed-150">
          {t(receiptError)}
        </p>
      )}
    </>
  );
}
