import { Blockchain, Buy, Fiat, TransactionError, TransactionType, useUserContext, Utils } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { Fragment, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import QRCode from 'react-qr-code';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useClipboard } from '../../../hooks/clipboard.hook';
import { useKycHelper } from '../../../hooks/kyc-helper.hook';
import {
  getOfferableCollectionIban,
  personalIbanMismatchSentence,
  toCollectionIbanGiroCode,
} from '../../../util/personal-iban';
import { isProvisionalApproval } from '../../../util/provisional-approval';
import { applyIbanSwitchTarget, ibanSwitchLabelKey, nextIbanSwitchTarget } from '../../payment/payment-info-buy';
import {
  QUOTE_ERROR_ACTION_LABELS,
  quoteErrorAction,
  useQuoteErrorActions,
  useQuoteErrorText,
} from '../../quote-error-hint';
import { useSendPageStep } from '../wallet/passkey-wallet-page';
import { FitScreen } from '../wallet-trade-kit/fit-screen';
import { RateDisclosure } from '../wallet-trade-kit/rate-disclosure';
import { CheckIcon, CopyIcon, SwapIcon } from '../wallet-trade-kit/trade-icons';
import {
  AmountCard,
  CardArrow,
  Segment,
  TradeNotice,
  TradeUnit,
  type UnitOption,
} from '../wallet-trade-kit/trade-parts';
import { useWalletBuyQuote, type WalletBuyQuote } from './use-wallet-buy-quote';
import { BUY_UNAVAILABLE, cryptoAmount, fiatAmount, rateQuote } from './wallet-buy-texts';

// Up to this many currencies the buy offers them as a segment under the amount; more open as a menu at the unit.
const SEGMENT_CURRENCIES = 3;
// How long a copy button shows its tick.
export const COPIED_MS = 1400;

type Step = 'form' | 'pay' | 'done';

export interface WalletBuyFlowProps {
  // The wallet's chain: the buy offers its assets and pays out to the wallet's own DFX login address on it.
  blockchain: Blockchain;
  // Back into the wallet.
  onDone: () => void;
  // The confirmation runs: the wallet page holds its Back.
  onBusy: (busy: boolean) => void;
}

// The passkey wallet's own bank purchase on /wallet/buy (switch walletBuyFlow): the amount (step 1), the bank transfer
// (step 2) and the confirmation. It runs on the DFX API like the app's buy form (the buy exception of the wallet client
// rule) and never scrolls (FitScreen).
export default function WalletBuyFlow({ blockchain, onDone, onBusy }: WalletBuyFlowProps): JSX.Element {
  const quote = useWalletBuyQuote(blockchain);
  const [step, setStep] = useState<Step>('form');
  const [paid, setPaid] = useState<Buy>();
  const pageStep = useSendPageStep();

  // The title bar names the step; Back of the transfer returns to the amount, Back of the others leaves the page.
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

  if (!quote.assetsLoaded || !quote.currency) {
    return (
      <div className="wtk-loading" data-testid="wallet-buy-loading">
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      </div>
    );
  }
  if (quote.assets.length === 0) return <Unavailable />;

  if (step === 'done' && paid) return <BuyDone buy={paid} onDone={onDone} />;
  if (step === 'pay' && paid) {
    return (
      <BuyTransfer
        quote={quote}
        buy={paid}
        onBack={() => setStep('form')}
        onConfirmed={() => setStep('done')}
        onBusy={onBusy}
      />
    );
  }
  return (
    <BuyForm
      quote={quote}
      onDone={onDone}
      onContinue={(buy) => {
        setPaid(buy);
        setStep('pay');
      }}
    />
  );
}

function Unavailable(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <p role="alert" className="px-4 pt-4 text-left text-dfxBlue-800" data-testid="wallet-trade-unavailable">
      {translate('screens/buy', BUY_UNAVAILABLE)}
    </p>
  );
}

// Step 1: the amount, what it buys, the exchange rate and its fees.
function BuyForm({
  quote,
  onContinue,
  onDone,
}: {
  quote: WalletBuyQuote;
  onContinue: (buy: Buy) => void;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const { isComplete } = useKycHelper();
  const errorText = useQuoteErrorText(TransactionType.BUY);
  const runAction = useQuoteErrorActions();
  const { state, asset } = quote;
  // The flow shows the form only once the currencies are there (WalletBuyFlow).
  const currencyName = (quote.currency as Fiat).name;
  const t = (text: string, values?: Record<string, string | number>) => translate('screens/buy', text, values);

  const assetOptions: UnitOption[] = quote.assets.map((item) => ({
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

  const buy = state.kind === 'quote' || state.kind === 'amount' ? state.buy : undefined;
  const received =
    state.kind === 'quote'
      ? state.buy.estimatedAmount
      : state.kind === 'kyc' && state.estimate
        ? state.estimate.estimatedAmount
        : undefined;
  const ready = state.kind === 'quote' && state.final && !quote.needsPersonalIbanAcknowledgement;

  let side: ReactNode;
  let primary: { label: string; onClick?: () => void; disabled?: boolean } = {
    label: t('Continue to transfer'),
    onClick: ready ? () => onContinue(state.buy) : undefined,
    disabled: !ready,
  };

  if (state.kind === 'kyc') {
    const action = quoteErrorAction(state.error, isComplete);
    const hint = state.message !== undefined ? translate('screens/payment', state.message) : errorText(state.error);
    side = (
      <TradeNotice title={action === 'kyc' ? t('Verify identity') : undefined} testId="wallet-buy-kyc">
        {hint ? <span>{hint}</span> : null}
      </TradeNotice>
    );
    if (action !== 'none') {
      primary = {
        label: action === 'kyc' ? t('Verify identity') : translate('screens/kyc', QUOTE_ERROR_ACTION_LABELS[action]),
        onClick: () => runAction(action),
      };
    }
  } else if (state.kind === 'error') {
    const { unreachable } = state;
    side = (
      <TradeNotice
        tone="danger"
        title={unreachable ? translate('screens/home', 'DFX could not be reached') : undefined}
        action={
          state.providerUnavailable
            ? { label: translate('screens/payment', 'Show available IBAN'), onClick: quote.showAvailableIban }
            : undefined
        }
        testId="wallet-buy-error"
      >
        <span>
          {unreachable
            ? translate('screens/home', 'Your wallet is fine. Try again in a moment.')
            : translate('screens/payment', state.message, { currencies: quote.frickCurrencies.join(', ') })}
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
    primary = { label: translate('screens/home', 'Back to wallet'), onClick: onDone };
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
  } else if (state.kind === 'quote' && quote.needsPersonalIbanAcknowledgement) {
    side = (
      <TradeNotice
        action={{
          label: translate('screens/payment', 'Continue without personal IBAN'),
          onClick: quote.continueWithoutPersonalIban,
        }}
        testId="wallet-buy-personal-iban"
      >
        <span>
          {quote.personalIbanVerificationFailed
            ? translate(
                'screens/payment',
                'The personal IBAN response could not be verified for this offer. You can continue with the standard payment details, or cancel.',
              )
            : translate('screens/payment', personalIbanMismatchSentence(quote.activeFiatNames), {
                currencies: quote.frickCurrencies.join(', '),
              })}
        </span>
      </TradeNotice>
    );
  } else {
    side = (
      <RateDisclosure
        texts={{ key: translate('screens/payment', 'Exchange rate'), details: translate('screens/payment', 'Details') }}
        quote={buy ? rateQuote(buy, translate) : undefined}
        pending={{
          title: t('Loading offer'),
          subtitle: t('The fees follow with the offer'),
          details: translate('screens/payment', 'Fees are shown as soon as an offer is available.'),
        }}
        testId="wallet-buy-rate"
      />
    );
  }

  const limitLine =
    state.kind === 'amount'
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
      : undefined;

  return (
    <FitScreen
      testId="wallet-buy-form"
      main={
        <>
          <AmountCard label={t('You spend')} labelId="wallet-buy-spend" testId="wallet-buy-spend">
            <div className="wtk-amount-row">
              <input
                className="wtk-amount"
                data-fit-text
                inputMode="decimal"
                autoComplete="off"
                aria-label={t('You spend')}
                placeholder="0"
                value={quote.amount}
                onChange={(event) => quote.setAmount(decimalInput(event.target.value))}
              />
              <TradeUnit
                options={currencyOptions}
                value={currencyName}
                onChange={segmentCurrencies ? undefined : quote.setCurrency}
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
                value={currencyName}
                onChange={quote.setCurrency}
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
                {received === undefined ? '0' : cryptoAmount(received)}
              </output>
              <TradeUnit
                options={assetOptions}
                value={asset?.uniqueName ?? ''}
                onChange={quote.setAsset}
                menuLabel={t('Choose an asset')}
                changeLabel={(option) => t('{{name}}, change', { name: option.name })}
              />
            </div>
          </AmountCard>
        </>
      }
      side={side}
      actions={
        <>
          <button
            type="button"
            className="wtk-primary"
            disabled={primary.disabled}
            onClick={primary.onClick}
            data-testid="wallet-buy-primary"
          >
            {primary.label}
          </button>
          <p className="wtk-micro wtk-optional">
            {t('Not binding yet. In the next step you will see the bank details.')}
          </p>
        </>
      }
    />
  );
}

// A typed amount as the quote reads it: digits with one decimal point (a comma counts as one).
export function decimalInput(value: string): string {
  const normalized = value.replace(/,/g, '.').replace(/[^\d.]/g, '');
  const [whole, ...fractions] = normalized.split('.');
  return fractions.length ? `${whole}.${fractions.join('')}` : whole;
}

// Step 2: the bank transfer with the details of the quote, as text or as the payment QR code.
function BuyTransfer({
  quote,
  buy,
  onBack,
  onConfirmed,
  onBusy,
}: {
  quote: WalletBuyQuote;
  buy: Buy;
  onBack: () => void;
  onConfirmed: () => void;
  onBusy: (busy: boolean) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const { user } = useUserContext();
  const { copy } = useClipboard();
  const [tab, setTab] = useState<'text' | 'qr'>('text');
  const [copied, setCopied] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [showCollectionIban, setShowCollectionIban] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>();
  const t = (text: string, values?: Record<string, string | number>) => translate('screens/buy', text, values);
  const p = (text: string, values?: Record<string, string | number>) => translate('screens/payment', text, values);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const provisional = isProvisionalApproval(buy);
  const collectionIban = getOfferableCollectionIban(buy);
  const shownIban = showCollectionIban && collectionIban !== undefined ? collectionIban : buy.iban;
  const ibanSwitch = nextIbanSwitchTarget(
    collectionIban,
    showCollectionIban,
    quote.providerSwitchTarget === undefined
      ? undefined
      : { target: quote.providerSwitchTarget, onSwitch: quote.switchProvider },
  );
  const qrValue =
    buy.paymentRequest && showCollectionIban && collectionIban !== undefined
      ? toCollectionIbanGiroCode(buy.paymentRequest, buy.iban, buy.remittanceInfo, buy.amount, buy.currency?.name)
      : buy.paymentRequest;

  function onCopy(key: string, value: string | number): void {
    copy(String(value));
    setCopied(key);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(undefined), COPIED_MS);
  }

  async function onTransferred(): Promise<void> {
    setConfirming(true);
    onBusy(true);
    const result = await quote.confirm(buy);
    onBusy(false);
    setConfirming(false);
    if (result === 'confirmed') onConfirmed();
  }

  const row = (
    key: string,
    label: string,
    value: ReactNode,
    copyValue?: string | number,
    options: { mono?: boolean; highlight?: boolean; extra?: ReactNode } = {},
  ) => (
    <div className={`wtk-list-row${options.highlight ? ' wtk-key' : ''}`} key={key} data-testid={`wallet-buy-${key}`}>
      <div className="wtk-list-text">
        <dt>{label}</dt>
        <dd className={options.mono ? 'wtk-mono' : undefined}>{value}</dd>
      </div>
      {options.extra}
      {copyValue !== undefined ? (
        <button
          type="button"
          className="wtk-copy"
          aria-label={`${label}: ${translate('general/actions', copied === key ? 'Copied' : 'Copy')}`}
          data-copied={copied === key || undefined}
          onClick={() => onCopy(key, copyValue)}
        >
          {copied === key ? <CheckIcon /> : <CopyIcon />}
        </button>
      ) : null}
    </div>
  );

  const ibanSwitchLabel = ibanSwitch ? p(ibanSwitchLabelKey(ibanSwitch)) : undefined;
  const list = (
    <dl className="wtk-list" data-testid="wallet-buy-details">
      {row('amount', p('Amount in {{currency}}', { currency: buy.currency.name }), fiatAmount(buy.amount), buy.amount)}
      {buy.remittanceInfo
        ? row('remittance', p('Remittance info'), buy.remittanceInfo, buy.remittanceInfo, {
            mono: true,
            highlight: true,
          })
        : null}
      {row('iban', p('IBAN'), shownIban ? <IbanText iban={shownIban} /> : '', shownIban, {
        mono: true,
        extra:
          ibanSwitch && ibanSwitchLabel ? (
            <button
              type="button"
              className="wtk-copy"
              aria-label={ibanSwitchLabel}
              title={ibanSwitchLabel}
              onClick={() => applyIbanSwitchTarget(ibanSwitch, setShowCollectionIban)}
            >
              <SwapIcon />
            </button>
          ) : undefined,
      })}
      {row('bic', p('BIC'), buy.bic, buy.bic, { mono: true })}
      {quote.showBank && buy.bank ? row('bank', p('Bank'), buy.bank, buy.bank) : null}
      {row(
        'recipient',
        p('Recipient'),
        <>
          {buy.name}
          <span className="wtk-list-sub">
            {[`${buy.street} ${buy.number}`.trim(), `${buy.zip} ${buy.city}`.trim(), buy.country]
              .filter(Boolean)
              .join(', ')}
          </span>
        </>,
        buy.name,
      )}
    </dl>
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
  if (user && user.kyc.level < 30) {
    hints.push({
      key: 'sanction',
      text: translate(
        'screens/kyc',
        'Note: Your account is not verified. Your transaction will only be processed if you do not have the same name as a sanctioned or politically exposed person.',
      ),
    });
  }
  if (quote.frickFallbackHint) {
    hints.push({
      key: 'frick-fallback',
      text: p('Your new Bank Frick IBAN requires KYC level 50 - we are showing your existing IBAN instead.'),
    });
  }
  if (quote.personalIbanMismatch) {
    hints.push({
      key: 'mismatch',
      text: p(personalIbanMismatchSentence(quote.activeFiatNames), { currencies: quote.frickCurrencies.join(', ') }),
    });
  }

  return (
    <FitScreen
      testId="wallet-buy-transfer"
      qr={tab === 'qr'}
      main={
        <>
          <div className="wtk-summary wtk-dense-hidden" data-testid="wallet-buy-summary">
            <span className="wtk-summary-amount" data-fit-text>
              {fiatAmount(buy.amount)} {buy.currency.name}
            </span>
            <span className="wtk-summary-sub">
              {t('for ≈ {{amount}} {{asset}}', { amount: cryptoAmount(buy.estimatedAmount), asset: buy.asset.name })}
            </span>
          </div>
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
          {tab === 'qr' && qrValue ? (
            <div className="wtk-qr" data-testid="wallet-buy-qr">
              <div className="wtk-qr-square">
                <QRCode value={qrValue} fgColor="#072440" bgColor="#ffffff" />
              </div>
            </div>
          ) : (
            list
          )}
        </>
      }
      side={
        <>
          <TradeNotice testId="wallet-buy-instruction">
            {buy.remittanceInfo ? (
              <span>
                <span className="wtk-long">{t('Transfer the amount with these details via your bank.')} </span>
                <strong>{t('The remittance info is important!')}</strong>
              </span>
            ) : (
              <span>
                {t(
                  'Please transfer the purchase amount using this information via your banking application. This IBAN is unique to this asset, no remittance info is required.',
                )}
              </span>
            )}
            {hints.map((hint) => (
              <span key={hint.key} className="wtk-notice-hint" data-testid={`wallet-buy-${hint.key}`}>
                {hint.text}
              </span>
            ))}
          </TradeNotice>
          {quote.confirmError ? (
            <TradeNotice tone="danger" testId="wallet-buy-confirm-error">
              <span>{quote.confirmError}</span>
            </TradeNotice>
          ) : null}
        </>
      }
      actions={
        <>
          {provisional ? null : (
            <>
              <p className="wtk-micro">{t('This confirms your purchase as binding.')}</p>
              <button
                type="button"
                className="wtk-primary"
                disabled={confirming}
                onClick={() => void onTransferred()}
                data-testid="wallet-buy-transferred"
              >
                {t('I have transferred')}
              </button>
            </>
          )}
          <button type="button" className="wtk-quiet wtk-optional" onClick={onBack}>
            {translate('general/actions', 'Back')}
          </button>
        </>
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

// The confirmation: the order waits for the payment.
function BuyDone({ buy, onDone }: { buy: Buy; onDone: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (text: string, values?: Record<string, string | number>) => translate('screens/buy', text, values);
  return (
    <FitScreen
      testId="wallet-buy-done"
      main={
        <div className="wtk-done" role="status">
          <div className="wtk-done-check">
            <CheckIcon size={24} strokeWidth={2.4} />
          </div>
          <h2 className="wtk-done-title">{t('Purchase confirmed')}</h2>
          <div className="wtk-done-amount" data-fit-text>
            ≈ {cryptoAmount(buy.estimatedAmount)} {buy.asset.name}
          </div>
          <span className="wtk-status">
            <i className="wtk-status-dot" aria-hidden="true" />
            {t('Waiting for the payment')}
          </span>
          <p className="wtk-done-text">
            {t(
              'As soon as your {{amount}} {{currency}} arrive at DFX, the {{asset}} come into this wallet. We will keep you informed about the progress by email.',
              {
                amount: fiatAmount(buy.amount),
                currency: buy.currency.name,
                asset: buy.asset.description || buy.asset.name,
              },
            )}
          </p>
        </div>
      }
      actions={
        <button type="button" className="wtk-primary" onClick={onDone} data-testid="wallet-buy-to-wallet">
          {t('To the wallet')}
        </button>
      }
    />
  );
}
