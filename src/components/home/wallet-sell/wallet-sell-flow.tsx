import { ApiError, BankAccount, Blockchain, Sell, TransactionError, TransactionType, Utils } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import {
  Fragment,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useBlockchain } from '../../../hooks/blockchain.hook';
import { SELL_ADDRESS_CHECK_WARNING, useSellAddressCheck } from '../../../hooks/sell-address-check.hook';
import {
  SELL_FORM_LOAD_FAILED,
  WALLET_SELL_UNAVAILABLE,
  sellQuoteFailure,
  useSellPayment,
  type KeptSellPayment,
  type SellPayment,
} from '../../../hooks/sell-shared.hook';
import { SALE_QUOTE_CHANGED, type SaleAnswer, salePaysTo, shownSale } from '../../../util/sell-failure';
import { Modal } from '../../modal';
import { AddBankAccount } from '../../payment/add-bank-account';
import { walletFeeRows } from '../../exchange-rate';
import { quoteErrorAction, useQuoteErrorText, type QuoteErrorAction } from '../../quote-error-hint';
import { GlassDesignContext } from '../wallet/passkey-glass/context';
import { liveReadRefused, liveRetryDelay, liveVersionPolled, noteNews, useLiveVersion } from '../wallet/passkey-live';
import { useOnline } from '../wallet/passkey-offline';
import { saleCancellationTitle, saleOutgoingTitle } from '../wallet/passkey-outgoing';
import { useFollowedPayment } from '../wallet/passkey-payment-status';
import {
  PAYMENT_NOT_FINAL_HINT,
  PAYMENT_RESUBMIT_HINT,
  paymentFailure,
  sentNotFinal,
  submitFailureCode,
} from '../wallet/passkey-submit';
import {
  maskedPayoutAccount,
  SALE_NOT_FINAL,
  SALE_OUTGOING_TITLES,
  SALE_PAYOUT_ACCOUNT,
  SALE_TITLE,
  type EvmSaleStatus,
} from '../wallet/passkey-sale';
import { getOpenPasskey } from '../wallet/passkey-session';
import { useSendPageStep } from '../wallet/passkey-wallet-page';
import { cryptoAmount, fiatAmount } from '../wallet-buy/wallet-buy-texts';
import type { WalletEvmPayments, WalletTradeEvm, WalletTradeFrame } from '../wallet/passkey-desk';
import { EvmLoginError, useEvmTrade } from '../wallet-trade-kit/evm-orders.hook';
import { assetChoices, chooseAsset, EVM_LOGIN_TEXTS, EVM_LOGIN_WAYS, isEvmAsset } from '../wallet-trade-kit/evm-trade';
import { FitScreen } from '../wallet-trade-kit/fit-screen';
import { SegmentFrame, TradeFormFrame } from '../wallet-trade-kit/form-frame';
import { NetworkRow } from '../wallet-trade-kit/network-row';
import { RateDisclosure } from '../wallet-trade-kit/rate-disclosure';
import { TradeSignInFrame as SignInFrame } from '../wallet-trade-kit/sign-in-frame';
import { CheckIcon } from '../wallet-trade-kit/trade-icons';
import {
  AmountCard,
  CardArrow,
  CardNote,
  Placeholder,
  Segment,
  TradeNotice,
  TradeUnit,
} from '../wallet-trade-kit/trade-parts';
import { useMenuDismiss, useMenuPlacement } from './wallet-sell-menu.hook';
import {
  judgeEvmSellAnswer,
  judgeSellAnswer,
  useWalletSellQuote,
  type WalletSellQuote,
} from './wallet-sell-quote.hook';
import { quotableAmount, sellRate, sellRateQuote, shortIban } from './wallet-sell-texts';
import './wallet-sell.css';

// The frame of the page's sign-in states comes with the flow's code, as the purchase's: one request for both
// (walletTradeFrame and walletSellFlowCode of wallet-trade.tsx), and none while the flow is off. In the glass design a
// state that only waits (`waiting`) shows the form with placeholders.
export function TradeSignInFrame(frame: WalletTradeFrame): JSX.Element {
  const glass = useContext(GlassDesignContext);
  return !glass || frame.waiting === undefined ? (
    <SignInFrame {...frame} />
  ) : (
    <SellFormFrame status={frame.waiting} testId={frame.testId} />
  );
}

// Up to this many currencies the sale offers them as a segment under the proceeds; more open as a menu at the unit.
const SEGMENT_CURRENCIES = 3;

// What the wallet says for a reason that stands before a sale. The wallet opens none of the app's pages for
// verification, data or a limit (owner decision of 2026-12-17): the notice explains, the main button stays off. A
// restriction verification does not lift keeps the app's own sentence (as the wallet's bank purchase).
export const WALLET_SALE_KYC_TEXTS: Record<Exclude<QuoteErrorAction, 'none'>, string> = {
  kyc: 'This sale needs a verified account. The wallet cannot verify your identity yet.',
  limit: 'This sale is above your trading limit. The wallet cannot raise your limit yet.',
  userData: 'This sale needs your personal data. The wallet cannot record it yet.',
  video: 'This sale needs an identification by video. The wallet cannot start it yet.',
  recommendation: 'This sale needs a recommendation from an existing DFX customer. The wallet cannot record it yet.',
  taxResidence: 'This sale needs your tax residence. The wallet cannot record it yet.',
  email: 'This sale needs your e-mail address. The wallet cannot record it yet.',
};

// Which notice a reason of the quote takes, by its code alone: the wallet decides nothing from a KYC level
// (CONTRIBUTING.md, "The app holds no authority"). LimitExceeded is the limit; every other code takes the app's own
// mapping without a KYC level.
export function saleQuoteErrorAction(error: TransactionError): QuoteErrorAction {
  return error === TransactionError.LIMIT_EXCEEDED ? 'limit' : quoteErrorAction(error, false);
}

type Step = 'form' | 'review';

export interface WalletSellFlowProps {
  // The wallet's chain: the sale offers its asset and pays from the wallet's own addresses on it.
  blockchain: Blockchain;
  // Back into the wallet.
  onDone: () => void;
  // A payment runs or waits to be submitted again: the wallet page holds its Back.
  onBusy: (busy: boolean) => void;
  // The wallet's EVM side: its networks add their assets once the wallet can pay them. None: Bitcoin alone.
  evm?: WalletTradeEvm;
}

// The passkey wallet's own sale to a bank account on /wallet/sell (switch walletSellFlow): the amount (step 1), the
// review (step 2) and the confirmation. The quote, the lists and the payment are the app's sell form's
// (sell-shared.hook.ts); this screen shows them in the wallet's design and never scrolls (FitScreen). It has no way
// into the main app (owner decision of 2026-12-17): the KYC path and missing data show a notice without a button.
export default function WalletSellFlow({ blockchain, onDone, onBusy, evm }: WalletSellFlowProps): JSX.Element {
  const { translate } = useSettingsContext();
  const [payError, setPayError] = useState<string>();
  const trade = useEvmTrade(evm);
  const payment = useSellPayment({
    wallet: true,
    onBusy,
    setErrorMessage: setPayError,
    onRequote: showRequote,
    onQuoteFailed: showQuoteFailure,
    evm: { receive: trade.receiveSell, pay: payEvm, resubmit: trade.resubmit },
  });
  // While a payment is kept or went through, the page shows no offer: none is asked for behind that view.
  const settled = payment.keptPayment !== undefined || (payment.isTxDone && payment.confirmedPaymentInfo !== undefined);
  const quote = useWalletSellQuote(blockchain, settled, trade);
  const [step, setStep] = useState<Step>('form');
  // What Continue took to the review: the offer with the payout account and the currency it was made for. The review
  // shows and the payment uses exactly these, whatever the lists answer later.
  const [reviewed, setReviewed] = useState<{
    order: Sell;
    account: WalletSellQuote['account'];
    currency: WalletSellQuote['currency'];
    asset: WalletSellQuote['asset'];
    // The amount as entered: the DFX API may answer it rounded, and the confirmation asks for the quote with it again.
    amount: number | undefined;
  }>();
  // The payment of an EVM order: checked once more against the asset and the amount of the review, then sent.
  function payEvm(order: Sell): Promise<string> {
    return trade.pay(order, reviewed?.asset, reviewed?.amount ?? 0);
  }
  // The quote a payment was started for. A payment runs once per quote: a second click, also before the first one
  // rendered busy, starts nothing, and a quote that went through or whose payment is kept is never paid again. The
  // guard ends where nothing was sent: a payment that failed, a kept payment wallet-api then refused for good
  // (resubmit), and a new review. The review only opens while no payment runs, none is kept and none went through.
  const started = useRef<number | undefined>(undefined);
  const pageStep = useSendPageStep();

  const done = payment.isTxDone && payment.confirmedPaymentInfo !== undefined;
  const busy = payment.isProcessing;

  // The title bar names the step; Back of the review returns to the amount (not while the payment runs), Back of the
  // confirmation leaves the page. One way back only, at the top left. The sentence of a payment that is out already goes
  // back with the person.
  useEffect(() => {
    const reviewing = step === 'review' && !done && !payment.keptPayment;
    pageStep?.report(reviewing ? 'Check the sale' : undefined);
    pageStep?.setBack(
      done
        ? onDone
        : reviewing && !busy
          ? () => {
              setStep('form');
              setPayError(undefined);
              if (!payment.alreadyOut) payment.setWalletError(undefined);
            }
          : undefined,
    );
  }, [step, done, busy, payment.keptPayment, payment.alreadyOut]);
  // A sale whose payment is out already leaves the form without its amount: Continue would take the same sale to the
  // review again, by its offer or a new one of the same amount. A new amount is a new sale and takes the sentence away.
  const soldAlready = step === 'form' && payment.alreadyOut;
  useEffect(() => {
    if (soldAlready) quote.setAmount('');
  }, [soldAlready]);
  useEffect(
    () => () => {
      pageStep?.report(undefined);
      pageStep?.setBack(undefined);
    },
    [],
  );

  // The newest offer is not what the review showed, and nothing was sent. One of the same sale with another amount or
  // payout shows in the review for a new confirmation. An offer of another sale, which the review would not name in full,
  // and one that may not be sold (a limit, verification) lead back to the form, which asks again and names the reason.
  // An EVM order must still match the asset and the amount of the review, as payEvm checks it.
  function showRequote(order: Sell, answer: Exclude<SaleAnswer, 'same'>): void {
    if (answer !== 'refused') setPayError(translate('screens/sell', SALE_QUOTE_CHANGED));
    const problem =
      reviewed?.asset && isEvmAsset(reviewed.asset)
        ? judgeEvmSellAnswer(order, reviewed.amount as number, reviewed.asset, trade.address as string)
        : judgeSellAnswer(order, order.amount);
    if (answer === 'changed' && problem === undefined) {
      setReviewed((shown) => shown && { ...shown, order });
    } else {
      setStep('form');
      quote.retry();
    }
  }

  // The offer could not be asked for again at the confirmation and nothing was sent: the review says why, in the words
  // the form has for its own offer request.
  function showQuoteFailure(error: ApiError): void {
    if (error instanceof EvmLoginError) {
      setPayError(translate('screens/buy', EVM_LOGIN_TEXTS[error.fault]));
      return;
    }
    const failure = sellQuoteFailure(error);
    if (failure.kind === 'expired') {
      setPayError(translate('general/errors', 'Your login has expired. Please sign in again.'));
    } else if (failure.unreachable) {
      setPayError(translate('screens/home', 'DFX cannot be reached right now. Please try again in a moment.'));
    } else {
      setPayError(translate('screens/sell', failure.message));
    }
  }

  async function sell({ order, account, currency, amount }: NonNullable<typeof reviewed>): Promise<void> {
    if (started.current !== undefined) return;
    started.current = order.id;
    // What the review shows: its order, and the account it was opened for.
    const shown = shownSale(order, { account: account?.iban });
    const result = await payment.pay(order, account, currency, amount === undefined ? undefined : { amount }, shown);
    // A payment that sent nothing may be tried again for the same quote; one that went through or is kept may not.
    if (result === 'failed' || result === 'requoted') started.current = undefined;
  }

  // Try again of a kept payment submits exactly it again. When wallet-api then refuses it for good, nothing was sent
  // and the step the person was on comes back with wallet-api's sentence (the review, or the form after the page was
  // opened anew with the kept payment): that quote may be paid again, unless the payment is out already (alreadyOut).
  async function resubmit(kept: KeptSellPayment): Promise<void> {
    const result = await payment.resubmitKept(kept);
    if (result === 'failed') started.current = undefined;
  }

  // The outcome of a kept EVM payment arrived without Try again (SellKept): the same ends as of a resubmit.
  function settle(kept: KeptSellPayment, outcome: Parameters<SellPayment['settleKept']>[1]): void {
    if (payment.settleKept(kept, outcome) === 'failed') started.current = undefined;
  }

  // The confirmation names the account the sale was reviewed and paid with, not one chosen since.
  if (done) {
    return (
      <SellDone
        payment={payment}
        account={reviewed?.account ?? quote.account}
        hasMail={quote.hasMail}
        evmStatus={trade.payments?.status}
        onDone={onDone}
      />
    );
  }
  if (payment.keptPayment) {
    return (
      <SellKept
        kept={payment.keptPayment}
        payment={payment}
        evmOutcome={trade.outcome}
        onResubmit={(kept) => void resubmit(kept)}
        onSettled={settle}
      />
    );
  }
  if (!quote.assetsLoaded) return <Loading />;
  if (!quote.asset) return <Unavailable />;
  if (!quote.listsLoaded) {
    return quote.listsFailed ? <LoadFailed onRetry={quote.reloadLists} /> : <Loading />;
  }
  if (step === 'review' && reviewed) {
    return (
      <SellReview
        order={reviewed.order}
        account={reviewed.account as BankAccount}
        busy={busy}
        screeningNotice={quote.screeningNotice}
        error={payment.walletError ?? payError}
        alreadyOut={payment.alreadyOut}
        onSell={() => void sell(reviewed)}
      />
    );
  }
  return (
    <SellForm
      quote={quote}
      error={payment.walletError ?? payError}
      onAmount={() => {
        setPayError(undefined);
        payment.setWalletError(undefined);
      }}
      onDone={onDone}
      onContinue={(order) => {
        started.current = undefined;
        setReviewed({
          order,
          account: quote.account,
          currency: quote.currency,
          asset: quote.asset,
          // The amount the person entered, never the order's own: the order is checked against it before it is paid.
          amount: quotableAmount(quote.amount),
        });
        setPayError(undefined);
        payment.setWalletError(undefined);
        setStep('review');
      }}
    />
  );
}

function Loading(): JSX.Element {
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext);
  return glass ? (
    <SellFormFrame status={translate('screens/buy', 'Loading offer')} testId="wallet-sell-loading" />
  ) : (
    <div className="wtk-loading" data-testid="wallet-sell-loading">
      <StyledLoadingSpinner size={SpinnerSize.LG} />
    </div>
  );
}

// Step 1 before its values are there: the lines of the balance and the payout account are kept free as well.
function SellFormFrame({ status, testId }: { status: string; testId?: string }): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <TradeFormFrame
      status={status}
      testId={testId}
      spend={{
        label: translate('screens/sell', 'You sell'),
        labelId: 'wallet-sell-spend',
        below: (
          <p className="wsf-hint-line wsf-amount-line">
            <Placeholder width="16ch" />
          </p>
        ),
      }}
      receive={{
        label: translate('screens/buy', 'You get about'),
        labelId: 'wallet-sell-receive',
        below: <SegmentFrame />,
      }}
      after={
        <div className="wsf-account wsf-account-frame">
          <BankIcon />
          <span className="wsf-account-text">
            <span className="wsf-account-key">{translate('screens/sell', 'Payout to')}</span>
            <span className="wsf-account-iban">
              <Placeholder width="20ch" />
            </span>
          </span>
        </div>
      }
      primary={translate('screens/sell', 'Continue to review')}
    />
  );
}

function Unavailable(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <p role="alert" className="px-4 pt-4 text-left text-dfxBlue-800" data-testid="wallet-trade-unavailable">
      {translate('screens/sell', WALLET_SELL_UNAVAILABLE)}
    </p>
  );
}

function LoadFailed({ onRetry }: { onRetry: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <FitScreen
      testId="wallet-sell-load-failed"
      main={
        <TradeNotice tone="danger" testId="wallet-sell-lists-error">
          <span>{translate('screens/sell', SELL_FORM_LOAD_FAILED)}</span>
        </TradeNotice>
      }
      actions={
        <button type="button" className="wtk-primary" onClick={onRetry} data-testid="wallet-sell-primary">
          {translate('screens/home', 'Try again')}
        </button>
      }
    />
  );
}

// Step 1: the amount, what it pays out, the payout account, the exchange rate and its fees.
function SellForm({
  quote,
  error,
  onAmount,
  onContinue,
  onDone,
}: {
  quote: WalletSellQuote;
  // Why the last payment sent nothing, when the form comes back from it (a kept payment refused for good after the
  // page was opened anew); a new amount takes it away.
  error?: string;
  onAmount: () => void;
  onContinue: (order: Sell) => void;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const likelyReturn = useSellAddressCheck(quote.asset?.blockchain);
  const restrictionText = useQuoteErrorText(TransactionType.SELL);
  const [adding, setAdding] = useState(false);
  const glass = useContext(GlassDesignContext) !== null;
  const amountField = useRef<HTMLInputElement>(null);
  // Glass design: the main button was pressed without an amount; from then on an empty field says what is missing.
  const [checked, setChecked] = useState(false);
  const { toString, toMainToken } = useBlockchain();
  const { state, asset, currency, account } = quote;
  // The flow shows the form only with its asset and its lists.
  const assetName = (asset as NonNullable<typeof asset>).name;
  const s = (text: string, values?: Record<string, string | number>) => translate('screens/sell', text, values);
  const b = (text: string, values?: Record<string, string | number>) => translate('screens/buy', text, values);

  const order = state.kind === 'quote' || state.kind === 'amount' ? state.sell : undefined;
  const received = state.kind === 'quote' ? state.sell.estimatedAmount : undefined;
  // Glass design: placeholders stand for the values on their way.
  const loading = glass && state.kind === 'loading';
  // Only the final offer of exactly the amount the field shows now, in the currency chosen now, is reviewed: an offer
  // of an amount typed or a currency chosen before never opens the review. Neither does one without a chosen currency,
  // nor one whose payout account (the offer's beneficiary IBAN, where the API names it) is not the account chosen now:
  // the review would show one account and the API would pay out to another.
  const ready =
    state.kind === 'quote' &&
    state.final &&
    state.sell.amount === quotableAmount(quote.amount) &&
    currency !== undefined &&
    account !== undefined &&
    salePaysTo(state.sell, currency.name, account.iban) &&
    !quote.overBalance &&
    // Whether the wallet can pay the network fee is known, and it can: a sale never fails for that after the review.
    quote.feeCheck === 'known' &&
    !quote.feeCoinMissing &&
    // The asset was changed and its own offer is still to come.
    (state.sell.asset.id === asset?.id || !(isEvmAsset(state.sell.asset) || isEvmAsset(asset)));
  const noAccount = (quote.accounts as BankAccount[]).length === 0;

  let side: ReactNode;
  // The offer is there, and the wallet still checks the network fee of exactly this payment.
  const checking = state.kind === 'quote' && state.final && quote.feeCheck === 'pending';
  let primary: { label: string; onClick?: () => void; disabled?: boolean } = {
    label: checking ? s('Checking the network fee…') : s('Continue to review'),
    onClick: ready ? () => onContinue(state.sell) : undefined,
    disabled: !ready,
  };

  if (noAccount) {
    side = (
      <TradeNotice
        title={s('No bank account yet')}
        action={{ label: translate('general/actions', 'Add bank account'), onClick: () => setAdding(true) }}
        testId="wallet-sell-no-account"
      >
        <span>{s('Add the bank account the proceeds are paid out to.')}</span>
      </TradeNotice>
    );
  } else if (state.kind === 'kyc') {
    // No way into the main app: the notice names what stands before the sale, the button stays off. A restriction
    // verification does not lift ('none') has no wallet sentence, and TradingNotAllowed takes the classifier's default
    // although the app's sell form names it with its own verification sentence: both keep the app's sentence (as the
    // wallet's bank purchase). Every reason a quote names (sellQuoteProblem) has a sentence.
    const action = saleQuoteErrorAction(state.error);
    const appSentence = action === 'none' || state.error === TransactionError.TRADING_NOT_ALLOWED;
    side = (
      <TradeNotice
        title={!appSentence && (action === 'kyc' || action === 'video') ? b('Verify identity') : undefined}
        testId="wallet-sell-kyc"
      >
        <span>
          {appSentence
            ? restrictionText(state.error)
            : s(WALLET_SALE_KYC_TEXTS[action as Exclude<QuoteErrorAction, 'none'>])}
        </span>
      </TradeNotice>
    );
  } else if (state.kind === 'error') {
    side = (
      <TradeNotice
        tone="danger"
        title={state.unreachable ? translate('screens/home', 'DFX could not be reached') : undefined}
        testId="wallet-sell-error"
      >
        <span>
          {state.unreachable
            ? translate('screens/home', 'Your wallet is fine. Try again in a moment.')
            : translate('screens/sell', state.message)}
        </span>
      </TradeNotice>
    );
    primary = { label: translate('screens/home', 'Try again'), onClick: quote.retry };
  } else if (state.kind === 'expired') {
    side = (
      <TradeNotice tone="danger" testId="wallet-sell-expired">
        <span>{translate('general/errors', 'Your login has expired. Please sign in again.')}</span>
      </TradeNotice>
    );
    primary = { label: translate('screens/home', 'Back to wallet'), onClick: onDone };
  } else if (state.kind === 'evmLogin') {
    side = (
      <TradeNotice tone="danger" testId="wallet-sell-evm-login">
        <span>{b(EVM_LOGIN_TEXTS[state.fault])}</span>
      </TradeNotice>
    );
    const way = EVM_LOGIN_WAYS[state.fault];
    if (way === 'retry') primary = { label: translate('screens/home', 'Try again'), onClick: quote.retry };
    if (way === 'leave') primary = { label: translate('screens/home', 'Back to wallet'), onClick: onDone };
  } else if (quote.feeCoinMissing) {
    const { blockchain } = asset as NonNullable<typeof asset>;
    side = (
      <TradeNotice tone="danger" testId="wallet-sell-fee-coin">
        <span>
          {s(
            'This sale needs {{coin}} on {{network}} for the network fee, and this wallet does not hold enough of it.',
            {
              coin: toMainToken(blockchain),
              network: toString(blockchain),
            },
          )}
        </span>
      </TradeNotice>
    );
  } else if (quote.feeCheck === 'unknown') {
    side = (
      <TradeNotice tone="danger" testId="wallet-sell-fee-unknown">
        <span>{s('This wallet could not check the network fee for this sale. Please try again.')}</span>
      </TradeNotice>
    );
    primary = { label: translate('screens/home', 'Try again'), onClick: quote.retryFeeCheck };
  } else if (quote.feeCheck === 'open') {
    side = (
      <TradeNotice tone="danger" testId="wallet-sell-payment-open">
        <span>
          {s(
            'An earlier payment of this wallet is still open, so this sale cannot start yet. Its state is under Send on Ethereum & EVM.',
          )}
        </span>
      </TradeNotice>
    );
    primary = { label: translate('screens/home', 'Try again'), onClick: quote.retryFeeCheck };
  } else if (state.kind === 'rounded') {
    const { amount } = state;
    const values = { amount, asset: assetName };
    side = (
      <TradeNotice testId="wallet-sell-rounded">
        <span>{s('DFX can quote {{amount}} {{asset}} for this sale.', values)}</span>
      </TradeNotice>
    );
    primary = {
      label: s('Use {{amount}} {{asset}}', values),
      onClick: () => {
        onAmount();
        quote.setAmount(amount);
      },
    };
  } else {
    // Nothing says an offer is loading while none is asked for (idle): above the balance the line under the amount
    // names the reason and the area asks for another amount, without an account it asks to choose one, and without an
    // amount it asks for one, as the purchase.
    const pendingTitle =
      state.kind !== 'idle'
        ? b('Loading offer')
        : quote.overBalance
          ? translate('screens/home', 'Enter another amount')
          : account === undefined
            ? s('Choose an account')
            : b('Enter an amount');
    side = (
      <RateDisclosure
        texts={{ key: translate('screens/payment', 'Exchange rate'), details: translate('screens/payment', 'Details') }}
        quote={order ? sellRateQuote(order, translate) : undefined}
        loading={loading}
        pending={{
          title: pendingTitle,
          details: translate('screens/payment', 'Fees are shown as soon as an offer is available.'),
        }}
        testId="wallet-sell-rate"
      />
    );
  }

  // Glass design: why the amount cannot be taken, in short beside the label, over the line of the balance that stays.
  // Where nothing but the amount is at fault, the main button names it and leads to the field.
  const missing = quotableAmount(quote.amount) === undefined;
  const amountFault = !glass
    ? undefined
    : quote.overBalance
      ? translate('screens/home', "You don't have that much available")
      : state.kind === 'amount'
        ? b(
            state.error === TransactionError.AMOUNT_TOO_LOW
              ? 'At least {{amount}} {{currency}}'
              : 'At most {{amount}} {{currency}}',
            { amount: Utils.formatAmountCrypto(state.limit), currency: assetName },
          )
        : missing
          ? translate('screens/home', 'Enter an amount')
          : undefined;
  const amountNote = quote.amount === '' && !checked ? undefined : amountFault;
  if (amountFault !== undefined && account !== undefined && currency !== undefined) {
    primary = {
      label: primary.label,
      onClick: () => {
        setChecked(true);
        amountField.current?.focus();
      },
    };
  }

  const amountLine =
    !glass && quote.overBalance
      ? {
          tone: 'danger',
          text: s('More than your balance of {{amount}} {{asset}}', {
            amount: Utils.formatAmountCrypto(quote.balance as number),
            asset: assetName,
          }),
        }
      : !glass && state.kind === 'amount'
        ? {
            tone: 'danger',
            text: b(
              state.error === TransactionError.AMOUNT_TOO_LOW
                ? 'Minimum amount: {{amount}} {{currency}}'
                : 'Maximum amount: {{amount}} {{currency}}',
              { amount: Utils.formatAmountCrypto(state.limit), currency: assetName },
            ),
          }
        : quote.balance !== undefined
          ? {
              tone: 'hint',
              text: s('Available {{amount}} {{asset}}', {
                amount: Utils.formatAmountCrypto(quote.balance),
                asset: assetName,
              }),
            }
          : undefined;

  // One choice per asset; its name for a screen reader is its description where it has one.
  const assetOptions = assetChoices(quote.assets, asset).map((item) => ({
    value: item.uniqueName,
    symbol: item.name,
    name: item.description || item.name,
    detail: item.description && item.description !== item.name ? item.description : undefined,
  }));
  const chooseSold = (next: string) => {
    onAmount();
    quote.setAsset(next);
  };
  const changeLabel = (option: { name: string }) => b('{{name}}, change', { name: option.name });
  const segmentCurrencies = quote.currencies.length <= SEGMENT_CURRENCIES;

  return (
    <>
      <FitScreen
        testId="wallet-sell-form"
        main={
          <>
            <AmountCard
              label={s('You sell')}
              labelId="wallet-sell-spend"
              note={glass ? <CardNote id="wallet-sell-amount-note" text={amountNote} /> : undefined}
              testId="wallet-sell-spend"
            >
              <div className="wtk-amount-row">
                <input
                  ref={amountField}
                  className="wtk-amount"
                  data-fit-text
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={s('You sell')}
                  aria-describedby={glass ? 'wallet-sell-amount-note' : undefined}
                  aria-invalid={amountNote !== undefined || undefined}
                  placeholder="0"
                  value={quote.amount}
                  onChange={(event) => {
                    onAmount();
                    quote.setAmount(event.target.value);
                  }}
                />
                <TradeUnit
                  options={assetOptions}
                  value={(asset as NonNullable<typeof asset>).uniqueName}
                  onChange={(next) => chooseSold(chooseAsset(quote.assets, next, asset))}
                  menuLabel={b('Choose an asset')}
                  changeLabel={changeLabel}
                />
              </div>
              {amountLine ? (
                <p
                  className={`${amountLine.tone === 'danger' ? 'wtk-danger-line' : 'wsf-hint-line'} wsf-amount-line`}
                  role={amountLine.tone === 'danger' ? 'alert' : undefined}
                  data-testid="wallet-sell-limit"
                >
                  {amountLine.text}
                </p>
              ) : glass && quote.balanceLoading ? (
                <p className="wsf-hint-line wsf-amount-line" data-testid="wallet-sell-balance-loading">
                  <Placeholder width="16ch" />
                </p>
              ) : null}
              <NetworkRow assets={quote.assets} asset={asset} onChange={chooseSold} />
            </AmountCard>
            <CardArrow />
            <AmountCard label={b('You get about')} labelId="wallet-sell-receive" testId="wallet-sell-receive">
              <div className="wtk-amount-row">
                <output
                  className={`wtk-amount${received === undefined ? ' wtk-amount-empty' : ''}`}
                  data-fit-text
                  aria-live="polite"
                  data-testid="wallet-sell-received"
                >
                  {received !== undefined ? fiatAmount(received) : loading ? <Placeholder width="6ch" /> : '0'}
                </output>
                {/* No unit while DFX names no payout currency (no sellable one): the proceeds stay empty. */}
                {currency ? (
                  <TradeUnit
                    options={quote.currencies.map((item) => ({ value: item.name, symbol: item.name, name: item.name }))}
                    value={currency.name}
                    onChange={segmentCurrencies ? undefined : quote.setCurrency}
                    menuLabel={b('Choose a currency')}
                    changeLabel={changeLabel}
                  />
                ) : null}
              </div>
              {currency && segmentCurrencies && quote.currencies.length > 1 ? (
                <Segment
                  label={s('Pay out in')}
                  options={quote.currencies.map((item) => ({ value: item.name, label: item.name, symbol: item.name }))}
                  value={(currency as NonNullable<typeof currency>).name}
                  onChange={quote.setCurrency}
                  testId="wallet-sell-currency"
                />
              ) : null}
            </AmountCard>
            {/* The payout account closes the left column: held across, the right one keeps its room for the rate
                with its open fee details and the button. Upright the order is the same. */}
            {noAccount ? null : (
              <AccountRow
                accounts={quote.accounts as BankAccount[]}
                account={account}
                onChoose={quote.setAccount}
                onAdd={() => setAdding(true)}
              />
            )}
          </>
        }
        side={
          <>
            {likelyReturn ? (
              <TradeNotice tone="danger" testId="wallet-sell-address-check">
                <span>{s(SELL_ADDRESS_CHECK_WARNING)}</span>
              </TradeNotice>
            ) : null}
            {error ? (
              <TradeNotice tone="danger" testId="wallet-sell-send-error">
                <span>{error}</span>
              </TradeNotice>
            ) : null}
            {side}
          </>
        }
        actions={
          <button
            type="button"
            className="wtk-primary"
            disabled={primary.disabled}
            aria-busy={loading || undefined}
            onClick={primary.onClick}
            data-testid="wallet-sell-primary"
          >
            {primary.label}
          </button>
        }
      />
      <AddAccountDialog
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={(added) => {
          setAdding(false);
          quote.addAccount(added);
        }}
      />
    </>
  );
}

// "Add bank account": the existing way of the wallet's sell page, a dialog on the page with the IBAN form, without its
// links into the main app.
function AddAccountDialog({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: (account: BankAccount) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const title = translate('general/actions', 'Add bank account');
  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      variant="dialog"
      maxWidthClass="max-w-lg"
      label={title}
      title={<h2 className="text-lg font-semibold">{title}</h2>}
    >
      <div className="px-6 pb-6" data-testid="wallet-sell-add-account">
        <AddBankAccount onSubmit={onAdded} withoutExits />
      </div>
    </Modal>
  );
}

// "Payout to": the chosen account with its IBAN and "Change", whose menu opens at the row (never a sheet from below):
// the accounts of the signed-in DFX account with their names, a tick at the chosen one, and "Add bank account".
function AccountRow({
  accounts,
  account,
  onChoose,
  onAdd,
}: {
  accounts: BankAccount[];
  account?: BankAccount;
  onChoose: (account: BankAccount) => void;
  onAdd: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const s = (text: string) => translate('screens/sell', text);
  useMenuDismiss(open, () => setOpen(false), button, anchor);

  const iban = account ? (Utils.formatIban(account.iban) ?? account.iban) : undefined;
  // The IBAN shows whole on one line where the row has room for it, at 14px or else at 12px, and only where even that
  // does not fit as country, check digits and its last four characters (shortIban): measured with the text's own font
  // against the row's width, never cut off.
  const text = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<IbanFit>('full');
  const short = fit === 'short';
  useLayoutEffect(() => {
    const box = text.current as HTMLSpanElement;
    const measure = () => {
      // The row's text: the IBAN, or the request to choose an account, in the same font.
      const shown = box.querySelector('.wsf-account-iban') as HTMLElement;
      // A row that shows the short form is closed up (data-tight, wallet-sell.css) and so has TIGHT_ROW_GAIN_PX more
      // room: the fit is decided for the row as it is without that, so it never flips back and forth.
      const tight = (button.current as HTMLButtonElement).dataset.tight !== undefined;
      const room = Math.max(0, box.clientWidth - (tight ? TIGHT_ROW_GAIN_PX : 0));
      setFit(iban === undefined ? 'full' : ibanFit(textWidth(iban, shown), shown, room));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(box);
    // The width is the one of the font the browser has at that moment: once the IBAN's own font is loaded the text is
    // wider than in the fallback font, so the fit is decided again then (the row's size does not change with it).
    const fonts = document.fonts as FontFaceSet | undefined;
    let current = true;
    const refit = () => {
      if (current) measure();
    };
    fonts?.addEventListener?.('loadingdone', refit);
    void fonts?.ready?.then(refit);
    return () => {
      current = false;
      observer?.disconnect();
      fonts?.removeEventListener?.('loadingdone', refit);
    };
  }, [iban]);

  return (
    <div ref={anchor} className="wtk-anchor" data-testid="wallet-sell-account">
      <button
        ref={button}
        type="button"
        className="wsf-account"
        data-tight={short || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((shown) => !shown)}
      >
        <BankIcon />
        <span ref={text} className="wsf-account-text">
          <span className="wsf-account-key">{s('Payout to')}</span>
          {iban && account ? (
            <span className="wsf-account-iban" data-testid="wallet-sell-iban" data-fit-whole data-fit={fit}>
              {short ? shortIban(account.iban) : iban}
            </span>
          ) : (
            <span className="wsf-account-iban">{s('Choose an account')}</span>
          )}
        </span>
        <span className="wsf-account-change">{translate('general/actions', 'Change')}</span>
      </button>
      {open ? (
        <AccountMenu
          id={menuId}
          label={translate('screens/home', SALE_PAYOUT_ACCOUNT)}
          accounts={accounts}
          account={account}
          addLabel={translate('general/actions', 'Add bank account')}
          onChoose={(next) => {
            setOpen(false);
            (button.current as HTMLButtonElement).focus();
            if (next) onChoose(next);
            else onAdd();
          }}
        />
      ) : null}
    </div>
  );
}

function AccountMenu({
  id,
  label,
  accounts,
  account,
  addLabel,
  onChoose,
}: {
  id: string;
  label: string;
  accounts: BankAccount[];
  account?: BankAccount;
  addLabel: string;
  onChoose: (account: BankAccount | undefined) => void;
}): JSX.Element {
  const menu = useRef<HTMLUListElement>(null);
  // The focus goes to the chosen account, or to the first entry while none is chosen.
  const place = useMenuPlacement(menu, '[aria-selected="true"], .wtk-menu-option');
  return (
    <ul
      ref={menu}
      id={id}
      role="listbox"
      aria-label={label}
      className="wtk-menu"
      data-up={place.up || undefined}
      style={place.maxHeight === undefined ? undefined : { maxHeight: `${place.maxHeight}px` }}
    >
      {accounts.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            role="option"
            aria-selected={item.id === account?.id}
            className="wtk-menu-option"
            onClick={() => onChoose(item)}
          >
            <span className="wtk-menu-name">
              <span className="wtk-mono">{Utils.formatIban(item.iban) ?? item.iban}</span>
              {item.label ? <span className="wsf-menu-label">{item.label}</span> : null}
            </span>
            {item.id === account?.id ? <CheckIcon /> : null}
          </button>
        </li>
      ))}
      <li>
        <button
          type="button"
          role="option"
          aria-selected={false}
          className="wtk-menu-option"
          onClick={() => onChoose(undefined)}
        >
          <PlusIcon />
          <span className="wtk-menu-name">{addLabel}</span>
        </button>
      </li>
    </ul>
  );
}

// Step 2: what the sale sends and pays out, then the payment from the wallet.
function SellReview({
  order,
  account,
  busy,
  screeningNotice,
  error,
  alreadyOut,
  onSell,
}: {
  order: Sell;
  account: BankAccount;
  busy: boolean;
  // `error` says that the payment of this order is out already: it is not paid a second time (SellPayment).
  alreadyOut: boolean;
  // The notice of the name screening, where the DFX API asks for it (WalletSellQuote).
  screeningNotice: boolean;
  error?: string;
  onSell: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const { toString } = useBlockchain();
  const glass = useContext(GlassDesignContext) !== null;
  const s = (text: string, values?: Record<string, string | number>) => translate('screens/sell', text, values);
  const asset = order.asset.description || order.asset.name;
  const fees = walletFeeRows(order.feesTarget, order.currency, TransactionType.SELL);
  const totalFee = fees.find((row) => row.total);
  const feeParts = fees.filter((row) => !row.total);
  // An e-mail account confirms with its password, never with a passkey (CONTRIBUTING.md, e-mail and password account).
  const emailAccount = getOpenPasskey()?.email !== undefined;

  const row = (key: string, label: ReactNode, value: ReactNode, sub?: ReactNode, mono = false) => (
    <div className="wtk-list-row" key={key} data-testid={`wallet-sell-${key}`}>
      <div className="wtk-list-text">
        <dt>{label}</dt>
        <dd className={mono ? 'wtk-mono' : undefined}>
          {value}
          {sub ? <span className="wsf-list-sub">{sub}</span> : null}
        </dd>
      </div>
    </div>
  );

  return (
    <FitScreen
      testId="wallet-sell-review"
      main={
        <>
          <div className="wtk-summary wtk-dense-hidden" data-testid="wallet-sell-summary">
            <span className="wtk-summary-amount" data-fit-text>
              {cryptoAmount(order.amount)} {order.asset.name}
            </span>
            <span className="wtk-summary-sub">
              {s('for ≈ {{amount}} {{currency}} to your account', {
                amount: fiatAmount(order.estimatedAmount),
                currency: order.currency.name,
              })}
            </span>
          </div>
          <dl className="wtk-list" data-testid="wallet-sell-details">
            {row(
              'send',
              s('You send to DFX'),
              `${cryptoAmount(order.amount)} ${order.asset.name}`,
              isEvmAsset(order.asset)
                ? s('from this wallet, on {{network}}', { network: toString(order.asset.blockchain) })
                : s('from this wallet'),
            )}
            {row(
              'payout',
              // Where the screen is too low for the summary, the proceeds stand here: the review always shows them.
              <>
                {s('Payout to')}
                <span className="wtk-dense-only">
                  {` · ≈ ${fiatAmount(order.estimatedAmount)} ${order.currency.name}`}
                </span>
              </>,
              // As the purchase shows an IBAN: on one line, shrunk by the screen not below 12px, and where it is still
              // too long broken only between its groups.
              <span className="wtk-iban" data-fit-text data-fit-min="12" data-fit-wrap>
                {(Utils.formatIban(account.iban) ?? account.iban).split(' ').map((group, index) => (
                  <Fragment key={index}>
                    {index > 0 ? ' ' : null}
                    <span className="wtk-iban-group">{group}</span>
                  </Fragment>
                ))}
              </span>,
              account.label,
              true,
            )}
            {row(
              'rate',
              translate('screens/payment', 'Exchange rate'),
              `1 ${order.asset.name} = ${fiatAmount(sellRate(order))} ${order.currency.name}`,
            )}
            {/* Every fee DFX takes from the proceeds, as the exchange rate's details name them: the total, and under it
                each part (the DFX, platform and bank fee and the network fee of DFX). */}
            {row(
              'fees',
              translate('screens/payment', (totalFee as { label: string }).label),
              (totalFee as { value: string }).value,
              feeParts.map((part) => `${translate('screens/payment', part.label)} ${part.value}`).join(' · '),
            )}
            {/* The fee of the wallet's own payment to DFX is not among them: the wallet pays it on top. */}
            {row('network', s('Network fee of your wallet'), s('Set when sending'), s('paid by your wallet'))}
          </dl>
          <p className={`wtk-micro ${glass ? '' : 'wtk-optional '}wsf-left`}>
            {s('The effective rate is set when DFX has received the {{asset}}.', { asset })}
          </p>
        </>
      }
      side={
        <>
          {screeningNotice ? (
            <TradeNotice testId="wallet-sell-sanction">
              <span>
                {translate(
                  'screens/kyc',
                  'Note: Your account is not verified. Your transaction will only be processed if you do not have the same name as a sanctioned or politically exposed person.',
                )}
              </span>
            </TradeNotice>
          ) : null}
          {error ? (
            <TradeNotice tone="danger" testId="wallet-sell-send-error">
              <span>{error}</span>
            </TradeNotice>
          ) : null}
        </>
      }
      actions={
        <>
          <p className="wtk-micro">
            {emailAccount
              ? s('Confirm with your password. Your {{asset}} is sent to DFX at once.', { asset })
              : s('Confirm with your passkey. Your {{asset}} is sent to DFX at once.', { asset })}
          </p>
          <button
            type="button"
            className="wtk-primary"
            disabled={busy || alreadyOut}
            aria-busy={busy || undefined}
            onClick={onSell}
            data-testid="wallet-sell-confirm"
          >
            {s('Sell now')}
          </button>
        </>
      }
    />
  );
}

// A signed payment whose submit failed: only that order and Try again, which submits exactly it again. One of an EVM asset
// is followed here by the live events of the wallet (useFollowedPayment; a Bitcoin one by useSellPayment): once its
// outcome is known, also from Send on Ethereum & EVM, the page shows it without Try again. Not while Try again runs, whose
// answer settles the payment itself.
function SellKept({
  kept,
  payment,
  evmOutcome,
  onResubmit,
  onSettled,
}: {
  kept: KeptSellPayment;
  payment: SellPayment;
  evmOutcome: WalletEvmPayments['outcome'];
  onResubmit: (kept: KeptSellPayment) => void;
  onSettled: (kept: KeptSellPayment, outcome: Parameters<SellPayment['settleKept']>[1]) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  useFollowedPayment(
    isEvmAsset(kept.paymentInfo.asset) && !payment.isProcessing ? String(kept.paymentInfo.id) : undefined,
    () => evmOutcome(kept.failure),
    (outcome) => {
      if (outcome) onSettled(kept, outcome);
    },
  );
  return (
    <FitScreen
      testId="sell-kept-payment"
      main={
        <TradeNotice tone="danger" title={translate('screens/home', paymentFailure(kept.failure).text)}>
          {submitFailureCode(kept.failure) === 'submit-unknown' ? (
            <span>{translate('screens/home', PAYMENT_RESUBMIT_HINT)}</span>
          ) : null}
          {payment.keptError ? (
            <span className="wtk-notice-hint" data-testid="sell-kept-error">
              {payment.keptError}
            </span>
          ) : null}
        </TradeNotice>
      }
      side={
        <dl className="wtk-list">
          <div className="wtk-list-row" data-testid="sell-kept-order">
            <div className="wtk-list-text">
              <dt>{translate('screens/sell', 'You send to DFX')}</dt>
              <dd>
                {cryptoAmount(kept.paymentInfo.amount)} {kept.paymentInfo.asset.name} →{' '}
                {Utils.formatIban(kept.iban) ?? ''} ({kept.paymentInfo.currency.name})
              </dd>
            </div>
          </div>
        </dl>
      }
      actions={
        <button
          type="button"
          className="wtk-primary"
          disabled={payment.isProcessing}
          onClick={() => onResubmit(kept)}
          data-testid="wallet-sell-resubmit"
        >
          {translate('screens/home', 'Try again')}
        </button>
      }
    />
  );
}

// The confirmation: its title is the payment's real state at wallet-api, the payout waits for DFX.
function SellDone({
  payment,
  account,
  hasMail,
  evmStatus,
  onDone,
}: {
  payment: SellPayment;
  account?: BankAccount;
  // The account of this session has an e-mail address (WalletSellQuote): only then the page promises a mail.
  hasMail: boolean;
  // The state of an EVM payment at wallet-api, for the sale of an EVM asset.
  evmStatus?: WalletEvmPayments['status'];
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const { toString } = useBlockchain();
  const glass = useContext(GlassDesignContext) !== null;
  const order = payment.confirmedPaymentInfo as Sell;
  const evm = isEvmAsset(order.asset);
  // A Bitcoin payment is followed by its row at wallet-api (useSubmittedPayment). An EVM payment is followed here, by
  // the same rules: its state is asked for at once, with every live update of the wallet and when the browser is online
  // again (the live updates of an open wallet announce that return, so it is one read), never on a timer of its own.
  // wallet-api announces an EVM transaction as `chain` when it enters or leaves a block and when its result or fee is
  // known; an event for a payment the network refused is not proven, so that state may come with a later read only. A
  // read that fails is repeated until wallet-api answers it, because its event does not come again (liveRetryDelay),
  // unless wallet-api refuses it for good (liveReadRefused) or the 60 s safety load alone asked for it: that one
  // announced nothing, and a changed state it finds is logged as a lost event (noteNews). Without an answer, and with
  // one that does not name the payment, the page keeps what it shows: its general title at first, else the last state
  // it was told.
  const sent = evm ? undefined : payment.sentPayment;
  // The state wallet-api named, with the payment it named it for: the state of one payment is never shown for another.
  const [told, setTold] = useState<{ txid: string; status: EvmSaleStatus }>();
  const s = (text: string, values?: Record<string, string | number>) => translate('screens/sell', text, values);
  const version = useLiveVersion();
  const online = useOnline();
  const askStatus = useRef(evmStatus);
  askStatus.current = evmStatus;
  // The payment that is followed, the reads started and the newest of them whose answer was shown: events that follow
  // each other faster than a read answers must not drop every answer, so only an answer older than the shown one is.
  const following = useRef(0);
  const reads = useRef(0);
  const shownRead = useRef(0);
  const evmTxId = evm ? payment.sellTxId : undefined;
  const status = told !== undefined && told.txid === evmTxId ? told.status : undefined;
  // The last state an answer named, the live version and what the last run of the read effect saw, and whether a read
  // other than the safety load's was due and has not succeeded yet.
  const news = useRef<string | undefined>(undefined);
  const versionSeen = useRef(version);
  const last = useRef({ evmTxId, online });
  const undelivered = useRef(false);

  useEffect(
    () => () => {
      following.current += 1;
      news.current = undefined;
    },
    [evmTxId],
  );

  useEffect(() => {
    // Only a new version of the safety load makes this its read, not an older one still named when the browser is
    // online again, and not while a read an event asked for is still to be repeated.
    const announced = versionSeen.current !== version;
    const polled = announced && liveVersionPolled() && !undelivered.current;
    const returned = online && !last.current.online && last.current.evmTxId === evmTxId;
    versionSeen.current = version;
    last.current = { evmTxId, online };
    if (!evmTxId || !online) return undefined;
    if (!polled) undelivered.current = true;
    // The network is back: the live updates of the open wallet raise the version for it within their debounce, and
    // that is the one read of this return. Without them it is read here.
    if (returned && !announced && getOpenPasskey()?.token !== undefined && FeatureFlags.walletLiveUpdates) {
      return undefined;
    }
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const followed = following.current;
    const read = (failures: number): void => {
      const asking = askStatus.current?.(evmTxId);
      if (!asking) return;
      const started = ++reads.current;
      asking.then(
        (answer) => {
          if (followed !== following.current || started < shownRead.current) return;
          shownRead.current = started;
          // The newest read alone says that nothing is owed: an older answer may be from before the last event.
          if (started === reads.current) undelivered.current = false;
          if (answer === undefined) {
            // An answer all the same: a state the safety load finds after it was announced by no event.
            news.current ??= '';
            return;
          }
          noteNews(news, answer, polled);
          setTold({ txid: evmTxId, status: answer });
        },
        (error: unknown) => {
          // The safety load announced nothing: its next load or the stream's return reads again.
          if (stopped || polled) return;
          // A refusal that no repetition changes ends the delivery of what was announced: nothing is owed any more.
          if (liveReadRefused(error)) {
            undelivered.current = false;
            return;
          }
          retry = setTimeout(() => read(failures + 1), liveRetryDelay(failures));
        },
      );
    };
    read(0);
    // Left, offline, or replaced by the read of a newer event.
    return () => {
      stopped = true;
      clearTimeout(retry);
    };
  }, [evmTxId, version, online]);

  const iban = order.beneficiary?.iban ?? account?.iban;
  const payoutAccount = maskedPayoutAccount(iban) ?? Utils.formatIban(iban) ?? '';
  // A payment that is being or was cancelled pays out nothing. A `replaced` one without a cancellation was sped up: its
  // faster version is in a block and reached DFX (saleOutgoingTitle). One the network refused after its submit stays
  // with its open outcome: no payout is promised and no new sale is offered. A cancellation that waits or is done
  // decides over that refusal, as on /sell, /sell/info and the fiat balance page (saleCancellationTitle).
  const cancelled = saleCancellationTitle(sent) !== undefined;
  const notFinal = !cancelled && sentNotFinal(sent);
  // wallet-api's states of an EVM payment that did not go to DFX: refused by the network, not sent, cancelled, or in a
  // block without having moved anything. The asset stayed in the wallet in all of them.
  const reverted = status === 'reverted';
  const notSent = status === 'rejected' || status === 'failed' || status === 'replaced' || reverted;
  const noPayout = cancelled || notFinal || notSent;
  const state = notFinal
    ? SALE_NOT_FINAL
    : sent
      ? saleOutgoingTitle(sent)
      : status && !reverted
        ? SALE_OUTGOING_TITLES[status]
        : SALE_TITLE;
  // Glass design: a sale just sent says where its coins are. One that is being sped up or cancelled keeps its title.
  const justSent = glass && state === SALE_OUTGOING_TITLES.broadcast;
  // The wallet's texts of a sale name Bitcoin where they name a coin or a network: another asset has its own there.
  const network = evm ? toString(order.asset.blockchain) : '';
  const title = justSent
    ? evm
      ? s('{{asset}} sent to DFX', { asset: order.asset.name })
      : s('Bitcoin sent to DFX')
    : evm && status === undefined
      ? s('Sale of {{asset}}', { asset: order.asset.name })
      : evm && status === 'rejected'
        ? s('Sale refused by the {{network}} network', { network })
        : reverted
          ? s('The {{network}} network did not carry out this sale', { network })
          : translate('screens/home', state);
  const waiting = evm ? s('Waiting for the {{network}} network', { network }) : s('Waiting for the Bitcoin network');

  return (
    <FitScreen
      testId="wallet-sell-done"
      main={
        <div className="wtk-done" role="status">
          {noPayout ? null : (
            <div className="wtk-done-check">
              <CheckIcon size={24} strokeWidth={2.4} />
            </div>
          )}
          <h2 className="wtk-done-title" data-testid="wallet-sell-done-title">
            {title}
          </h2>
          {notFinal ? (
            <p className="wtk-done-text wsf-done-text">{translate('screens/home', PAYMENT_NOT_FINAL_HINT)}</p>
          ) : null}
          {notSent ? (
            <p className="wtk-done-text wsf-done-text" data-testid="wallet-sell-not-sent">
              {s('The {{asset}} is still in your wallet, and DFX pays nothing out.', { asset: order.asset.name })}
            </p>
          ) : null}
          {/* Without a certain payout only the payment's state: no check and no promise. */}
          {noPayout ? null : (
            <>
              <div className="wtk-done-amount" data-fit-text>
                ≈ {fiatAmount(order.estimatedAmount)} {order.currency.name}
              </div>
              <span className="wtk-status">
                <i className="wtk-status-dot" aria-hidden="true" />
                {justSent ? waiting : s('Payout in preparation')}
              </span>
              <p className="wtk-done-text wsf-done-text">
                {s(
                  'Your {{amount}} {{asset}} is on its way to DFX. As soon as it has arrived, we pay out to {{account}}.',
                  {
                    amount: cryptoAmount(order.amount),
                    asset: order.asset.name,
                    account: payoutAccount,
                  },
                )}
                {hasMail ? ` ${s('We will keep you informed about the progress by email.')}` : null}
              </p>
            </>
          )}
        </div>
      }
      actions={
        <button type="button" className="wtk-primary" onClick={onDone} data-testid="wallet-sell-to-wallet">
          {glass ? translate('screens/home', 'Done') : translate('screens/buy', 'To the wallet')}
        </button>
      }
    />
  );
}

// How the IBAN of the payout row shows: whole at its size, whole at the small size, or short.
type IbanFit = 'full' | 'small' | 'short';
const IBAN_PX = 14;
const IBAN_SMALL_PX = 12;
// What the closed-up row of the short form gains for its text: two gaps of 8px instead of 12px and a padding of 12px
// instead of 16px on both sides (.wsf-account[data-tight] of wallet-sell.css).
const TIGHT_ROW_GAIN_PX = 16;

// The fit of an IBAN of `width` in the font of `shown` (which may be the small size already) for a row of `room`.
export function ibanFit(width: number, shown: HTMLElement, room: number): IbanFit {
  const size = parseFloat(window.getComputedStyle(shown).fontSize) || IBAN_PX;
  const full = (width * IBAN_PX) / size;
  if (full <= room + 1) return 'full';
  return (full * IBAN_SMALL_PX) / IBAN_PX <= room + 1 ? 'small' : 'short';
}

// The width of a text in the font of an element, or 0 where the browser cannot measure it (a text that fits then).
export function textWidth(value: string, element: HTMLElement): number {
  const context = document.createElement('canvas').getContext?.('2d');
  if (!context) return 0;
  context.font = window.getComputedStyle(element).font;
  return context.measureText(value).width;
}

function BankIcon(): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="wsf-bank"
    >
      <path d="M3 9.5L12 4l9 5.5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />
    </svg>
  );
}

function PlusIcon(): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}
