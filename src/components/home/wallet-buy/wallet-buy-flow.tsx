import {
  Blockchain,
  Buy,
  Fiat,
  PersonalIbanProvider,
  TransactionError,
  TransactionType,
  useUserContext,
  Utils,
} from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { Fragment, useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useBlockchain } from '../../../hooks/blockchain.hook';
import { getOfferableCollectionAccount, personalIbanMismatchSentence } from '../../../util/personal-iban';
import { isProvisionalApproval } from '../../../util/provisional-approval';
import { applyIbanSwitchTarget, ibanSwitchLabelKey, nextIbanSwitchTarget } from '../../payment/payment-info-buy';
import { QrBasic } from '../../payment/qr-code';
import { quoteErrorAction, useQuoteErrorText, type QuoteErrorAction } from '../../quote-error-hint';
import { COPY_FAILED, COPY_FEEDBACK_MS, writeClipboard } from '../wallet/passkey-copy';
import { GlassDesignContext } from '../wallet/passkey-glass/context';
import { useSendPageStep } from '../wallet/passkey-wallet-page';
import type { WalletTradeEvm, WalletTradeFrame } from '../wallet/passkey-desk';
import { useEvmTrade } from '../wallet-trade-kit/evm-orders.hook';
import {
  assetChoices,
  chooseAsset,
  EVM_CONFIRM_FAILED,
  EVM_LOGIN_TEXTS,
  EVM_LOGIN_WAYS,
  isEvmAsset,
} from '../wallet-trade-kit/evm-trade';
import { FitScreen } from '../wallet-trade-kit/fit-screen';
import { SegmentFrame, TradeFormFrame } from '../wallet-trade-kit/form-frame';
import { NetworkRow } from '../wallet-trade-kit/network-row';
import { RateDisclosure } from '../wallet-trade-kit/rate-disclosure';
import { TradeSignInFrame as SignInFrame } from '../wallet-trade-kit/sign-in-frame';
import { CheckIcon, ClockIcon, CopyIcon, SwapIcon } from '../wallet-trade-kit/trade-icons';
import {
  AmountCard,
  CardArrow,
  CardNote,
  Placeholder,
  Segment,
  TradeNotice,
  TradeUnit,
  type UnitOption,
} from '../wallet-trade-kit/trade-parts';
import { useWalletBuyQuote, type ConfirmResult, type WalletBuyQuote } from './wallet-buy-quote.hook';
import { BUY_UNAVAILABLE, cryptoAmount, fiatAmount, rateQuote } from './wallet-buy-texts';

// The frame of the page's sign-in states comes with the flow's code: one request for both (walletTradeFrame and
// walletBuyFlowCode of wallet-trade.tsx), and none while the flow is off. In the glass design a state that only waits
// (`waiting`) shows the form with placeholders.
export function TradeSignInFrame(frame: WalletTradeFrame): JSX.Element {
  const glass = useContext(GlassDesignContext);
  return !glass || frame.waiting === undefined ? (
    <SignInFrame {...frame} />
  ) : (
    <BuyFormFrame status={frame.waiting} testId={frame.testId} />
  );
}

// Step 1 before its values are there.
function BuyFormFrame({ status, testId }: { status: string; testId?: string }): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <TradeFormFrame
      status={status}
      testId={testId}
      spend={{ label: translate('screens/buy', 'You spend'), labelId: 'wallet-buy-spend', below: <SegmentFrame /> }}
      receive={{ label: translate('screens/buy', 'You get about'), labelId: 'wallet-buy-receive' }}
      primary={translate('screens/buy', 'Continue to transfer')}
    />
  );
}

// Up to this many currencies the buy offers them as a segment under the amount; more open as a menu at the unit.
const SEGMENT_CURRENCIES = 3;
// How long a copy button shows its tick; in the glass design as long as everywhere in it (COPY_FEEDBACK_MS).
export const COPIED_MS = 1400;

// What the wallet says for a reason that stands before a buy. The wallet has no pages of its own for verification,
// data or a limit yet, and it opens none of the app's (owner decision of 2026-12-17): the notice explains, the main
// button stays off. A restriction verification does not lift keeps the app's own sentence.
export const WALLET_KYC_TEXTS: Record<Exclude<QuoteErrorAction, 'none'>, string> = {
  kyc: 'This purchase needs a verified account. The wallet cannot verify your identity yet.',
  limit: 'This purchase is above your trading limit. The wallet cannot raise your limit yet.',
  userData: 'This purchase needs your personal data. The wallet cannot record it yet.',
  video: 'This purchase needs an identification by video. The wallet cannot start it yet.',
  recommendation:
    'This purchase needs a recommendation from an existing DFX customer. The wallet cannot record it yet.',
  taxResidence: 'This purchase needs your tax residence. The wallet cannot record it yet.',
  email: 'This purchase needs your e-mail address. The wallet cannot record it yet.',
};

// Which notice a reason of the API takes, by its code alone: the wallet decides nothing from a KYC level (CONTRIBUTING.md,
// "The app holds no authority"), so a refusal for verification never reads as a limit. LimitExceeded is the limit;
// KycRequired, KycRequiredInstant and every other code take the app's own mapping without a KYC level.
export function walletQuoteErrorAction(error: TransactionError): QuoteErrorAction {
  return error === TransactionError.LIMIT_EXCEEDED ? 'limit' : quoteErrorAction(error, false);
}

type Step = 'form' | 'pay' | 'done';

// How a confirmed purchase ended: the order waits for the payment, or it was confirmed before (the API does not say
// how far it is).
type Done = { buy: Buy; result: 'confirmed' | 'earlier'; amount: number };

// The quote a transfer shows, with the amount it was asked with (`amount`: the requested amount the DFX API's QR code
// carries; the answer's own `amount` is rounded down and may lie a cent below, see WalletBuyQuoteState).
// `provider`: the personal IBAN provider the quote was asked for (none: the IBAN the API offers without one).
// `collection`: the transfer shows the collection account the API offers next to the personal IBAN instead of it. The
// choice belongs to the held transfer: it stays over Back and Continue to transfer (the customer may have paid to that
// account), and ends only with another held quote or a switch of the provider.
// `showBank`: the quote's own bank is shown (a verified Bank Frick answer), as the API said when the transfer was held;
// a later live answer does not take the row away from the details the customer may have paid to.
export type HeldTransfer = {
  buy: Buy;
  key: string;
  amount: number;
  provider?: PersonalIbanProvider;
  collection?: boolean;
  showBank: boolean;
};

// What the confirmations proved, by quote id (WalletBuyFlow).
type Outcomes = { settled: Record<number, 'confirmed' | 'earlier' | 'dead'>; unknown: number[] };

export interface WalletBuyFlowProps {
  // The wallet's chain: the buy offers its assets and pays out to the wallet's own DFX login address on it.
  blockchain: Blockchain;
  // Back into the wallet.
  onDone: () => void;
  // The confirmation runs: the wallet page holds its Back.
  onBusy: (busy: boolean) => void;
  // A transfer is held (step 2 entered, its bank details the customer may have paid to): the wallet keeps this page in
  // place of its offline view, so the transfer stays in sight and the same quote is confirmed back online. False once
  // none is held (New offer, the confirmation, leaving the page).
  onHolding: (holding: boolean) => void;
  // The wallet's EVM side: its networks add their assets, delivered to the wallet's own EVM address. None: Bitcoin alone.
  evm?: WalletTradeEvm;
}

// The passkey wallet's own bank purchase on /wallet/buy (switch walletBuyFlow): the amount (step 1), the bank transfer
// (step 2) and the confirmation. It runs on the DFX API like the app's buy form (the buy exception of the wallet client
// rule), opens no page of the app, and never scrolls (FitScreen).
export default function WalletBuyFlow({ blockchain, onDone, onBusy, onHolding, evm }: WalletBuyFlowProps): JSX.Element {
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  const quote = useWalletBuyQuote(blockchain, useEvmTrade(evm));
  const [step, setStep] = useState<Step>('form');
  const [done, setDone] = useState<Done>();
  const [confirming, setConfirming] = useState(false);
  // The quote the transfer shows, held from the entry into step 2 (with its key); a later answer of the live quote never
  // replaces it, only the customer's own provider switch on that page does (`switching`).
  const [held, setHeld] = useState<HeldTransfer>();
  const [switching, setSwitching] = useState(false);
  // The hook's count of fallbacks from a refused personal IBAN when the running switch began: a fallback after it is the
  // answer to that switch (its quote may carry the same key as the held one).
  const [switchFallbacks, setSwitchFallbacks] = useState(0);
  // What the confirmations of each quote proved, by quote id. `settled`: the first definite result (confirmed,
  // confirmed before, dead), which no later answer changes; such a quote is never payable again. `unknown`: the last
  // confirmation got no answer in time or no answer at all; it stays until a definite result for that id comes (a
  // failed check, Back or opening the same quote again keep it), so the same transfer never looks payable again.
  const [outcomes, setOutcomes] = useState<Outcomes>({ settled: {}, unknown: [] });
  // The page's busy state (onBusy) belongs to the attempt that set it: the number of that attempt, or none. Only that
  // attempt releases it; when the page leaves while it runs, the page releases it once and the attempt no more.
  const attempts = useRef(0);
  const busyBy = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      if (busyBy.current === undefined) return;
      busyBy.current = undefined;
      onBusy(false);
    },
    [],
  );
  const pageStep = useSendPageStep();

  // The title bar names the step; Back of the transfer returns to the amount (held while a confirmation runs), Back of
  // the others leaves the page.
  useEffect(() => {
    pageStep?.report(step === 'pay' ? 'Transfer' : undefined);
    pageStep?.setBack(step === 'pay' ? () => setStep('form') : step === 'done' ? onDone : undefined);
  }, [step]);
  useEffect(
    () => () => {
      pageStep?.report(undefined);
      pageStep?.setBack(undefined);
    },
    [],
  );

  // A quote opens the transfer only when it is final, needs no acknowledgement, carries complete bank details, is not
  // known as dead and has no definite result yet (`payable`).
  const { state } = quote;
  const live = state.kind === 'quote' && state.final ? state : undefined;
  // While the choice of the provider is still open (the automatic Bank Frick default may yet apply), no quote is
  // payable: Continue to transfer stays off, so nobody pays to an IBAN that is about to be replaced. A transfer held
  // already is never replaced by a later choice (`held`).
  const payable =
    live &&
    !quote.providerPending &&
    !quote.needsPersonalIbanAcknowledgement &&
    bankDetailsComplete(live.buy) &&
    !quote.deadQuotes.includes(live.buy.id) &&
    outcomes.settled[live.buy.id] === undefined
      ? live
      : undefined;

  // The customer's provider switch on the transfer: the new quote replaces the held one once it is payable; one that
  // needs an acknowledgement, or an answer that is no offer, leads back to the amount with its notice.
  // The API refused the switched provider and the buy asked again without a personal IBAN: that answer ends the switch
  // even with the held key (the provider before the switch was none), the hint stays on the transfer. An answer that
  // came before the refusal ends nothing.
  const refusedSwitch = quote.personalIbanFallbacks > switchFallbacks;
  useEffect(() => {
    if (!switching || step !== 'pay' || !held) return;
    if (payable && (payable.key !== held.key || refusedSwitch)) {
      setHeld({
        buy: payable.buy,
        key: payable.key,
        amount: payable.requested,
        provider: payable.provider,
        showBank: quote.showBank,
      });
      setSwitching(false);
    } else if (
      (live && (live.key !== held.key || refusedSwitch)) ||
      (state.kind !== 'quote' && state.kind !== 'loading')
    ) {
      setSwitching(false);
      setStep('form');
    }
  }, [switching, step, held, payable, live, state.kind, refusedSwitch]);

  // A held transfer whose result is unknown is continued, never replaced: step 1 shows that transfer (BuyForm's
  // `resume`), and Continue opens it again with the same details, also when another quote is payable meanwhile. A
  // separate new purchase starts only after leaving the page.
  const resumable = held !== undefined && outcomes.unknown.includes(held.buy.id);

  // A transfer is held while step 2 shows it, and on step 1 while it is resumed (its result unknown); not after New
  // offer, the confirmation or Back from a transfer that was never confirmed. The wallet keeps the page in place of its
  // offline view meanwhile (onHolding); leaving the page ends it.
  const holding = held !== undefined && (step === 'pay' || resumable);
  useEffect(() => onHolding(holding), [holding]);
  useEffect(() => () => onHolding(false), []);

  // Step 1 offers the transfer only while a quote is payable, or the held transfer with an unknown result (BuyForm).
  function openTransfer(): void {
    if (!resumable) {
      const target = payable as NonNullable<typeof payable>;
      const again = held?.buy.id === target.buy.id ? held : undefined;
      setHeld({
        buy: target.buy,
        key: target.key,
        amount: target.requested,
        provider: target.provider,
        // The same quote opened again keeps the account it showed, and the bank row it showed (the live answer may
        // have changed since); another quote starts on its personal IBAN, with the bank row of the live answer.
        collection: again ? again.collection : undefined,
        showBank: again ? again.showBank : quote.showBank,
      });
    }
    setSwitching(false);
    setStep('pay');
  }

  // Records what a confirmation of a quote answered, in time or late; it never navigates (see the effect below). The
  // first definite result of a quote stays: every later answer for it changes nothing. An unknown result marks the quote
  // unknown once; a failed or refused check changes nothing.
  function record(id: number, result: ConfirmResult): void {
    setOutcomes((current) => {
      if (current.settled[id] !== undefined) return current;
      if (result === 'unknown') {
        return current.unknown.includes(id) ? current : { ...current, unknown: [...current.unknown, id] };
      }
      if (result !== 'confirmed' && result !== 'earlier' && result !== 'dead') return current;
      return { settled: { ...current.settled, [id]: result }, unknown: current.unknown.filter((item) => item !== id) };
    });
  }

  // The confirmation shows for the held quote once its definite result is a success, from step 2 or from step 1 with the
  // held transfer, and only while no attempt runs: a late answer during "Check again" waits for that attempt to end, and
  // then the recorded result counts, whatever that attempt answered. A late answer of a quote that is not held changes
  // only its own entry.
  useEffect(() => {
    if (confirming || !held) return;
    const result = outcomes.settled[held.buy.id];
    if (result !== 'confirmed' && result !== 'earlier') return;
    setDone({ buy: held.buy, result, amount: held.amount });
    setStep('done');
  }, [confirming, held, outcomes]);

  // One confirmation at a time, for exactly the held quote; while it runs, Back of the page and the provider switch are
  // held, so the held quote cannot change under it. Its answer, and the late answer after its deadline, are recorded for
  // that quote only. The busy state is released only by the attempt that set it, and by none after the page left.
  async function onTransferred(buy: Buy): Promise<void> {
    const own = ++attempts.current;
    busyBy.current = own;
    setConfirming(true);
    onBusy(true);
    const result: ConfirmResult = await quote.confirm(buy, (late) => record(buy.id, late));
    record(buy.id, result);
    // The running state and the busy state end only by the attempt they belong to, and by none after the page left.
    if (busyBy.current !== own) return;
    busyBy.current = undefined;
    setConfirming(false);
    onBusy(false);
  }
  // The dead outcome of the held quote, from the same entry as its confirmation (outcomes.settled), and like it only
  // once no attempt runs: a late dead answer during "Check again" keeps the held button until that attempt ends.
  const dead = held !== undefined && !confirming && outcomes.settled[held.buy.id] === 'dead';
  // While an attempt runs, the transfer keeps the label and notice it started with ("Check again" of an unknown
  // result), also when a late answer of an earlier attempt settled the quote meanwhile.
  const unknownShown =
    held !== undefined &&
    (outcomes.unknown.includes(held.buy.id) || (confirming && outcomes.settled[held.buy.id] !== undefined));

  if (quote.catalog === 'loading') {
    return glass ? (
      <BuyFormFrame status={translate('screens/buy', 'Loading offer')} testId="wallet-buy-loading" />
    ) : (
      <div className="wtk-loading" data-testid="wallet-buy-loading">
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      </div>
    );
  }
  if (quote.catalog === 'failed') return <CatalogFailed onRetry={quote.retryCatalog} />;
  if (quote.assets.length === 0 || !quote.currency) return <Unavailable />;

  if (step === 'done' && done) return <BuyDone done={done} onDone={onDone} />;
  if (step === 'pay' && held) {
    return (
      <BuyTransfer
        quote={quote}
        buy={switching ? withoutBankDetails(held.buy) : held.buy}
        updating={switching}
        amount={held.amount}
        confirming={confirming}
        dead={dead}
        unknown={unknownShown}
        // The note of the fallback belongs to the quote that delivered the shown IBAN: only for a quote asked without the
        // personal IBAN chosen (a fallback, or Bank Frick without the capability; never a held Bank Frick transfer) whose
        // answer is explicitly no personal IBAN.
        fallbackHint={
          !switching &&
          quote.personalIbanFallbackHint &&
          held.provider === undefined &&
          held.buy.isPersonalIban !== true
        }
        showCollection={held.collection === true}
        showBank={held.showBank}
        onShowCollection={(shown) => setHeld({ ...held, collection: shown })}
        onSwitchProvider={(provider) => {
          setSwitchFallbacks(quote.personalIbanFallbacks);
          setSwitching(true);
          quote.switchProvider(provider);
        }}
        onTransferred={(buy) => void onTransferred(buy)}
        onNewOffer={() => {
          setStep('form');
          quote.retry();
        }}
      />
    );
  }
  return (
    <BuyForm
      quote={quote}
      payable={payable !== undefined}
      resume={resumable ? held : undefined}
      onDone={onDone}
      onContinue={openTransfer}
    />
  );
}

// What the page says about a quote the API called no longer valid: never to transfer twice, and how a transfer made
// already is assigned (its remittance info, or the personal IBAN that has none).
export function deadSentence(buy: Buy): string {
  return buy.remittanceInfo
    ? 'This offer is no longer valid. If you have already transferred the money, do not transfer it again: DFX assigns it by its remittance info. Otherwise request a new offer.'
    : 'This offer is no longer valid. If you have already transferred the money, do not transfer it again: DFX assigns it by your personal IBAN. Otherwise request a new offer.';
}

// The bank details a transfer needs: an IBAN and a recipient, and the remittance info of a quote that is assigned by it
// (every quote but one to a personal IBAN).
export function bankDetailsComplete(buy: Buy): boolean {
  // Only the boolean true marks a personal IBAN: any other value of the field ("true" as text, 1) keeps the remittance
  // info required.
  return Boolean(buy.iban?.trim() && buy.name?.trim() && (buy.isPersonalIban === true || buy.remittanceInfo?.trim()));
}

// Stands in withoutBankDetails for a detail that was there; it is never shown.
const DETAIL_GONE = '…';
// The shape of the IBANs the DFX banks give out (CH and LI, 21 characters), for the placeholder of the next one.
const IBAN_SHAPE = '0000 0000 0000 0000 0000 0';

// The held quote while the customer's provider switch asks for another one: which details it had, so the transfer keeps
// its rows and their labels, but none of the details themselves. The transfer is rendered from this copy, so an old
// IBAN, recipient, remittance info or QR code cannot reach the page while the new ones load.
export function withoutBankDetails(buy: Buy): Buy {
  const gone = (detail: string | undefined) => (detail?.trim() ? DETAIL_GONE : undefined);
  const details = {
    iban: gone(buy.iban),
    bic: gone(buy.bic),
    bank: gone(buy.bank),
    name: gone(buy.name),
    street: gone(buy.street),
    number: gone(buy.number),
    zip: gone(buy.zip),
    city: gone(buy.city),
    country: gone(buy.country),
    remittanceInfo: gone(buy.remittanceInfo),
    paymentRequest: gone(buy.paymentRequest),
    collectionAccount: undefined,
    collectionPaymentRequest: undefined,
  };
  return { ...buy, ...details } as Buy;
}

// The recipient of a transfer in the lines a bank's form asks for, each with its own value: name, street and number,
// postal code, city, country. A line without a value is left out. The glass design has "Recipient" as the heading of the
// lines, so they start with the name and the street.
export function recipientLines(
  buy: Pick<Buy, 'name' | 'street' | 'number' | 'zip' | 'city' | 'country'>,
  translate: (key: string, text: string) => string,
  glass = false,
): { key: string; label: string; value: string }[] {
  const lines = [
    {
      key: 'recipient',
      label: glass ? translate('screens/home', 'Name') : translate('screens/payment', 'Recipient'),
      value: buy.name,
    },
    {
      key: 'address',
      label: glass ? translate('screens/kyc', 'Street') : translate('screens/buy', 'Address'),
      value: `${buy.street ?? ''} ${buy.number ?? ''}`,
    },
    { key: 'zip', label: translate(glass ? 'screens/home' : 'screens/buy', 'Postal code'), value: buy.zip },
    { key: 'city', label: translate('screens/kyc', 'City'), value: buy.city },
    { key: 'country', label: translate('screens/payment', 'Country'), value: buy.country },
  ];
  return lines.map((line) => ({ ...line, value: (line.value ?? '').trim() })).filter((line) => line.value !== '');
}

function Unavailable(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <p role="alert" className="px-4 pt-4 text-left text-dfxBlue-800" data-testid="wallet-trade-unavailable">
      {translate('screens/buy', BUY_UNAVAILABLE)}
    </p>
  );
}

// The currencies or assets of the DFX API did not come: the page says so and asks for them again.
function CatalogFailed({ onRetry }: { onRetry: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <FitScreen
      testId="wallet-buy-catalog-failed"
      main={
        <TradeNotice tone="danger" title={translate('screens/home', 'DFX could not be reached')}>
          <span>{translate('screens/buy', 'The currencies and assets could not be loaded.')}</span>
        </TradeNotice>
      }
      actions={
        <button type="button" className="wtk-primary" onClick={onRetry} data-testid="wallet-buy-primary">
          {translate('screens/home', 'Try again')}
        </button>
      }
    />
  );
}

// Step 1: the amount, what it buys, the exchange rate and its fees.
function BuyForm({
  quote,
  payable,
  resume,
  onContinue,
  onDone,
}: {
  quote: WalletBuyQuote;
  // The current quote may open the transfer (WalletBuyFlow).
  payable: boolean;
  // The held quote whose confirmation has an unknown result (WalletBuyFlow): step 1 shows that transfer instead of the
  // live quote, its inputs held, and Continue opens it again. Its amount is the requested one (HeldTransfer).
  resume: HeldTransfer | undefined;
  onContinue: () => void;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const errorText = useQuoteErrorText(TransactionType.BUY);
  const glass = useContext(GlassDesignContext) !== null;
  const amountField = useRef<HTMLInputElement>(null);
  // Glass design: the main button was pressed without an amount; from then on an empty field says what is missing.
  const [checked, setChecked] = useState(false);
  const { state, asset } = quote;
  const resumed = resume?.buy;
  // The flow shows the form only once the currencies are there (WalletBuyFlow).
  const currencyName = (quote.currency as Fiat).name;
  // The currency shown: the held transfer's while it is resumed, else the chosen one.
  const shownCurrency = resumed ? resumed.currency.name : currencyName;
  const t = (text: string, values?: Record<string, string | number>) => translate('screens/buy', text, values);

  // The held transfer's own asset stands in the menu while it is resumed, on the network it was bought on.
  const assetOptions: UnitOption[] = assetChoices(quote.assets, resumed?.asset ?? asset).map((item) => ({
    value: item.uniqueName,
    symbol: item.name,
    name: item.description || item.name,
    detail: item.description && item.description !== item.name ? item.description : undefined,
  }));
  const currencyOptions: UnitOption[] = quote.currencies.map((item) => ({
    value: item.name,
    symbol: item.name,
    name: item.name,
  }));
  const segmentCurrencies = quote.currencies.length <= SEGMENT_CURRENCIES;

  // The figures the rate area shows: the held transfer, the quote, a limit's quote, or the standard estimate of a
  // refused quote.
  const figures = resumed
    ? resumed
    : state.kind === 'quote' || state.kind === 'amount'
      ? state.buy
      : state.kind === 'kyc' && state.estimate
        ? state.estimate
        : undefined;
  const received = resumed
    ? resumed.estimatedAmount
    : state.kind === 'quote'
      ? state.buy.estimatedAmount
      : state.kind === 'kyc' && state.estimate
        ? state.estimate.estimatedAmount
        : // With buyPriceEstimate off: the amount the answer named itself, without rate and fees (no `figures`).
          state.kind === 'kyc'
          ? state.received
          : undefined;
  // Any refusal or answer that names no amount of its own (a reason before the buy, a limit, an error, an offer that is
  // not valid, a refused login or selector): "You get about" stays empty. The "0" stays only while there is no amount
  // yet and while the offer loads; in the glass design a placeholder stands there meanwhile (`loading`).
  const loading = glass && resume === undefined && state.kind === 'loading';
  const refusedWithoutAmount =
    resume === undefined &&
    received === undefined &&
    state.kind !== 'idle' &&
    state.kind !== 'invalid' &&
    state.kind !== 'loading';
  const ready = payable || resume !== undefined;
  // A final quote that needs no acknowledgement but may not open the transfer: known as dead, or without complete bank
  // details.
  const blocked =
    state.kind === 'quote' &&
    state.final &&
    !quote.needsPersonalIbanAcknowledgement &&
    !quote.providerPending &&
    !payable
      ? state.buy
      : undefined;

  const rate = (
    <RateDisclosure
      texts={{ key: translate('screens/payment', 'Exchange rate'), details: translate('screens/payment', 'Details') }}
      quote={figures ? rateQuote(figures, translate) : undefined}
      loading={loading}
      pending={
        state.kind === 'idle' || state.kind === 'invalid'
          ? {
              title: t('Enter an amount'),
              details: translate('screens/payment', 'Fees are shown as soon as an offer is available.'),
            }
          : {
              title: t('Loading offer'),
              details: translate('screens/payment', 'Fees are shown as soon as an offer is available.'),
            }
      }
      testId="wallet-buy-rate"
    />
  );

  // The currencies the API offers a personal IBAN for (GET /v1/fiat, personalIbanAvailable), as on the app's buy page.
  const personalIbanCurrencyNames = quote.personalIbanCurrencies;
  let side: ReactNode = rate;
  let primary: { label: string; onClick?: () => void; disabled?: boolean } = {
    label: t('Continue to transfer'),
    onClick: ready ? onContinue : undefined,
    disabled: !ready,
  };

  if (resume) {
    // The held transfer with an unknown result: no live quote, error, limit or notice of another offer shows, only this
    // transfer and the way back to it.
    side = (
      <>
        <TradeNotice testId="wallet-buy-resume">
          <span>{t('The result of your confirmation is not known yet. Continue to check it on the transfer.')}</span>
        </TradeNotice>
        {rate}
      </>
    );
  } else if (quote.needsPersonalIbanAcknowledgement) {
    // The acknowledgement comes first, also before any answer of the offer: the link's selector for a currency outside
    // the API's list is acknowledged whatever the API answers. The main button stays off until then (`payable`), and
    // afterwards the page shows that answer, a refusal too.
    side = (
      <TradeNotice
        action={{
          label: translate('screens/payment', 'Continue without personal IBAN'),
          onClick: quote.continueWithoutPersonalIban,
        }}
        testId="wallet-buy-personal-iban"
      >
        <span>
          {/* As on the app's buy page: an answer of the API that could not be verified, or a selector of the link for a
              currency GET /v1/fiat does not mark personalIbanAvailable (the sentence names the API's list). While that
              list has not loaded, the sentence names no currency: the wallet does not know them yet. */}
          {quote.personalIbanVerificationFailed
            ? translate(
                'screens/payment',
                'The personal IBAN response could not be verified for this offer. You can continue with the standard payment details, or cancel.',
              )
            : translate('screens/payment', personalIbanMismatchSentence(personalIbanCurrencyNames ?? []), {
                currencies: (personalIbanCurrencyNames ?? []).join(', '),
              })}
        </span>
      </TradeNotice>
    );
  } else if (state.kind === 'kyc') {
    // No way into the app's verification from the wallet: the notice explains, the button stays off.
    const action = walletQuoteErrorAction(state.error);
    // TradingNotAllowed takes the classifier's default (limit or verification), but the app's buy form names it with its
    // own verification sentence (useQuoteErrorText): the wallet shows that same sentence.
    const appSentence = action === 'none' || state.error === TransactionError.TRADING_NOT_ALLOWED;
    const hint = appSentence
      ? errorText(state.error)
      : t(WALLET_KYC_TEXTS[action as Exclude<QuoteErrorAction, 'none'>]);
    side = (
      <>
        <TradeNotice
          title={action === 'kyc' && !appSentence ? t('Verify identity') : undefined}
          testId="wallet-buy-kyc"
        >
          {/* Every reason the buy knows has a sentence (the real classifier's restrictions and TradingNotAllowed). */}
          <span>{hint}</span>
        </TradeNotice>
        {state.estimate ? rate : null}
      </>
    );
  } else if (state.kind === 'error') {
    const { unreachable } = state;
    side = (
      <TradeNotice
        tone="danger"
        title={unreachable ? translate('screens/home', 'DFX could not be reached') : undefined}
        testId="wallet-buy-error"
      >
        <span>
          {unreachable
            ? translate('screens/home', 'Your wallet is fine. Try again in a moment.')
            : translate('screens/payment', state.message)}
        </span>
      </TradeNotice>
    );
    primary = { label: translate('screens/home', 'Try again'), onClick: quote.retry };
  } else if (state.kind === 'expired') {
    side = (
      <TradeNotice tone="danger" testId="wallet-buy-expired">
        <span>{translate('general/errors', 'Your login has expired. Please sign in again.')}</span>
      </TradeNotice>
    );
    // Back into the wallet, which signs in again; a retry would resend the refused login.
    primary = { label: translate('screens/home', 'Back to wallet'), onClick: onDone };
  } else if (state.kind === 'evmLogin') {
    side = (
      <TradeNotice tone="danger" testId="wallet-buy-evm-login">
        <span>{t(EVM_LOGIN_TEXTS[state.fault])}</span>
      </TradeNotice>
    );
    const way = EVM_LOGIN_WAYS[state.fault];
    if (way === 'retry') primary = { label: translate('screens/home', 'Try again'), onClick: quote.retry };
    if (way === 'leave') primary = { label: translate('screens/home', 'Back to wallet'), onClick: onDone };
  } else if (state.kind === 'unrecognized') {
    side = (
      <TradeNotice
        tone="danger"
        action={{
          label: translate('screens/payment', 'Continue without personal IBAN'),
          onClick: quote.showAvailableIban,
        }}
        testId="wallet-buy-unrecognized"
      >
        <span>{translate('screens/payment', 'The requested personal IBAN provider is not recognized.')}</span>
      </TradeNotice>
    );
  } else if (blocked && quote.deadQuotes.includes(blocked.id)) {
    // A quote the API called no longer valid never opens a transfer again; only a new quote (another id) does.
    side = (
      <TradeNotice tone="danger" testId="wallet-buy-dead">
        <span>{t(deadSentence(blocked))}</span>
      </TradeNotice>
    );
    primary = { label: t('New offer'), onClick: quote.retry };
  } else if (blocked) {
    side = (
      <TradeNotice tone="danger" testId="wallet-buy-incomplete">
        <span>{t('The bank details of this offer are incomplete. Request a new offer.')}</span>
      </TradeNotice>
    );
    primary = { label: t('New offer'), onClick: quote.retry };
  }

  // Glass design: why the amount cannot be taken, in short beside the label. The main button stays usable for it: it
  // names a missing amount and leads to the field.
  const typed = quote.amount.trim();
  const amountFault =
    !glass || resume
      ? undefined
      : state.kind === 'amount'
        ? state.error === TransactionError.AMOUNT_TOO_LOW
          ? t('At least {{amount}} {{currency}}', {
              amount: fiatAmount(state.buy.minVolume),
              currency: state.buy.currency.name,
            })
          : t('At most {{amount}} {{currency}}', {
              amount: fiatAmount(state.buy.maxVolume),
              currency: state.buy.currency.name,
            })
        : state.kind === 'invalid'
          ? t(/^\d+[.,]\d{3,}$/.test(typed) ? 'At most 2 decimals' : 'Digits only, for example 1000.50')
          : // Empty or zero.
            Number(typed.replace(',', '.')) === 0
            ? translate('screens/home', 'Enter an amount')
            : undefined;
  const amountNote = typed === '' && !checked ? undefined : amountFault;
  if (amountFault !== undefined && !quote.needsPersonalIbanAcknowledgement) {
    primary = {
      label: primary.label,
      onClick: () => {
        setChecked(true);
        amountField.current?.focus();
      },
    };
  }

  const limitLine =
    resume || glass
      ? undefined
      : state.kind === 'amount'
        ? t(
            state.error === TransactionError.AMOUNT_TOO_LOW
              ? 'Minimum amount: {{amount}} {{currency}}'
              : 'Maximum amount: {{amount}} {{currency}}',
            {
              amount: fiatAmount(
                state.error === TransactionError.AMOUNT_TOO_LOW ? state.buy.minVolume : state.buy.maxVolume,
              ),
              currency: state.buy.currency.name,
            },
          )
        : state.kind === 'invalid'
          ? t('Enter the amount without sign and thousands separator, with at most two decimals.')
          : undefined;

  return (
    <FitScreen
      testId="wallet-buy-form"
      main={
        <>
          <AmountCard
            label={t('You spend')}
            labelId="wallet-buy-spend"
            note={glass ? <CardNote id="wallet-buy-amount-note" text={amountNote} /> : undefined}
            testId="wallet-buy-spend"
          >
            <div className="wtk-amount-row">
              <input
                ref={amountField}
                className="wtk-amount"
                data-fit-text
                inputMode="decimal"
                autoComplete="off"
                aria-label={t('You spend')}
                aria-describedby={glass ? 'wallet-buy-amount-note' : undefined}
                aria-invalid={(!resume && state.kind === 'invalid') || amountNote !== undefined || undefined}
                placeholder="0"
                // The held transfer's amount, held while its result is unknown.
                value={resume ? String(resume.amount) : quote.amount}
                disabled={resume !== undefined}
                onChange={(event) => quote.setAmount(event.target.value)}
              />
              <TradeUnit
                options={currencyOptions}
                value={shownCurrency}
                onChange={segmentCurrencies || resume ? undefined : quote.setCurrency}
                menuLabel={t('Choose a currency')}
                changeLabel={(option) => t('{{name}}, change', { name: option.name })}
              />
            </div>
            {limitLine ? (
              <p className="wtk-danger-line" role="alert" data-testid="wallet-buy-limit">
                {limitLine}
              </p>
            ) : null}
            {segmentCurrencies && quote.currencies.length > 1 ? (
              <Segment
                label={t('Pay with')}
                options={quote.currencies.map((item) => ({ value: item.name, label: item.name, symbol: item.name }))}
                value={shownCurrency}
                onChange={quote.setCurrency}
                disabled={resume !== undefined}
                testId="wallet-buy-currency"
              />
            ) : null}
          </AmountCard>
          <CardArrow />
          <AmountCard
            label={translate('screens/buy', 'You get about')}
            labelId="wallet-buy-receive"
            testId="wallet-buy-receive"
          >
            <div className="wtk-amount-row">
              <output
                className={`wtk-amount${received === undefined ? ' wtk-amount-empty' : ''}`}
                data-fit-text
                aria-live="polite"
                data-testid="wallet-buy-received"
              >
                {/* A refusal or answer without an amount of its own (refusedWithoutAmount): nothing, so nothing is
                    announced either (CONTRIBUTING.md, buyPriceEstimate). The "0" stays for no amount and while the
                    offer loads, where the glass design has a placeholder. */}
                {received !== undefined ? (
                  cryptoAmount(received)
                ) : loading ? (
                  <Placeholder width="6ch" />
                ) : refusedWithoutAmount ? (
                  ''
                ) : (
                  '0'
                )}
              </output>
              <TradeUnit
                options={assetOptions}
                value={resumed ? resumed.asset.uniqueName : (asset?.uniqueName ?? '')}
                onChange={resume ? undefined : (next) => quote.setAsset(chooseAsset(quote.assets, next, asset))}
                menuLabel={t('Choose an asset')}
                changeLabel={(option) => t('{{name}}, change', { name: option.name })}
              />
            </div>
            <NetworkRow
              assets={quote.assets}
              asset={resumed ? resumed.asset : asset}
              onChange={resume ? undefined : quote.setAsset}
            />
          </AmountCard>
        </>
      }
      side={side}
      actions={
        // The button alone: no sentence about a binding purchase (owner decision of 2026-12-17).
        <button
          type="button"
          className="wtk-primary"
          disabled={primary.disabled}
          aria-busy={loading || undefined}
          onClick={primary.onClick}
          data-testid="wallet-buy-primary"
        >
          {primary.label}
        </button>
      }
    />
  );
}

// Step 2: the bank transfer with the details of the current, valid quote, as text or as the payment QR code.
function BuyTransfer({
  quote,
  buy,
  updating,
  amount,
  confirming,
  dead,
  unknown,
  fallbackHint,
  showCollection,
  showBank,
  onShowCollection,
  onSwitchProvider,
  onTransferred,
  onNewOffer,
}: {
  quote: WalletBuyQuote;
  // The held quote to pay; without its bank details (withoutBankDetails) while `updating`.
  buy: Buy;
  // The customer's provider switch asks for another quote. In the glass design the amount, the view and the labels stay,
  // every other value is a placeholder, and nothing can be copied or confirmed.
  updating: boolean;
  // The amount the quote was asked with: the one the DFX API's QR code carries (HeldTransfer). The transfer lists,
  // copies and encodes it, never the answer's rounded `amount`.
  amount: number;
  confirming: boolean;
  dead: boolean;
  // The last confirmation got no clear answer.
  unknown: boolean;
  // The note that the quote was asked without the personal IBAN chosen (refused, or Bank Frick without the API's
  // capability): it belongs to the quote that delivered the shown IBAN.
  fallbackHint: boolean;
  // The collection account the API offers next to the personal IBAN is shown instead of it (display only: the same
  // quote, the same remittance info, the same confirmation). The choice is the held transfer's (HeldTransfer).
  showCollection: boolean;
  // The quote's own bank is shown: the held transfer's (HeldTransfer), never the live answer's.
  showBank: boolean;
  onShowCollection: (shown: boolean) => void;
  onSwitchProvider: (provider: PersonalIbanProvider) => void;
  onTransferred: (buy: Buy) => void;
  onNewOffer: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const { toString } = useBlockchain();
  const glass = useContext(GlassDesignContext) !== null;
  const [tab, setTab] = useState<'text' | 'qr'>('text');
  const [copied, setCopied] = useState<{ key: string; value: string; ok: boolean }>();
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The number of the latest copy: only its result shows, and only it may fall back to the copy by selection (as
  // useCopyFeedback of passkey-copy.ts).
  const latestCopy = useRef(0);
  const t = (text: string, values?: Record<string, string | number>) => translate('screens/buy', text, values);
  const p = (text: string, values?: Record<string, string | number>) => translate('screens/payment', text, values);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  // When the shown bank details change (another quote, or the collection account instead of the personal IBAN) and when
  // the transfer leaves, no copy still running counts as the latest any more: a refusal that comes late shows nothing
  // and puts no older value back on the clipboard by selection.
  const shownDetails = updating ? undefined : `${buy.id}|${showCollection}`;
  useEffect(
    () => () => {
      latestCopy.current += 1;
    },
    [shownDetails],
  );

  // Without the glass design the old details are gone while they change (another provider), and nothing is confirmed.
  if (updating && !glass) {
    return (
      <FitScreen
        testId="wallet-buy-transfer"
        main={
          <div className="wtk-loading" role="status" data-testid="wallet-buy-updating">
            <StyledLoadingSpinner size={SpinnerSize.LG} />
            <p className="wtk-micro">{t('Updating the bank details…')}</p>
          </div>
        }
        actions={
          <button type="button" className="wtk-primary" disabled data-testid="wallet-buy-transferred">
            {t('I have transferred')}
          </button>
        }
      />
    );
  }

  const provisional = isProvisionalApproval(buy);
  // The wallet offers no payment target of its own (REVIEW.md, "The app holds no authority"): every account it shows is
  // one the API named in the quote. That is the quote's IBAN (a held quote always carries one, bankDetailsComplete) and,
  // next to a personal IBAN, the collection account the API offers with the same remittance info (collectionAccount and
  // its own payment request, read by getOfferableCollectionAccount), as on the app's buy page (payment-info-buy.tsx).
  const collectionAccount = getOfferableCollectionAccount(buy);
  const shownCollection = showCollection && collectionAccount !== undefined ? collectionAccount : undefined;
  const shownIban = shownCollection?.iban ?? (buy.iban as string);
  const shownBic = shownCollection?.bic ?? buy.bic;
  // The bank of the collection account whenever the API names one; the quote's own bank only for a verified Bank Frick
  // answer (showBank, as on the app's buy page, as it was when the transfer was held).
  const shownBank = shownCollection ? shownCollection.bank : showBank ? buy.bank : undefined;
  // The other provider is offered for the held quote only (the live answer it was read from is that quote).
  const switchTarget =
    !updating && quote.state.kind === 'quote' && quote.state.buy.id === buy.id ? quote.providerSwitchTarget : undefined;
  // One switch at the IBAN, in the order of the app's buy page: the personal IBAN, the collection account, the other
  // provider (nextIbanSwitchTarget); a second click on the collection account leads back. The other provider's quote
  // starts on its personal IBAN, where the order begins again.
  // The other provider is held while a confirmation runs, while the result of this quote is unknown, and once the API
  // called the quote no longer valid: after a possible payment no other quote's details may show. With a collection
  // account the switch then leads only between the personal IBAN and that account of the same quote, so either stays in
  // reach; without one the switch to the other provider shows, held.
  const providerHeld = confirming || unknown || dead;
  const ibanSwitch = nextIbanSwitchTarget(
    collectionAccount,
    showCollection,
    switchTarget === undefined || (providerHeld && collectionAccount !== undefined)
      ? undefined
      : {
          target: switchTarget,
          onSwitch: (provider) => {
            onShowCollection(false);
            onSwitchProvider(provider);
          },
        },
  );
  // The QR code of the account shown: the collection account's own payment request, without one no QR view.
  const qrValue = shownCollection ? shownCollection.paymentRequest : buy.paymentRequest;
  // The amount as the list shows it, as it is copied and as the bank's QR code carries it (two decimals).
  // The requested amount, not `buy.amount`: the API's QR code carries the requested amount, while the answer's `amount`
  // is rounded down and may lie a cent below; one transfer never shows two amounts.
  const amountText = amount.toFixed(2);

  // "Copied" only when the clipboard took it, only for the latest copy, and only while the field still shows that value.
  async function onCopy(key: string, value: string): Promise<void> {
    const own = ++latestCopy.current;
    const ok = await writeClipboard(value, () => own === latestCopy.current);
    if (own !== latestCopy.current) return;
    setCopied({ key, value, ok });
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(undefined), glass ? COPY_FEEDBACK_MS : COPIED_MS);
  }

  const row = (
    key: string,
    label: string,
    value: ReactNode,
    copyValue: string,
    // `kept`: the value is the customer's own and stays while the bank details change (the amount).
    // `waiting`: what stands for the value meanwhile, where a plain placeholder would not keep the row's height.
    options: { mono?: boolean; highlight?: boolean; extra?: ReactNode; kept?: boolean; waiting?: ReactNode } = {},
  ) => {
    const result = copied && copied.key === key && copied.value === copyValue ? copied : undefined;
    const status = result
      ? result.ok
        ? translate('general/actions', 'Copied')
        : translate('screens/home', COPY_FAILED)
      : translate('general/actions', 'Copy');
    return (
      <div className={`wtk-list-row${options.highlight ? ' wtk-key' : ''}`} key={key} data-testid={`wallet-buy-${key}`}>
        <div className="wtk-list-text">
          <dt>{label}</dt>
          <dd className={options.mono ? 'wtk-mono' : undefined}>
            {updating && !options.kept ? (options.waiting ?? <Placeholder width="14ch" />) : value}
          </dd>
        </div>
        {options.extra}
        <button
          type="button"
          className="wtk-copy"
          aria-label={`${label}: ${status}`}
          data-copied={result?.ok || undefined}
          disabled={updating}
          onClick={() => void onCopy(key, copyValue)}
        >
          {result?.ok ? <CheckIcon /> : <CopyIcon />}
        </button>
      </div>
    );
  };

  const ibanSwitchLabel = ibanSwitch ? p(ibanSwitchLabelKey(ibanSwitch)) : undefined;
  const list = (
    // data-quote-id: the id of the quote whose details these are (the full-stack cases compare it with the API's answer).
    // None while they change.
    <dl
      className="wtk-list"
      aria-labelledby={glass ? 'wallet-buy-payment-title' : undefined}
      data-testid="wallet-buy-details"
      data-quote-id={updating ? undefined : buy.id}
      aria-busy={updating || undefined}
    >
      {row('amount', p('Amount in {{currency}}', { currency: buy.currency.name }), amountText, amountText, {
        kept: true,
      })}
      {buy.remittanceInfo
        ? row('remittance', p('Remittance info'), buy.remittanceInfo, buy.remittanceInfo, {
            mono: true,
            highlight: true,
          })
        : null}
      {row('iban', p('IBAN'), <IbanText iban={shownIban} />, shownIban, {
        mono: true,
        // Drawn as bars that break on a narrow phone as an IBAN does. The button beside it keeps its place.
        waiting: (
          <span className="wtk-placeholder-text" aria-hidden="true">
            <IbanText iban={IBAN_SHAPE} />
          </span>
        ),
        extra: updating ? (
          <span className="wtk-copy" />
        ) : ibanSwitch ? (
          <button
            type="button"
            className="wtk-copy"
            aria-label={ibanSwitchLabel}
            title={ibanSwitchLabel}
            // The other provider is held (providerHeld); the collection account belongs to the same quote and stays open.
            disabled={ibanSwitch.kind === 'provider' && providerHeld}
            onClick={() => applyIbanSwitchTarget(ibanSwitch, onShowCollection)}
          >
            <SwapIcon />
          </button>
        ) : undefined,
      })}
      {row('bic', p('BIC'), shownBic, shownBic, { mono: true })}
      {shownBank ? row('bank', p('Bank'), shownBank, shownBank) : null}
    </dl>
  );

  // The recipient in five lines, each copied on its own as the bank's form asks for it; a line without a value is left
  // out. It is a list of its own: under the details on a phone held upright, on the right above the notice held across.
  // The glass design heads both lists.
  const recipient = recipientLines(buy, translate, glass);
  const heading = (id: string, text: string) =>
    glass ? (
      <h2 className="wtk-group-title wtk-dense-hidden" id={id}>
        {text}
      </h2>
    ) : null;
  const recipientList = (
    <>
      {heading('wallet-buy-recipient-title', p('Recipient'))}
      <dl
        className="wtk-list wtk-recipient"
        aria-labelledby={glass ? 'wallet-buy-recipient-title' : undefined}
        data-testid="wallet-buy-recipient-list"
        aria-busy={updating || undefined}
      >
        {recipient.map((line) => row(line.key, line.label, line.value, line.value))}
      </dl>
    </>
  );
  const qrShown = tab === 'qr' && Boolean(qrValue);
  // The amount on top. With the details it repeats their first line and gives way on the densest steps; in the QR view
  // it is the only place of the amount and its currency and shows on every step (the content area scrolls instead,
  // where it must). Only the line of what the amount buys gives way there.
  const summary = (
    <div className={qrShown ? 'wtk-summary' : 'wtk-summary wtk-dense-hidden'} data-testid="wallet-buy-summary">
      <span className="wtk-summary-amount" data-fit-text>
        {fiatAmount(amount)} {buy.currency.name}
      </span>
      <span className="wtk-summary-sub wtk-dense-hidden">
        {updating ? (
          <Placeholder width="14ch" />
        ) : isEvmAsset(buy.asset) ? (
          t('for ≈ {{amount}} {{asset}} on {{network}}', {
            amount: cryptoAmount(buy.estimatedAmount),
            asset: buy.asset.name,
            network: toString(buy.asset.blockchain),
          })
        ) : (
          t('for ≈ {{amount}} {{asset}}', { amount: cryptoAmount(buy.estimatedAmount), asset: buy.asset.name })
        )}
      </span>
    </div>
  );

  // The notes of the account and the personal IBAN, in the notice of the transfer, each a paragraph of its own.
  const hints: { key: string; text: string }[] = [];
  if (provisional) {
    hints.push({
      key: 'provisional',
      text: p(
        'Your account is only provisionally approved. This allows you to make a deposit, but your crypto assets will only be delivered once your onboarding is complete.',
      ),
    });
  }
  // The notice of the name screening only where the API asks for it (capabilities.screeningNoticeRequired); without
  // that answer, no notice (it only informs, the screening runs on the server either way). The decision is the hook's
  // (screeningNotice): the capability of the current session's user while it came within the deadline, never later.
  if (quote.screeningNotice) {
    hints.push({
      key: 'sanction',
      text: translate(
        'screens/kyc',
        'Note: Your account is not verified. Your transaction will only be processed if you do not have the same name as a sanctioned or politically exposed person.',
      ),
    });
  }
  // The API refused the quote with a personal IBAN and the buy asked again without one.
  if (fallbackHint) {
    hints.push({
      key: 'personal-iban-fallback',
      text: p(
        'Your personal IBAN cannot be used for this purchase right now - the payment details show the IBAN DFX offers instead.',
      ),
    });
  }

  // What to do with the details, or what became of the offer. The glass design says it before the details, in the QR view
  // beside the code.
  const notice = dead ? (
    <TradeNotice tone="danger" testId="wallet-buy-dead">
      <span>{t(deadSentence(buy))}</span>
    </TradeNotice>
  ) : unknown ? (
    <TradeNotice tone="danger" title={t('Result unknown')} testId="wallet-buy-unknown">
      <span>
        {t(
          'DFX gave no clear answer, so the purchase may or may not be confirmed. Do not transfer the money twice. Check again to ask DFX about this same offer.',
        )}
      </span>
    </TradeNotice>
  ) : (
    <TradeNotice testId="wallet-buy-instruction">
      {buy.remittanceInfo ? (
        glass ? (
          <span>
            {t(
              qrShown
                ? 'Scan the code with your banking app.'
                : 'Transfer the amount with these details through your bank.',
            )}{' '}
            <strong>
              {t(qrShown ? 'Check the remittance info, it is important!' : 'The remittance info is important!')}
            </strong>
          </span>
        ) : (
          <strong>{t('The remittance info is important.')}</strong>
        )
      ) : (
        <span>
          {t(
            'Please transfer the purchase amount using this information via your banking application. This IBAN is unique to this asset, no remittance info is required.',
          )}
        </span>
      )}
      {hints.map((hint) => (
        <span
          key={hint.key}
          // The note of the fallback is set tighter held across (wallet-trade-kit.css), so step 2 fits 667×375.
          className={
            hint.key === 'personal-iban-fallback' ? 'wtk-notice-hint wtk-notice-hint-fallback' : 'wtk-notice-hint'
          }
          data-testid={`wallet-buy-${hint.key}`}
        >
          {hint.text}
        </span>
      ))}
    </TradeNotice>
  );

  return (
    <FitScreen
      testId="wallet-buy-transfer"
      qr={tab === 'qr'}
      main={
        <>
          {updating ? (
            <p role="status" className="sr-only" data-testid="wallet-buy-updating">
              {t('Updating the bank details…')}
            </p>
          ) : null}
          {/* The QR view shows the amount with the notice (on the right held across, on top held upright). */}
          {qrShown ? null : summary}
          {qrValue ? (
            <Segment
              label={t('View')}
              options={[
                { value: 'text', label: t('Details') },
                { value: 'qr', label: p('QR Code') },
              ]}
              value={tab}
              onChange={(value) => setTab(value as 'text' | 'qr')}
              testId="wallet-buy-view"
            />
          ) : null}
          {qrShown ? (
            // The payment text the code carries, for a check against the quote (a GiroCode, or the QR bill's SVG).
            <div className="wtk-qr" data-testid="wallet-buy-qr" data-qr-value={updating ? undefined : qrValue}>
              <div className="wtk-qr-square">
                {updating ? (
                  <span className="wtk-qr-placeholder" aria-hidden="true" />
                ) : (
                  <QrBasic data={qrValue as string} frame={false} />
                )}
              </div>
            </div>
          ) : (
            <>
              {glass ? notice : null}
              {heading('wallet-buy-payment-title', translate('screens/home', 'Payment'))}
              {list}
            </>
          )}
        </>
      }
      side={
        <>
          {qrShown ? <div className="wtk-summary-side">{summary}</div> : recipientList}
          {glass && !qrShown ? null : notice}
          {/* The error of a confirmation shows only with the quote it came for, and never next to a quote the API called
              no longer valid: that definite result replaces an earlier failure (a late 400 of an attempt after a
              paused "Check again"). */}
          {quote.confirmError && quote.confirmErrorQuoteId === buy.id && !dead && !updating ? (
            <TradeNotice tone="danger" testId="wallet-buy-confirm-error">
              {/* The API's message as it came; the wallet's own sentence in the chosen language. */}
              <span>{quote.confirmError === EVM_CONFIRM_FAILED ? t(EVM_CONFIRM_FAILED) : quote.confirmError}</span>
            </TradeNotice>
          ) : null}
        </>
      }
      actions={
        dead ? (
          <button type="button" className="wtk-primary" onClick={onNewOffer} data-testid="wallet-buy-new-offer">
            {t('New offer')}
          </button>
        ) : provisional ? null : (
          // No sentence about a binding purchase: a buy that gets no transfer drops out after the API's waiting days
          // (owner decision of 2026-12-17). No Back here either; Back is the title bar's.
          <button
            type="button"
            className="wtk-primary"
            disabled={confirming || updating}
            onClick={() => onTransferred(buy)}
            data-testid="wallet-buy-transferred"
          >
            {unknown ? t('Check again') : t('I have transferred')}
          </button>
        )
      }
    />
  );
}

// An IBAN in groups of four on one line, smaller where the line is short (not below 12px); still too long, it breaks
// only between groups, balanced so the second line holds at least two (FitScreen, data-fit-wrap).
function IbanText({ iban }: { iban: string }): JSX.Element {
  // A text the formatter does not take as an IBAN shows as it came.
  const groups = (Utils.formatIban(iban) ?? iban).split(' ');
  return (
    <span className="wtk-iban" data-fit-text data-fit-min="12" data-fit-wrap>
      {/* The spaces between the groups are the only places a line may break. */}
      {groups.map((group, index) => (
        <Fragment key={index}>
          {index > 0 ? ' ' : null}
          <span className="wtk-iban-group">{group}</span>
        </Fragment>
      ))}
    </span>
  );
}

// The confirmation: what the API proved about the order.
function BuyDone({ done, onDone }: { done: Done; onDone: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  const { user } = useUserContext();
  const glass = useContext(GlassDesignContext) !== null;
  const { buy, result } = done;
  // Glass design: nothing has arrived yet, so it names the transfer and shows a clock, not a check.
  const onItsWay = glass && result === 'confirmed';
  const t = (text: string, values?: Record<string, string | number>) => translate('screens/buy', text, values);
  const values = {
    // The amount of the transfer (the requested one), as the transfer showed it.
    amount: fiatAmount(done.amount),
    currency: buy.currency.name,
    asset: buy.asset.description || buy.asset.name,
  };
  return (
    <FitScreen
      testId="wallet-buy-done"
      main={
        <div className="wtk-done" role="status">
          <div className="wtk-done-check">{onItsWay ? <ClockIcon /> : <CheckIcon size={24} strokeWidth={2.4} />}</div>
          <h2 className="wtk-done-title">
            {t(
              onItsWay
                ? 'Transfer on its way'
                : result === 'confirmed'
                  ? 'Purchase confirmed'
                  : 'Purchase confirmed before',
            )}
          </h2>
          <div className="wtk-done-amount" data-fit-text>
            ≈ {cryptoAmount(buy.estimatedAmount)} {buy.asset.name}
          </div>
          {result === 'confirmed' ? (
            <>
              <span className="wtk-status">
                <i className="wtk-status-dot" aria-hidden="true" />
                {t('Waiting for the payment')}
              </span>
              <p className="wtk-done-text">
                {t(
                  // The e-mail is promised only to an account with an e-mail address, as the app's completion does.
                  user?.mail
                    ? 'As soon as your {{amount}} {{currency}} arrive at DFX, the {{asset}} come into this wallet. We will keep you informed about the progress by email.'
                    : 'As soon as your {{amount}} {{currency}} arrive at DFX, the {{asset}} come into this wallet.',
                  values,
                )}
              </p>
            </>
          ) : (
            <p className="wtk-done-text">{t('This purchase was confirmed before.')}</p>
          )}
        </div>
      }
      actions={
        <button type="button" className="wtk-primary" onClick={onDone} data-testid="wallet-buy-to-wallet">
          {glass ? translate('screens/home', 'Done') : t('To the wallet')}
        </button>
      }
    />
  );
}
