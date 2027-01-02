import { Utils } from '@dfx.swiss/react';
import { useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { QUOTE_ERROR_ACTION_LABELS } from '../../quote-error-hint';
import { GlassDesignContext } from '../wallet/passkey-glass/context';
import { noteLiveChange, useLiveVersion } from '../wallet/passkey-live';
import { readUntilAnswered } from '../wallet/passkey-read-again';
import { getOpenPasskey } from '../wallet/passkey-session';
import { useSendPageStep } from '../wallet/passkey-wallet-page';
import { cryptoAmount } from '../wallet-buy/wallet-buy-texts';
import '../wallet-sell/wallet-sell.css';
import { FitScreen } from '../wallet-trade-kit/fit-screen';
import { RateDisclosure } from '../wallet-trade-kit/rate-disclosure';
import { CheckIcon } from '../wallet-trade-kit/trade-icons';
import { AmountCard, CardArrow, Placeholder, TradeNotice, TradeUnit } from '../wallet-trade-kit/trade-parts';
import { choosePair, sourcesOf, swapOf, targetsOf } from './wallet-swap-pairs';
import { isOrderOf } from './wallet-swap-quote';
import { useOrderExpired, useWalletSwapQuote, type WalletSwapQuote } from './wallet-swap-quote.hook';
import {
  SWAP_FAULT_TEXTS,
  SWAP_LIMIT_TEXT,
  SWAP_OTHER_ACCOUNT_TEXT,
  SWAP_RESTRICTED_TEXT,
  SWAP_VERIFICATION_TEXTS,
  swapAmount,
  swapAmountInput,
  swapAmountText,
  swapFeeRows,
  swapRateQuote,
  swapRateText,
} from './wallet-swap-texts';
import type {
  KeptSwap,
  SwapAsset,
  SwapClient,
  SwapOrder,
  SwapPair,
  SwapPayResult,
  SwapPaymentStatus,
} from './wallet-swap-types';

const OFFER_EXPIRED = 'This offer has expired. Request a new offer.';
const PAYMENT_UNKNOWN =
  'It is not known whether the payment to DFX went out. Check the history of this wallet before you swap again.';
// The title above it (a text of `screens/home`, the one of a kept payment whose answer was lost).
const PAYMENT_MAY_BE_OUT = 'The payment may have been sent.';

// An order with the pair it was made for: what the review shows and the payment pays, whatever is chosen later.
interface ReviewedSwap {
  pair: SwapPair;
  order: SwapOrder;
  // The payment found the order expired, whatever the page's own clock says.
  expired?: boolean;
}

export interface WalletSwapFlowProps {
  // The pairs the wallet offers (useSwapPairs of passkey-swap.ts).
  pairs: readonly SwapPair[];
  client: SwapClient;
  // Back into the wallet.
  onDone: () => void;
  // A payment runs or waits to be submitted again: the wallet page holds its Back.
  onBusy: (busy: boolean) => void;
  // Opens the wallet's own verification page; without it the notice names the reason only.
  onVerify?: () => void;
}

// The passkey wallet's swap through DFX: the amount (step 1), the review (step 2) and the result, in the design of the
// wallet's sale and without a way into the main app.
export default function WalletSwapFlow({ pairs, client, onDone, onBusy, onVerify }: WalletSwapFlowProps): JSX.Element {
  const { translate } = useSettingsContext();
  const pageStep = useSendPageStep();
  const [choice, setChoice] = useState<{ sourceId?: string; targetId?: string }>({});
  const [amount, setAmount] = useState('');
  const [reviewed, setReviewed] = useState<ReviewedSwap>();
  const [kept, setKept] = useState<KeptSwap | undefined>(() => client.kept());
  const [sent, setSent] = useState<ReviewedSwap & { paymentId: string }>();
  const [error, setError] = useState<string>();
  const [paying, setPaying] = useState(false);
  // One payment at a time and one per order: a second click, also before the first one rendered busy, starts nothing.
  const running = useRef(false);

  const pair = choosePair(pairs, choice);
  const quote = useWalletSwapQuote(client, pair, amount, kept !== undefined || sent !== undefined);

  // A kept payment wallet-api takes no second time after a lost answer: it is followed by its txid on the result page
  // until wallet-api names its end. While it is kept the page offers no order, neither its own nor a new one.
  const followed =
    kept?.follow === undefined ? undefined : { pair: kept.pair, order: kept.order, paymentId: kept.follow };
  const ended = sent ?? followed;

  // A payment that runs or waits to be submitted again holds the page; one that is only followed does not.
  const held = paying || (kept !== undefined && !followed);
  useEffect(() => onBusy(held), [held, onBusy]);
  useEffect(() => () => onBusy(false), [onBusy]);

  // The title bar names the review. Its Back returns to the amount, not while the payment runs; Back of the result
  // leaves the page.
  // An order waits on the review only while the wallet offers its pair. When wallet-api stops offering it (the swap or
  // its asset list is switched off, so `pairs` names it no longer), the review is taken away and its order is never
  // paid: Confirm would start a payment for a swap the wallet does not offer any more. The same holds when the pair
  // is still offered and no longer the same swap (swapOf): the order was made for the ids its assets had at DFX and
  // with the sign-in of its pair, and DFX pays out to the address of that sign-in. A payment that runs decides for
  // itself, and what it leaves (a result, a kept payment) stays.
  const offered =
    reviewed !== undefined && pairs.some((candidate) => swapOf(candidate) === swapOf(reviewed.pair));
  const review = reviewed !== undefined && (offered || paying) ? reviewed : undefined;
  useEffect(() => {
    if (reviewed !== undefined && review === undefined) setReviewed(undefined);
  }, [reviewed, review]);
  const reviewing = review !== undefined && !sent && !kept;
  const shown = ended !== undefined;
  useEffect(() => {
    pageStep?.report(reviewing ? 'Check the swap' : undefined);
    pageStep?.setBack(shown ? onDone : reviewing && !paying ? () => closeReview() : undefined);
  }, [reviewing, shown, paying]);
  useEffect(
    () => () => {
      pageStep?.report(undefined);
      pageStep?.setBack(undefined);
    },
    [],
  );

  function closeReview(): void {
    setReviewed(undefined);
    setError(undefined);
  }

  function newOffer(): void {
    closeReview();
    quote.retry();
  }

  function settle(result: SwapPayResult, swap: ReviewedSwap): void {
    switch (result.kind) {
      case 'sent':
        setKept(undefined);
        setSent({ ...swap, paymentId: result.paymentId });
        return;
      case 'kept':
      case 'followed':
        // `followed`: the payment stays kept and the result page follows it (above); nothing is paid again.
        setKept(result.kept);
        return;
      case 'expired':
        // Nothing was signed; the review says that the offer has run out and only asks for a new one.
        setKept(undefined);
        setReviewed({ pair: swap.pair, order: swap.order, expired: true });
        return;
      case 'cancelled':
        return;
      case 'failed':
        setKept(undefined);
        setError(translate('screens/home', result.text));
        return;
    }
  }

  async function run(swap: ReviewedSwap, start: () => Promise<SwapPayResult>): Promise<void> {
    if (running.current) return;
    running.current = true;
    setPaying(true);
    setError(undefined);
    try {
      settle(await start(), swap);
    } catch {
      // The client names every outcome it knows. Without one the payment may be on its way: this order is not paid
      // again, the form asks for a new one.
      setKept(undefined);
      newOffer();
      setError(translate('screens/swap', PAYMENT_UNKNOWN));
    } finally {
      running.current = false;
      setPaying(false);
    }
  }

  // A kept payment that waits for Try again follows wallet-api's word about it as well, from the first moment and with
  // every event of the open wallet (its live version): the attempt whose answer was lost may have queued it, and then
  // it goes its way, or ends, without a click. Once wallet-api has it on its way or in a block it is a sent payment
  // (the result page follows it); once it ended unpaid, the page is free again. Until then Try again and the held Back
  // stay. A read that fails is repeated until it is answered, like every read an event announced. While a Try again
  // runs, its own answer decides.
  const live = useLiveVersion();
  const waiting = kept !== undefined && kept.follow === undefined && !paying ? kept : undefined;
  useEffect(() => {
    if (!waiting) return;
    return readUntilAnswered(
      () => client.keptOutcome(waiting),
      (result) => {
        if (result && !running.current) settle(result, waiting);
      },
    );
  }, [client, waiting, live]);

  // A payment on its way that this tab does not know, because the tab was loaded again: the memory of the tab is empty
  // then, and nothing about a payment is stored on the device. wallet-api's list of the account names it, so the page
  // asks there once when it opens (the client keeps it for the session from then on) and follows it like a payment
  // whose answer was lost. A read that fails is repeated until it is answered, like every read of the page. A payment
  // of this page that started meanwhile decides for itself: the client asks the same list before it prepares anything.
  useEffect(() => {
    if (kept) return;
    return readUntilAnswered(
      () => client.restore(pairs),
      (found) => {
        if (found && !running.current) setKept((known) => known ?? found);
      },
    );
  }, [client]);

  if (ended) {
    return <SwapDone sent={ended} client={client} unknown={sent === undefined} onDone={onDone} />;
  }
  if (kept) {
    return <SwapKept kept={kept} busy={paying} onResubmit={() => void run(kept, () => client.resubmit(kept))} />;
  }
  if (review) {
    return (
      <SwapReview
        swap={review}
        busy={paying}
        error={error}
        onSwap={() => void run(review, () => client.pay(review.pair, review.order))}
        onNewOffer={newOffer}
      />
    );
  }
  if (!pair) return <Unavailable />;
  return (
    <SwapForm
      pairs={pairs}
      pair={pair}
      amount={amount}
      quote={quote}
      error={error}
      onChoose={(next) => {
        setError(undefined);
        setChoice(next);
      }}
      onAmount={(typed) => {
        setError(undefined);
        setAmount(swapAmountInput(amount, typed, pair.source.decimals));
      }}
      onReview={(order) => {
        setError(undefined);
        setReviewed({ pair, order });
      }}
      onVerify={onVerify}
      onDone={onDone}
    />
  );
}

function Unavailable(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <p role="alert" className="px-4 pt-4 text-left text-dfxBlue-800" data-testid="wallet-swap-unavailable">
      {translate('screens/swap', 'Swapping in this wallet is not available yet.')}
    </p>
  );
}

const unitOption = (asset: SwapAsset) => ({
  value: asset.id,
  symbol: asset.symbol,
  name: asset.network,
  detail: asset.network,
});

// Step 1: the assets, the amount, what it gives, the exchange rate and its fees.
function SwapForm({
  pairs,
  pair,
  amount,
  quote,
  error,
  onChoose,
  onAmount,
  onReview,
  onVerify,
  onDone,
}: {
  pairs: readonly SwapPair[];
  pair: SwapPair;
  amount: string;
  quote: WalletSwapQuote;
  // Why the last payment sent nothing, after a kept payment was refused for good.
  error?: string;
  onChoose: (choice: { sourceId: string; targetId: string }) => void;
  onAmount: (typed: string) => void;
  onReview: (order: SwapOrder) => void;
  onVerify?: () => void;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const glass = useContext(GlassDesignContext) !== null;
  const { state } = quote;
  const { source, target } = pair;
  const order = state.kind === 'quote' ? state.order : undefined;
  const expired = useOrderExpired(order);
  const loading = state.kind === 'loading';
  const b = (text: string, values?: Record<string, string | number>) => translate('screens/buy', text, values);
  const w = (text: string, values?: Record<string, string | number>) => translate('screens/swap', text, values);

  // Only the order of exactly the pair and the amount shown now is reviewed.
  const matches = order !== undefined && order.amount === swapAmount(amount, source.decimals) && isOrderOf(order, pair);
  const reviewable = matches && !expired ? order : undefined;

  let side: ReactNode;
  let primary: { label: string; onClick?: () => void } = {
    label: translate('screens/sell', 'Continue to review'),
    onClick: reviewable && (() => onReview(reviewable)),
  };
  const wall = (text: string, action?: { label: string; onClick: () => void }) => (
    <TradeNotice action={action} testId="wallet-swap-wall">
      <span>{text}</span>
    </TradeNotice>
  );
  if (state.kind === 'verification') {
    side = wall(
      w(SWAP_VERIFICATION_TEXTS[state.needs]),
      onVerify && {
        label: translate('screens/kyc', QUOTE_ERROR_ACTION_LABELS[state.needs]),
        onClick: onVerify,
      },
    );
  } else if (state.kind === 'limit') {
    side = wall(w(SWAP_LIMIT_TEXT));
  } else if (state.kind === 'restricted') {
    side = wall(w(SWAP_RESTRICTED_TEXT));
  } else if (state.kind === 'otherAccount') {
    side = wall(w(SWAP_OTHER_ACCOUNT_TEXT));
  } else if (state.kind === 'signedOut') {
    side = (
      <TradeNotice tone="danger" testId="wallet-swap-signed-out">
        <span>{translate('general/errors', 'Your login has expired. Please sign in again.')}</span>
      </TradeNotice>
    );
    primary = { label: translate('screens/home', 'Back to wallet'), onClick: onDone };
  } else if (state.kind === 'fault') {
    const { scope, text } = SWAP_FAULT_TEXTS[state.fault];
    side = (
      <TradeNotice
        tone="danger"
        title={state.fault === 'unreachable' ? translate('screens/home', 'DFX could not be reached') : undefined}
        testId="wallet-swap-fault"
      >
        <span>{translate(scope, text)}</span>
      </TradeNotice>
    );
    primary = { label: translate('screens/home', 'Try again'), onClick: quote.retry };
  } else if (expired) {
    side = (
      <TradeNotice tone="danger" testId="wallet-swap-expired">
        <span>{w(OFFER_EXPIRED)}</span>
      </TradeNotice>
    );
    primary = { label: b('New offer'), onClick: quote.retry };
  } else {
    // Nothing says an offer is loading while none is asked for.
    const other = quote.overBalance || state.kind === 'amount';
    side = (
      <RateDisclosure
        texts={{ key: translate('screens/payment', 'Exchange rate'), details: translate('screens/payment', 'Details') }}
        quote={order && swapRateQuote(order, pair, translate)}
        loading={glass && loading}
        pending={{
          title: loading
            ? b('Loading offer')
            : other
              ? translate('screens/home', 'Enter another amount')
              : b('Enter an amount'),
          details: translate('screens/payment', 'Fees are shown as soon as an offer is available.'),
        }}
        testId="wallet-swap-rate"
      />
    );
  }

  const fault = quote.overBalance
    ? translate('screens/sell', 'More than your balance of {{amount}} {{asset}}', {
        amount: Utils.formatAmountCrypto(quote.balance as number),
        asset: source.symbol,
      })
    : state.kind === 'amount'
      ? b(
          state.bound === 'low' ? 'Minimum amount: {{amount}} {{currency}}' : 'Maximum amount: {{amount}} {{currency}}',
          { amount: Utils.formatAmountCrypto(state.limit), currency: source.symbol },
        )
      : undefined;
  const available =
    quote.balance === undefined
      ? undefined
      : translate('screens/sell', 'Available {{amount}} {{asset}}', {
          amount: Utils.formatAmountCrypto(quote.balance),
          asset: source.symbol,
        });
  const changeLabel = (option: { name: string }) => b('{{name}}, change', { name: option.name });

  return (
    <FitScreen
      testId="wallet-swap-form"
      main={
        <>
          <AmountCard label={w('You swap')} labelId="wallet-swap-source" testId="wallet-swap-source">
            <div className="wtk-amount-row">
              <input
                className="wtk-amount"
                data-fit-text
                inputMode="decimal"
                autoComplete="off"
                aria-label={w('You swap')}
                aria-describedby="wallet-swap-amount-line"
                aria-invalid={fault !== undefined || undefined}
                placeholder="0"
                value={amount}
                onChange={(event) => onAmount(event.target.value)}
              />
              <TradeUnit
                options={sourcesOf(pairs).map(unitOption)}
                value={source.id}
                onChange={(sourceId) => onChoose({ sourceId, targetId: target.id })}
                menuLabel={b('Choose an asset')}
                changeLabel={changeLabel}
              />
            </div>
            <p
              id="wallet-swap-amount-line"
              className={`${fault ? 'wtk-danger-line' : 'wsf-hint-line'} wsf-amount-line`}
              role={fault ? 'alert' : undefined}
              data-testid="wallet-swap-amount-line"
            >
              {fault ?? [source.network, available].filter(Boolean).join(' · ')}
              {!fault && glass && quote.balanceLoading ? <Placeholder width="12ch" /> : null}
            </p>
          </AmountCard>
          <CardArrow />
          <AmountCard label={b('You get about')} labelId="wallet-swap-target" testId="wallet-swap-target">
            <div className="wtk-amount-row">
              <output
                className={`wtk-amount${order ? '' : ' wtk-amount-empty'}`}
                data-fit-text
                aria-live="polite"
                data-testid="wallet-swap-received"
              >
                {order ? cryptoAmount(order.estimatedAmount) : glass && loading ? <Placeholder width="6ch" /> : '0'}
              </output>
              <TradeUnit
                options={targetsOf(pairs, source.id).map(unitOption)}
                value={target.id}
                onChange={(targetId) => onChoose({ sourceId: source.id, targetId })}
                menuLabel={b('Choose an asset')}
                changeLabel={changeLabel}
              />
            </div>
            <p className="wsf-hint-line" data-testid="wallet-swap-target-network">
              {target.network}
            </p>
          </AmountCard>
        </>
      }
      side={
        <>
          {error ? (
            <TradeNotice tone="danger" testId="wallet-swap-send-error">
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
          disabled={!primary.onClick}
          aria-busy={loading || undefined}
          onClick={primary.onClick}
          data-testid="wallet-swap-primary"
        >
          {primary.label}
        </button>
      }
    />
  );
}

// Step 2: what the swap sends, what it gives and every fee, then the payment from the wallet.
function SwapReview({
  swap: { pair, order, expired: foundExpired = false },
  busy,
  error,
  onSwap,
  onNewOffer,
}: {
  swap: ReviewedSwap;
  busy: boolean;
  error?: string;
  onSwap: () => void;
  onNewOffer: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  // While the payment runs its own checks decide (before the confirmation and again directly before the signature,
  // payBitcoinSwap): the page does not take the review away under it.
  const ranOut = useOrderExpired(order);
  const expired = foundExpired || (ranOut && !busy);
  const s = (text: string, values?: Record<string, string | number>) => translate('screens/sell', text, values);
  const w = (text: string) => translate('screens/swap', text);
  const fees = swapFeeRows(order, pair);
  // An e-mail account confirms with its password, never with a passkey (CONTRIBUTING.md, e-mail and password account).
  const emailAccount = getOpenPasskey()?.email !== undefined;
  const notice = expired ? w(OFFER_EXPIRED) : error;

  const row = (key: string, label: string, value: ReactNode, sub: ReactNode) => (
    <div className="wtk-list-row" key={key} data-testid={`wallet-swap-${key}`}>
      <div className="wtk-list-text">
        <dt>{label}</dt>
        <dd>
          {value}
          {sub ? <span className="wsf-list-sub">{sub}</span> : null}
        </dd>
      </div>
    </div>
  );

  return (
    <FitScreen
      testId="wallet-swap-review"
      main={
        <>
          <dl className="wtk-list">
            {row(
              'send',
              s('You send to DFX'),
              swapAmountText(order.amount, pair.source, pair),
              `${pair.source.network}, ${s('from this wallet')}`,
            )}
            {row(
              'receive',
              translate('screens/buy', 'You get about'),
              swapAmountText(order.estimatedAmount, pair.target, pair),
              `${pair.target.network}, ${w('into this wallet')}`,
            )}
            {row('rate', translate('screens/payment', 'Exchange rate'), swapRateText(order, pair), undefined)}
            {fees
              .filter((fee) => fee.total)
              .map((fee) =>
                row(
                  'fees',
                  translate('screens/payment', fee.label),
                  fee.value,
                  fees
                    .filter((part) => !part.total)
                    .map((part) => `${translate('screens/payment', part.label)} ${part.value}`)
                    .join(' · '),
                ),
              )}
            {/* The fee of the wallet's own payment to DFX is not among them: the wallet pays it on top. */}
            {row('network', s('Network fee of your wallet'), s('Set when sending'), s('paid by your wallet'))}
          </dl>
          <p className="wtk-micro wsf-left">
            {s('The effective rate is set when DFX has received the {{asset}}.', { asset: pair.source.symbol })}
          </p>
        </>
      }
      side={
        notice ? (
          <TradeNotice tone="danger" testId="wallet-swap-review-notice">
            <span>{notice}</span>
          </TradeNotice>
        ) : null
      }
      actions={
        <>
          <p className="wtk-micro">
            {s(
              emailAccount
                ? 'Confirm with your password. Your {{asset}} is sent to DFX at once.'
                : 'Confirm with your passkey. Your {{asset}} is sent to DFX at once.',
              { asset: pair.source.symbol },
            )}
          </p>
          <button
            type="button"
            className="wtk-primary"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={expired ? onNewOffer : onSwap}
            data-testid="wallet-swap-confirm"
          >
            {expired ? translate('screens/buy', 'New offer') : w('Swap now')}
          </button>
        </>
      }
    />
  );
}

// A signed payment whose submit failed: only its order and Try again, which submits exactly it again.
function SwapKept({ kept, busy, onResubmit }: { kept: KeptSwap; busy: boolean; onResubmit: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  const { order, pair } = kept;
  return (
    <FitScreen
      testId="wallet-swap-kept"
      main={<TradeNotice tone="danger" title={translate('screens/home', kept.text)} />}
      side={
        <dl className="wtk-list">
          <div className="wtk-list-row">
            <div className="wtk-list-text">
              <dt>{translate('screens/sell', 'You send to DFX')}</dt>
              <dd>
                {swapAmountText(order.amount, pair.source, pair)} →{' '}
                {swapAmountText(order.estimatedAmount, pair.target, pair)}
              </dd>
            </div>
          </div>
        </dl>
      }
      actions={
        <button
          type="button"
          className="wtk-primary"
          disabled={busy}
          onClick={onResubmit}
          data-testid="wallet-swap-resubmit"
        >
          {translate('screens/home', 'Try again')}
        </button>
      }
    />
  );
}

// The result: the state of the payment to DFX as wallet-api names it. What DFX does with it (also a return) shows the
// swap's one entry in the wallet's history.
function SwapDone({
  sent: { pair, order, paymentId },
  client,
  unknown: followed,
  onDone,
}: {
  sent: ReviewedSwap & { paymentId: string };
  client: SwapClient;
  // The payment is followed after a lost answer: until wallet-api names its state, nobody knows whether it went out.
  unknown: boolean;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const [status, setStatus] = useState<SwapPaymentStatus>();
  const w = (text: string, values?: Record<string, string | number>) => translate('screens/swap', text, values);

  // The state follows the open wallet's live version (passkey-live.ts): wallet-api's event of the outgoing payment (the
  // network refused it, it was replaced or confirmed) and every `ready` of the event stream, also after a reconnect,
  // read it again. So a payment that is refused after this page said "Sent to DFX" no longer stays shown as sent.
  // A read that fails (no connection, wallet-api did not answer) says nothing about the payment, and the event that
  // announced the change is not sent a second time: the read is repeated until wallet-api answers it (readUntilAnswered:
  // after 1 s, then doubled up to 30 s), or until the next event or the end of the page takes over. That timer only
  // delivers a read that was announced; the news themselves come with the events. An answer that names no state of
  // such a payment is an answer: the page keeps the state it last knew.
  // A state that changed with a version only the safety poll raised is an event the stream lost, and is logged as
  // that (noteLiveChange).
  const live = useLiveVersion();
  const known = useRef<SwapPaymentStatus | undefined>(undefined);
  useEffect(
    () =>
      readUntilAnswered(
        () => client.paymentStatus(pair, paymentId),
        (answer) => {
          if (answer === undefined) return;
          if (known.current !== undefined && known.current !== answer) {
            noteLiveChange(live, 'the state of the payment of a swap');
          }
          known.current = answer;
          setStatus(answer);
        },
      ),
    [client, pair, paymentId, live],
  );

  // Only a payment wallet-api names as ended unpaid "did not go out" (SwapPaymentStatus): that sentence invites a
  // second swap. A state that does not say whether DFX is paid, and a followed payment wallet-api has named no state
  // of yet, promise nothing and point to the history.
  const notSent = status === 'notSent';
  const unknown = status === 'unknown' || (followed && status === undefined);
  const out = !notSent && !unknown;
  return (
    <FitScreen
      testId="wallet-swap-done"
      main={
        <div className="wtk-done" role="status">
          {out ? (
            <div className="wtk-done-check">
              <CheckIcon size={24} strokeWidth={2.4} />
            </div>
          ) : null}
          <h2 className="wtk-done-title" data-testid="wallet-swap-done-title">
            {unknown
              ? translate('screens/home', PAYMENT_MAY_BE_OUT)
              : w(notSent ? 'The payment to DFX did not go out' : 'Sent to DFX')}
          </h2>
          {unknown ? (
            <p className="wtk-done-text" data-testid="wallet-swap-done-unknown">
              {w(PAYMENT_UNKNOWN)}
            </p>
          ) : null}
          {!out ? null : (
            <>
              {/* With the network beside the symbol the line is longer than an amount of buy or sell: where it is still
                  too long at the smallest size (a phone held across, two columns), it breaks instead of being cut off. */}
              <div className="wtk-done-amount" data-fit-text data-fit-wrap>
                ≈ {swapAmountText(order.estimatedAmount, pair.target, pair)}
              </div>
              <p className="wtk-done-text">
                {w(
                  'As soon as your {{amount}} have arrived at DFX, the swap is carried out and the {{asset}} come into this wallet. The history shows its progress.',
                  { amount: swapAmountText(order.amount, pair.source, pair), asset: pair.target.symbol },
                )}
              </p>
            </>
          )}
        </div>
      }
      actions={
        <button type="button" className="wtk-primary" onClick={onDone} data-testid="wallet-swap-to-wallet">
          {translate('screens/buy', 'To the wallet')}
        </button>
      }
    />
  );
}
