import {
  Asset,
  Sell,
  useAssetContext,
  useAuthContext,
  useBankAccountContext,
  useSessionContext,
} from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { type JSX, useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorHint } from '../components/error-hint';
import { passkeyErrorText } from '../components/home/wallet/passkey-error-text';
import { saleOutgoingTitle } from '../components/home/wallet/passkey-outgoing';
import { resubmitSellPayment } from '../components/home/wallet/passkey-payment';
import { useSubmittedPayment } from '../components/home/wallet/passkey-payment-status';
import { formatMoney } from '../components/home/wallet/passkey-price';
import { SALE_NOT_FINAL } from '../components/home/wallet/passkey-sale';
import {
  dropKeptSellPayment,
  getOpenPasskey,
  keepSellPayment,
  keptSellPayment,
} from '../components/home/wallet/passkey-session';
import {
  endedNote,
  keptPaymentTxid,
  PAYMENT_NOT_FINAL_HINT,
  PAYMENT_RESUBMIT_HINT,
  paymentAlreadyOut,
  paymentFailure,
  paymentRefusal,
  prepareEnded,
  sentNotFinal,
  submitFailureCode,
} from '../components/home/wallet/passkey-submit';
import { useSettingsContext } from '../contexts/settings.context';
import { useWalletContext, WalletType } from '../contexts/wallet.context';
import {
  FIAT_BALANCE_CURRENCIES,
  FiatBalanceCurrency,
  FiatBalanceDeposit,
  FiatBalanceOrder,
  FiatBalanceSell,
  newIdempotencyKey,
  useFiatBalance,
} from '../hooks/fiat-balance.hook';
import { useLayoutOptions } from '../hooks/layout-config.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { preparedAgainText, useReviewedPayment } from '../hooks/reviewed-payment.hook';
import { useTxHelper } from '../hooks/tx-helper.hook';
import { mapWalletErrorMessage, PENDING_WALLET_REQUEST_HINT } from '../util/pending-wallet-request';
import { compareSale, SALE_QUOTE_CHANGED, salePrepareEnded, shownSale } from '../util/sell-failure';

// The DFX order pages of the EUR and CHF balances (/wallet/fiat-balance?action=…&currency=…). The passkey wallet shows
// the balances from wallet-api and opens this page after the DFX login. Each action is one order on the DFX API; the API
// decides whether it is allowed (KYC, limits, the available balance, the verified own bank account) and answers with a
// code, which this page only shows.

const SCREEN = 'screens/fiat-balance';

export type FiatOrderAction = 'deposit' | 'buy' | 'sell' | 'payout';

const ACTIONS: FiatOrderAction[] = ['deposit', 'buy', 'sell', 'payout'];

const TITLES: Record<FiatOrderAction, string> = {
  deposit: 'Deposit to your balance',
  buy: 'Buy from your balance',
  sell: 'Sell into your balance',
  payout: 'Pay out to your bank account',
};

export const KYC_REQUIRED = 'KYC_REQUIRED';

// The error codes of the DFX API fiat balance routes, each with the text this page shows for it.
const ERROR_TEXTS: Record<string, string> = {
  CURRENCY_UNSUPPORTED: 'This currency is not supported.',
  AMOUNT_TOO_LOW: 'The amount is too low.',
  LIMIT_EXCEEDED: 'The amount is above your limit.',
  ASSET_UNSUPPORTED: 'This asset is not supported.',
  [KYC_REQUIRED]: 'Please complete your verification first.',
  BANK_ACCOUNT_NOT_VERIFIED: 'This bank account is not verified yet.',
  INSUFFICIENT_BALANCE: 'Your available balance is too low for this amount.',
  // The page sends a valid key and one request per key (useOrderKey), so the API's two key refusals mean a fault, not
  // something the customer can change.
  IDEMPOTENCY_KEY_INVALID: 'Something went wrong. Please try again.',
  IDEMPOTENCY_KEY_REUSED: 'Something went wrong. Please try again.',
};

// A refused sale (`isValid: false`) names a quote error of the DFX API (`QuoteError`, `AmountTooLow`, …), not one of the
// codes above. Those with the same meaning as one of them show its text; every other quote error shows the page's text
// for a sale that cannot be placed.
const QUOTE_ERROR_CODES: Record<string, string> = {
  AmountTooLow: 'AMOUNT_TOO_LOW',
  LimitExceeded: 'LIMIT_EXCEEDED',
  AssetUnsupported: 'ASSET_UNSUPPORTED',
  CurrencyUnsupported: 'CURRENCY_UNSUPPORTED',
  KycRequired: KYC_REQUIRED,
  KycDataRequired: KYC_REQUIRED,
};

export function sellRefusalCode(quoteError: string | undefined): string | undefined {
  return quoteError !== undefined && Object.hasOwn(QUOTE_ERROR_CODES, quoteError)
    ? QUOTE_ERROR_CODES[quoteError]
    : undefined;
}

const UNKNOWN_ERROR = 'Something went wrong. Please try again.';

export function parseFiatAction(value: string | null): FiatOrderAction | undefined {
  return ACTIONS.find((action) => action === value);
}

export function parseFiatCurrency(value: string | null): FiatBalanceCurrency | undefined {
  return FIAT_BALANCE_CURRENCIES.find((currency) => currency === value);
}

// The code of a failed DFX API call, read from the ApiException (or a plain { code } object).
export function fiatErrorCode(caught: unknown): string | undefined {
  const code = (caught as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The group and the decimal separator of the locale, as the page shows its amounts (formatMoney). A space-like group
// separator (fr: a narrow no-break space) stands for every kind of space the customer may type.
export function numberSeparators(locale: string): { group: string; decimal: string } {
  const parts: Record<string, string> = Object.fromEntries(
    new Intl.NumberFormat(locale).formatToParts(1234567.5).map((part) => [part.type, part.value]),
  );
  return { group: /^\s$/.test(parts.group) ? ' ' : parts.group, decimal: parts.decimal };
}

// An amount as the customer types it in the notation of the locale: digits, optionally grouped in threes with the
// locale's group separator, and decimals after the locale's decimal separator: up to two for EUR and CHF, any number for
// the asset of a sale (`decimals` 'any'; the API knows the precision of the asset and refuses with its code). An
// ungrouped number may also take the other of point and comma as its decimal separator (a keypad of another language).
// With any number of decimals, one point or comma that the locale groups with ("1,234" in en, "1.234" in de) could be
// either, so such an amount is refused rather than read a thousand times off. Anything else is not an amount; the API
// checks the range, the limit and the balance.
export function parseFiatAmount(input: string, locale: string, decimals: number | 'any' = 2): number | undefined {
  const { group, decimal } = numberSeparators(locale);
  const text = (group === ' ' ? input.replace(/\s/g, ' ') : input).trim();
  const fraction = decimals === 'any' ? '\\d+' : `\\d{1,${decimals}}`;
  const g = escapeRegExp(group);
  const d = escapeRegExp(decimal);
  const other = decimal === ',' ? '.' : ',';

  let normalized: string | undefined;
  // A grouped number never starts with a 0 group (the locale prints none): "0,500" is no 500.
  const grouped = new RegExp(`^([1-9]\\d{0,2}(?:${g}\\d{3})+)(?:${d}(${fraction}))?$`).exec(text);
  if (grouped) {
    const ambiguous =
      decimals === 'any' && /^[.,]$/.test(group) && grouped[2] === undefined && /^\d{1,3}.\d{3}$/.test(text);
    if (ambiguous) return undefined;
    normalized = `${grouped[1].split(group).join('')}${grouped[2] !== undefined ? `.${grouped[2]}` : ''}`;
  } else {
    const plain = new RegExp(`^(\\d+)(?:[${d}${escapeRegExp(other)}](${fraction}))?$`).exec(text);
    if (plain) normalized = `${plain[1]}${plain[2] !== undefined ? `.${plain[2]}` : ''}`;
  }
  if (normalized === undefined) return undefined;
  const amount = Number(normalized);
  return amount > 0 ? amount : undefined;
}

// An amount of EUR or CHF as the wallet shows it ("CHF 1,234.50" in the locale).
export function formatFiat(value: number, currency: FiatBalanceCurrency, locale: string): string {
  return formatMoney(value, currency, locale);
}

// An amount of an asset in the locale, with every decimal the API sent.
export function formatAssetAmount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(value);
}

// The plain transfer of a sale for the transaction helper: the full asset of the API's asset list, the amount and the
// deposit address. Without an id, gasless data or a prepared deposit transaction the helper takes its plain transfer
// path and never confirms an order of the /sell route. undefined: the asset is not one the session can send on the network
// the page shows, or the API named no deposit address (optional in its answer).
export function plainTransfer(info: FiatBalanceSell, assets: Asset[]): Sell | undefined {
  const asset = assets.find(({ id, blockchain }) => id === info.asset.id && blockchain === info.asset.blockchain);
  if (!asset || !info.depositAddress) return undefined;
  const transfer: Pick<Sell, 'asset' | 'amount' | 'depositAddress'> = {
    asset,
    amount: info.amount,
    depositAddress: info.depositAddress,
  };
  return transfer as Sell;
}

// Shown instead of the manual transfer while a signed payment of this sale is kept and the wallet cannot submit it again
// (wallet locked, or the DFX session is not the wallet's own).
export const KEPT_PAYMENT_WAITS =
  'This payment may already have been sent. Do not send it by hand: open your DFX Web Wallet again to submit the same payment again.';

// wallet-api's documented code (WalletApiErrorCode of @dfx.swiss/core) for a payment the wallet cannot fund.
const WALLET_INSUFFICIENT_FUNDS = 'InsufficientFunds';

// The refusals of @dfx.swiss/wallet's re-check between the confirmation and the signature (2.0.0-beta.10,
// DFXswiss/packages#405): the prepare was released or changed, or the app's check before the signature refused
// (wallet-client.ts openSessionCheck). Nothing was signed. Their `message` is the package's English sentence, so the page
// shows the wallet's text of the code (passkeyErrorText) instead; other errors keep their path below.
const DEVICE_SIGN_REFUSALS: ReadonlySet<string> = new Set(['prepare-changed', 'sign-check-refused', 'send-cancelled']);

// The text of a failed wallet payment of a sale, read like the passkey desk reads it (paymentErrorText of
// passkey-transfer.tsx): a failure after signing shows wallet-api's sentence or the text of its submit code
// (paymentFailure, as the wallet's sell page shows it), and every message of the wallet's payment path is the desk's
// text and is translated with it (screens/home); a payment the wallet cannot fund gets a sentence of this page, and an
// error without a message this page's fallback.
export function walletPaymentText(error: unknown, translate: (namespace: string, key: string) => string): string {
  // The prepared payment can no longer be sent and nothing was sent; the next click prepares it again.
  if (prepareEnded(error)) return salePrepareEnded(translate, endedNote(error));
  if (submitFailureCode(error)) return translate('screens/home', paymentFailure(error).text);
  if (fiatErrorCode(error) === WALLET_INSUFFICIENT_FUNDS) {
    return translate(SCREEN, 'Your wallet does not hold enough for this payment and its network fee.');
  }
  // wallet-api's refusal before the signature: its sentence, never its code (the `message` of its ApiException).
  const sentence = paymentRefusal(error)?.userMessage;
  if (sentence !== undefined) return translate('screens/home', sentence);
  // The device refused to sign after the confirmation (DEVICE_SIGN_REFUSALS): the wallet's text of the code.
  const refusal = DEVICE_SIGN_REFUSALS.has(fiatErrorCode(error) ?? '') ? passkeyErrorText(error) : undefined;
  if (refusal !== undefined) return translate('screens/home', refusal);
  // a request the wallet is still processing stays the key: ErrorHint translates it once and reports the key
  if (error instanceof Error && mapWalletErrorMessage(error.message) === PENDING_WALLET_REQUEST_HINT) {
    return PENDING_WALLET_REQUEST_HINT;
  }
  if (error instanceof Error && error.message.trim() !== '') return translate('screens/home', error.message);
  return translate(SCREEN, UNKNOWN_ERROR);
}

interface Failure {
  code?: string;
  text: string;
  // The DFX API does not offer the fiat balance routes now: shown as a note, not as an error.
  unavailable?: boolean;
}

// The app has no switch for the fiat balances: the DFX API decides with its own switch FiatBalance. While that is off it
// refuses its fiat balance routes, with 404 or the code TRANSACTIONS_PAUSED. The page then says that the function is not
// available instead of showing an error.
export const NOT_AVAILABLE_TEXT = 'Cash balances are not available at the moment.';

export function fiatNotAvailable(caught: unknown): boolean {
  const record = caught as { statusCode?: unknown; code?: unknown } | null | undefined;
  return record?.statusCode === 404 || record?.code === 'TRANSACTIONS_PAUSED';
}

function failureOf(caught: unknown): Failure {
  if (fiatNotAvailable(caught)) return { code: fiatErrorCode(caught), text: NOT_AVAILABLE_TEXT, unavailable: true };
  const code = fiatErrorCode(caught);
  const known = code !== undefined ? ERROR_TEXTS[code] : undefined;
  const message = (caught as { message?: unknown } | null | undefined)?.message;
  return { code, text: known ?? (typeof message === 'string' && message ? message : UNKNOWN_ERROR) };
}

// The order page is a page of the passkey wallet, which opens no page of the main app (#1876): a visit without a DFX
// session (an expired one, a direct visit, a sign-out in another tab), or with a session without an address, goes back
// to the wallet in place of this page and without the order's action and currency, never to /login or /connect. The
// wallet signs in to DFX again from its own section.
export function useWalletOrderGuard(): void {
  const { isLoggedIn } = useSessionContext();
  const { session } = useAuthContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();
  const leave = isInitialized && (!isLoggedIn || !session?.address);

  useEffect(() => {
    if (leave) navigate({ pathname: '/wallet' }, { replace: true, clearParams: ['action', 'currency'] });
  }, [leave]);
}

export default function FiatBalanceScreen(): JSX.Element {
  useWalletOrderGuard();

  const { translate } = useSettingsContext();
  const [params] = useSearchParams();
  const action = parseFiatAction(params.get('action'));
  const currency = parseFiatCurrency(params.get('currency'));

  useLayoutOptions({
    title: translate(SCREEN, action ? TITLES[action] : 'Cash balance'),
    backButton: true,
    textStart: true,
  });

  if (!action || !currency) {
    return (
      <StyledVerticalStack gap={4} full>
        <ErrorHint message={translate(SCREEN, 'This page needs an action and a currency (EUR or CHF).')} />
        <BackToWallet />
      </StyledVerticalStack>
    );
  }

  return (
    <StyledVerticalStack gap={4} full>
      {action === 'deposit' && <DepositPanel currency={currency} />}
      {action === 'buy' && <BuyPanel currency={currency} />}
      {action === 'sell' && <SellPanel currency={currency} />}
      {action === 'payout' && <PayoutPanel currency={currency} />}
    </StyledVerticalStack>
  );
}

interface PanelProps {
  currency: FiatBalanceCurrency;
}

function FailureView({ failure }: { failure: Failure }): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  if (failure.unavailable) {
    return (
      <p data-testid="fiat-not-available" className="text-dfxGray-800">
        {translate(SCREEN, failure.text)}
      </p>
    );
  }
  return (
    <StyledVerticalStack gap={3} full>
      <ErrorHint message={translate(SCREEN, failure.text)} />
      {failure.code === KYC_REQUIRED && (
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate(SCREEN, 'Complete verification')}
          onClick={() => navigate('/kyc', { setRedirect: true })}
        />
      )}
    </StyledVerticalStack>
  );
}

function Row({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="flex justify-between gap-4 border-b border-dfxGray-400 py-2 last:border-b-0">
      <span className="text-dfxGray-800">{label}</span>
      <span className="text-right font-semibold text-dfxBlue-800 [overflow-wrap:anywhere]">{value}</span>
    </div>
  );
}

function BackToWallet(): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  return (
    <StyledButton
      width={StyledButtonWidth.FULL}
      color={StyledButtonColor.STURDY_WHITE}
      label={translate(SCREEN, 'Back to wallet')}
      // The order's own parameters stay behind: the wallet opens without action and currency.
      onClick={() => navigate({ pathname: '/wallet' }, { clearParams: ['action', 'currency'] })}
    />
  );
}

function DepositPanel({ currency }: PanelProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const { getDeposit } = useFiatBalance();
  const [deposit, setDeposit] = useState<FiatBalanceDeposit>();
  const [failure, setFailure] = useState<Failure>();

  useEffect(() => {
    let current = true;
    getDeposit(currency)
      .then((loaded) => current && setDeposit(loaded))
      .catch((caught) => current && setFailure(failureOf(caught)));
    return () => {
      current = false;
    };
  }, [currency]);

  if (failure) {
    return (
      <StyledVerticalStack gap={4} full>
        <FailureView failure={failure} />
        <BackToWallet />
      </StyledVerticalStack>
    );
  }
  if (!deposit) return <StyledLoadingSpinner size={SpinnerSize.LG} />;

  const address = [
    [deposit.street, deposit.number].filter(Boolean).join(' '),
    [deposit.zip, deposit.city].filter(Boolean).join(' '),
    deposit.country,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <StyledVerticalStack gap={4} full>
      <p className="text-dfxGray-800">
        {translate(
          SCREEN,
          'Transfer any amount in {{currency}} to this account. Your balance shows it once the money has arrived.',
          { currency },
        )}
      </p>
      <div className="rounded-md bg-dfxGray-300/50 px-4 py-2" data-testid="fiat-deposit-details">
        <Row label={translate(SCREEN, 'IBAN')} value={deposit.iban} />
        <Row label={translate(SCREEN, 'BIC')} value={deposit.bic} />
        <Row label={translate(SCREEN, 'Recipient')} value={deposit.name} />
        {address && <Row label={translate(SCREEN, 'Address')} value={address} />}
        {deposit.reference && <Row label={translate(SCREEN, 'Reference')} value={deposit.reference} />}
        {deposit.minAmount !== undefined && (
          <Row label={translate(SCREEN, 'Minimum amount')} value={formatFiat(deposit.minAmount, currency, locale)} />
        )}
      </div>
      <BackToWallet />
    </StyledVerticalStack>
  );
}

function AmountField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}): JSX.Element {
  const id = useId();
  return (
    <div className="flex flex-col gap-1 text-dfxBlue-800">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input
        id={id}
        className="rounded-md border border-dfxGray-500 px-3 py-2"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

// A labelled native select: the label names the field alone, not its options.
function SelectField({
  label,
  placeholder,
  options,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}): JSX.Element {
  const id = useId();
  return (
    <div className="flex flex-col gap-1 text-dfxBlue-800">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <select
        id={id}
        className="rounded-md border border-dfxGray-500 bg-white px-3 py-2"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function AssetField({
  assets,
  value,
  onChange,
}: {
  assets: Asset[];
  value: string;
  onChange: (value: string) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <SelectField
      label={translate(SCREEN, 'Asset')}
      placeholder={translate(SCREEN, 'Choose an asset')}
      options={assets.map((asset) => ({ value: String(asset.id), label: `${asset.name} (${asset.blockchain})` }))}
      value={value}
      onChange={onChange}
    />
  );
}

// The assets of the session's blockchains that the API offers for this direction.
function useSessionAssets(filter: { buyable: true } | { sellable: true }): Asset[] {
  const { session } = useAuthContext();
  const { getAssets } = useAssetContext();
  return getAssets(session?.blockchains ?? [], { ...filter, comingSoon: false });
}

// Submit of one order: the button stays disabled while it runs, a failure shows its text, the result replaces the form.
function useOrder<T>(): {
  busy: boolean;
  failure?: Failure;
  result?: T;
  submit: (send: () => Promise<T>) => Promise<void>;
  reset: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [result, setResult] = useState<T>();

  function reset(): void {
    setFailure(undefined);
    setResult(undefined);
  }

  async function submit(send: () => Promise<T>): Promise<void> {
    setBusy(true);
    setFailure(undefined);
    try {
      setResult(await send());
    } catch (caught) {
      setFailure(failureOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return { busy, failure, result, submit, reset };
}

// The Idempotency-Key of each buy or payout of a panel, as the fiat balance routes ask the client to send it: a request
// the panel sends again unchanged (after a lost answer, an error or a refusal) keeps its key, so the API places that
// order at most once and answers the first one; a changed request is another order and gets a new key. The keys live as
// long as the panel, so the next visit of the page starts new orders.
function useOrderKey(): (request: object) => string {
  const keys = useRef(new Map<string, string>());
  return (request) => {
    const body = JSON.stringify(request);
    const known = keys.current.get(body);
    if (known !== undefined) return known;
    const key = newIdempotencyKey();
    keys.current.set(body, key);
    return key;
  };
}

function OrderDone({ order }: { order: FiatBalanceOrder }): JSX.Element {
  const { translate, locale } = useSettingsContext();
  return (
    <StyledVerticalStack gap={4} full>
      <p className="font-semibold text-dfxBlue-800" role="status">
        {translate(SCREEN, 'Your order was placed.')}
      </p>
      <div className="rounded-md bg-dfxGray-300/50 px-4 py-2" data-testid="fiat-order">
        <Row label={translate(SCREEN, 'Amount')} value={formatFiat(order.amount, order.currency, locale)} />
        <Row label={translate(SCREEN, 'Status')} value={translate(SCREEN, order.status)} />
      </div>
      <BackToWallet />
    </StyledVerticalStack>
  );
}

function BuyPanel({ currency }: PanelProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const { buy } = useFiatBalance();
  const assets = useSessionAssets({ buyable: true });
  const [amount, setAmount] = useState('');
  const [assetId, setAssetId] = useState('');
  const order = useOrder<FiatBalanceOrder>();
  const orderKey = useOrderKey();
  const parsed = parseFiatAmount(amount, locale);

  if (order.result) return <OrderDone order={order.result} />;

  return (
    <StyledVerticalStack gap={4} full>
      <p className="text-dfxGray-800">
        {translate(SCREEN, 'Buy with all or part of your available {{currency}} balance.', { currency })}
      </p>
      <AssetField assets={assets} value={assetId} onChange={setAssetId} />
      <AmountField
        label={translate(SCREEN, 'Amount in {{currency}}', { currency })}
        value={amount}
        onChange={setAmount}
      />
      {order.failure && <FailureView failure={order.failure} />}
      <StyledButton
        width={StyledButtonWidth.FULL}
        label={translate(SCREEN, 'Buy')}
        isLoading={order.busy}
        disabled={parsed === undefined || !assetId}
        onClick={() => {
          const request = { currency, amount: parsed as number, assetId: Number(assetId) };
          void order.submit(() => buy(request, orderKey(request)));
        }}
      />
      <BackToWallet />
    </StyledVerticalStack>
  );
}

// A wallet payment of a sale that failed after signing (a BitcoinSubmitError, which keeps its signed transaction and may
// have been broadcast), with the sale it pays. It is kept for the open wallet session in tab memory
// (keepSellPayment of passkey-session.ts, where the wallet's sell page keeps its payment), so leaving this page and
// opening it again restores it instead of offering a second payment. `failure` and `paymentInfo` have the shape the
// wallet's sell page keeps (its paymentInfo with the target currency), so either page shows and submits the one kept
// payment; `fiatSale` marks a payment of this page and holds its sale and currency.
export interface KeptFiatSale {
  failure: unknown;
  paymentInfo: Sell;
  fiatSale: { info: FiatBalanceSell; currency: FiatBalanceCurrency };
}

// The kept payment of this page for the open wallet session; a payment the wallet's sell page kept is not one of its
// sales.
export function keptFiatSale(): KeptFiatSale | undefined {
  const kept = keptSellPayment(getOpenPasskey()) as Partial<KeptFiatSale> | undefined;
  return kept?.fiatSale ? (kept as KeptFiatSale) : undefined;
}

// Whether the wallet's sell page keeps a payment for the open wallet session. There is one kept payment per session
// (passkey-session.ts), and that one may already have been sent: while it is kept, this page offers no new wallet
// payment and never drops or replaces it, so the wallet's sell page can still submit exactly that payment again.
export function walletSellPaymentKept(): boolean {
  const kept = keptSellPayment(getOpenPasskey()) as Partial<KeptFiatSale> | undefined;
  return kept !== undefined && !kept.fiatSale;
}

export const WALLET_SELL_PAYMENT_KEPT =
  'A payment of a sale on the Sell page of your wallet may already have been sent. Finish it there before you start a new sale here.';

function SellPanel({ currency }: PanelProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const { sell } = useFiatBalance();
  const { sendTransaction, canSendTransaction } = useTxHelper();
  const { activeWallet } = useWalletContext();
  const assets = useSessionAssets({ sellable: true });
  const [amount, setAmount] = useState('');
  const [assetId, setAssetId] = useState('');
  const order = useOrder<FiatBalanceSell>();
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState<string>();
  const [paymentError, setPaymentError] = useState<unknown>();
  // The newest quote was not what the page showed: the page says so, beside the new one or on the form.
  const [quoteChanged, setQuoteChanged] = useState(false);
  // The request for the newest quote failed at the confirmation: the DFX API's answer, no failure of the payment.
  const [quoteFailure, setQuoteFailure] = useState<Failure>();
  // From a failure after signing on, Try again submits only the kept transaction again (resubmitSellPayment), never a new
  // payment, until it went through or wallet-api refused it for good (paymentFailure(error).retry false): then nothing
  // was sent and it is dropped. A kept payment found on mount is shown alone, with its sale and Try again.
  const [kept, setKeptState] = useState<KeptFiatSale | undefined>(keptFiatSale);
  const [restored, setRestored] = useState(() => kept?.fiatSale);
  function setKept(next: KeptFiatSale | undefined): void {
    const session = getOpenPasskey();
    if (next && session) keepSellPayment(session, next);
    else dropKeptSellPayment(session);
    setKeptState(next);
  }
  const parsed = parseFiatAmount(amount, locale, 'any');
  const info = order.result ?? restored?.info;
  const saleCurrency = restored?.currency ?? currency;
  const shownError = paymentError ?? kept?.failure;

  // A payment that had to be prepared again waits here for the customer's confirmation of its fee.
  const reviewed = useReviewedPayment();

  function backToForm(): void {
    reviewed.drop();
    order.reset();
    setRestored(undefined);
    setPaymentError(undefined);
  }

  // `transfer` is the new payment of `sale`; with a kept payment only that one is submitted again. The passkey wallet asks
  // the DFX API for the sale's newest quote first and pays only one that is exactly what the page shows (compareSale);
  // otherwise nothing is sent.
  async function pay(sale: FiatBalanceSell, transfer: Sell): Promise<void> {
    setPaying(true);
    setQuoteChanged(false);
    setQuoteFailure(undefined);
    try {
      if (!kept && activeWallet === WalletType.PASSKEY) {
        // The amount as it was entered, never the answer's rounded one (compareSale); a restored sale has only that.
        const amount = parsed ?? sale.amount;
        let newest: FiatBalanceSell;
        try {
          newest = await sell({ assetId: sale.asset.id, currency: saleCurrency, amount });
        } catch (caught) {
          setPaymentError(undefined);
          setQuoteFailure(failureOf(caught));
          return;
        }
        // Credited to the balance of this page: it shows no payout account, so a quote that names one is never paid, and
        // neither is one in another currency.
        const compared = compareSale(newest, shownSale(sale, { account: undefined }));
        const answer = compared === 'same' && newest.currency.name !== saleCurrency ? 'other' : compared;
        if (answer !== 'same') {
          // A payment that waits for its confirmation was prepared for the sale shown before.
          reviewed.drop();
          if (answer === 'other') {
            backToForm();
          } else {
            setPaymentError(undefined);
            await order.submit(async () => newest);
          }
          setQuoteChanged(answer !== 'refused');
          return;
        }
      }
      const txid = kept
        ? await resubmitSellPayment(kept.failure)
        : activeWallet === WalletType.PASSKEY
          ? await reviewed.pay(sale, (review) => sendTransaction(transfer, { review }))
          : await sendTransaction(transfer);
      // The payment had to be prepared again: the page shows its fee, and the next click confirms exactly it.
      if (txid === undefined) {
        setPaymentError(undefined);
        return;
      }
      setKept(undefined);
      setPaymentError(undefined);
      setPaid(txid);
    } catch (caught) {
      if (submitFailureCode(caught) && paymentFailure(caught).retry) {
        setKept(
          kept
            ? { ...kept, failure: caught }
            : {
                failure: caught,
                paymentInfo: { ...transfer, currency: sale.currency } as Sell,
                fiatSale: { info: sale, currency: saleCurrency },
              },
        );
        setPaymentError(undefined);
      } else {
        reviewed.noteEnded(caught);
        // A payment wallet-api refused for good sent nothing: it is no longer kept. Without a submit code nothing was
        // signed, or the kept payment got no answer and stays kept.
        if (submitFailureCode(caught)) setKept(undefined);
        setPaymentError(caught);
      }
    } finally {
      setPaying(false);
    }
  }

  // The network can refuse a payment after its submit: the sale then stays paid with its open outcome (sentNotFinal).
  // A kept payment whose outcome is not known is followed too, from the moment it is kept, by the transaction it was
  // prepared as (keptPaymentTxid): wallet-api's row of it says that the payment was sent, so the sale is paid without
  // Try again. The hook repeats a failed read of that row and reads it on every live event.
  const keptTxid = paid ? undefined : keptPaymentTxid(kept?.failure);
  const sentPayment = useSubmittedPayment(activeWallet === WalletType.PASSKEY ? (paid ?? keptTxid) : undefined);
  const arrivedTxid = paid ? undefined : sentPayment?.txid;

  // Not while Try again runs: its answer settles the payment itself, and this runs again when it ends.
  useEffect(() => {
    if (arrivedTxid === undefined || paying) return;
    setKept(undefined);
    setPaymentError(undefined);
    setPaid(arrivedTxid);
  }, [arrivedTxid, paying]);

  // The wallet's sell page keeps a payment that may have been sent: no new payment here until it is finished there, and
  // this page, which keeps or drops only its own payment (setKept), never reaches a pay() that would drop or replace it.
  if (!kept && !paid && walletSellPaymentKept()) {
    return (
      <StyledVerticalStack gap={4} full>
        <p className="text-dfxGray-800" data-testid="fiat-wallet-sell-kept">
          {translate(SCREEN, WALLET_SELL_PAYMENT_KEPT)}
        </p>
        <BackToWallet />
      </StyledVerticalStack>
    );
  }

  // A payment that is being or was cancelled pays nothing to DFX: its state alone, and no credit is promised (as the
  // wallet's sell page, wallet-sell-flow.tsx). A cancellation that is done decides over a refusal by the network.
  const cancellation = sentPayment?.cancellation?.state;
  const saleCancelled = cancellation === 'cancelled';

  if (paid && sentPayment && (saleCancelled || cancellation === 'pending')) {
    return (
      <StyledVerticalStack gap={4} full>
        <p className="font-semibold text-dfxBlue-800" role="status" data-testid="fiat-sell-cancelled">
          {translate('screens/home', saleOutgoingTitle(sentPayment))}
        </p>
        <BackToWallet />
      </StyledVerticalStack>
    );
  }

  if (paid && sentNotFinal(sentPayment)) {
    return (
      <StyledVerticalStack gap={4} full>
        <div role="alert" className="text-dfxBlue-800" data-testid="fiat-sell-not-final">
          <p className="font-semibold">{translate('screens/home', SALE_NOT_FINAL)}</p>
          <p>{translate('screens/home', PAYMENT_NOT_FINAL_HINT)}</p>
        </div>
        <BackToWallet />
      </StyledVerticalStack>
    );
  }

  if (paid) {
    return (
      <StyledVerticalStack gap={4} full>
        <p className="font-semibold text-dfxBlue-800" role="status">
          {translate(SCREEN, 'Your payment was sent. The proceeds are credited to your {{currency}} balance.', {
            currency: saleCurrency,
          })}
        </p>
        <BackToWallet />
      </StyledVerticalStack>
    );
  }

  // A sale the API refused: its reason and the way back to the form, never the address or an instruction to pay.
  if (info && (!info.isValid || info.error)) {
    return (
      <StyledVerticalStack gap={4} full>
        <FailureView
          failure={failureOf({ code: sellRefusalCode(info.error), message: 'This sale cannot be placed.' })}
        />
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate(SCREEN, 'Change the sale')}
          onClick={backToForm}
        />
        <BackToWallet />
      </StyledVerticalStack>
    );
  }

  const changedNote = quoteChanged && (
    <p role="status" className="text-dfxGray-800">
      {translate('screens/sell', SALE_QUOTE_CHANGED)}
    </p>
  );

  if (info) {
    // The kept payment is the one to submit again; without one, the plain transfer of the sale is a new payment.
    const payment = kept?.paymentInfo ?? plainTransfer(info, assets);
    return (
      <StyledVerticalStack gap={4} full>
        <div className="rounded-md bg-dfxGray-300/50 px-4 py-2" data-testid="fiat-sell-details">
          <Row
            label={translate(SCREEN, 'You send')}
            value={`${formatAssetAmount(info.amount, locale)} ${info.asset.name} (${info.asset.blockchain})`}
          />
          {/* The payout in the currency the API answered (FiatDto), never the number of one currency with the name of
              another; pay() pays only one in the currency of this page, or of the restored sale. */}
          <Row
            label={translate(SCREEN, 'You receive about')}
            value={formatFiat(info.estimatedAmount, info.currency.name as FiatBalanceCurrency, locale)}
          />
          {/* No address next to a payment that is out already, or a kept one that may be: a transfer would pay twice. */}
          {info.depositAddress && !kept && !paymentAlreadyOut(shownError) && (
            <Row label={translate(SCREEN, 'Deposit address')} value={info.depositAddress} />
          )}
        </div>
        {changedNote}
        {quoteFailure && <FailureView failure={quoteFailure} />}
        {reviewed.again && (
          <p role="alert" className="text-dfxBlue-800" data-testid="fiat-sell-prepared-again">
            {preparedAgainText(translate, reviewed.again)}
          </p>
        )}
        {shownError !== undefined && (
          <StyledVerticalStack gap={2} full>
            <ErrorHint message={walletPaymentText(shownError, translate)} />
            {submitFailureCode(shownError) === 'submit-unknown' && (
              <p className="text-sm text-dfxGray-800">{translate('screens/home', PAYMENT_RESUBMIT_HINT)}</p>
            )}
          </StyledVerticalStack>
        )}
        {/* wallet-api says that the payment of this sale is out already: neither a second one nor a transfer by hand. */}
        {paymentAlreadyOut(shownError) ? null : payment && canSendTransaction() ? (
          <StyledButton
            width={StyledButtonWidth.FULL}
            label={kept ? translate('screens/home', 'Try again') : translate(SCREEN, 'Pay from wallet')}
            isLoading={paying}
            onClick={() => void pay(info, payment)}
          />
        ) : kept ? (
          // The kept payment may have been sent: never ask for a transfer by hand next to it.
          <p className="text-dfxGray-800">{translate(SCREEN, KEPT_PAYMENT_WAITS)}</p>
        ) : info.depositAddress ? (
          <p className="text-dfxGray-800">{translate(SCREEN, 'Send exactly this amount to the deposit address.')}</p>
        ) : (
          <ErrorHint message={translate(SCREEN, UNKNOWN_ERROR)} />
        )}
        {/* A kept payment stays kept for the wallet session: this page restores it when it is opened again. */}
        <BackToWallet />
      </StyledVerticalStack>
    );
  }

  return (
    <StyledVerticalStack gap={4} full>
      <p className="text-dfxGray-800">
        {translate(SCREEN, 'The proceeds stay in your {{currency}} balance until you pay them out.', { currency })}
      </p>
      <AssetField assets={assets} value={assetId} onChange={setAssetId} />
      <AmountField label={translate(SCREEN, 'Amount of the asset')} value={amount} onChange={setAmount} />
      {changedNote}
      {order.failure && <FailureView failure={order.failure} />}
      <StyledButton
        width={StyledButtonWidth.FULL}
        label={translate(SCREEN, 'Continue')}
        isLoading={order.busy}
        disabled={parsed === undefined || !assetId}
        onClick={() => {
          setQuoteChanged(false);
          setQuoteFailure(undefined);
          void order.submit(() => sell({ assetId: Number(assetId), currency, amount: parsed as number }));
        }}
      />
      <BackToWallet />
    </StyledVerticalStack>
  );
}

function PayoutPanel({ currency }: PanelProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const { payout } = useFiatBalance();
  const { bankAccounts, isLoading, error } = useBankAccountContext();
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const order = useOrder<FiatBalanceOrder>();
  const orderKey = useOrderKey();
  const parsed = parseFiatAmount(amount, locale);
  const accounts = (bankAccounts ?? []).filter((account) => account.active);

  if (order.result) return <OrderDone order={order.result} />;
  if (isLoading) return <StyledLoadingSpinner size={SpinnerSize.LG} />;

  return (
    <StyledVerticalStack gap={4} full>
      <p className="text-dfxGray-800">
        {translate(SCREEN, 'Pay out all or part of your available {{currency}} balance to your own bank account.', {
          currency,
        })}
      </p>
      {/* The context keeps an error of an earlier load after a later one succeeded; only a missing list is a failure. */}
      {bankAccounts === undefined && error !== undefined ? (
        <ErrorHint message={translate(SCREEN, 'Your bank accounts could not be loaded.')} />
      ) : accounts.length === 0 ? (
        <ErrorHint message={translate(SCREEN, 'Add your own bank account first.')} />
      ) : (
        <SelectField
          label={translate(SCREEN, 'Bank account')}
          placeholder={translate(SCREEN, 'Choose a bank account')}
          options={accounts.map((account) => ({
            value: String(account.id),
            label: account.label ? `${account.label} – ${account.iban}` : account.iban,
          }))}
          value={accountId}
          onChange={setAccountId}
        />
      )}
      <AmountField
        label={translate(SCREEN, 'Amount in {{currency}}', { currency })}
        value={amount}
        onChange={setAmount}
      />
      {order.failure && <FailureView failure={order.failure} />}
      <StyledButton
        width={StyledButtonWidth.FULL}
        label={translate(SCREEN, 'Pay out')}
        isLoading={order.busy}
        disabled={parsed === undefined || !accountId}
        onClick={() => {
          const request = { currency, amount: parsed as number, bankAccountId: Number(accountId) };
          void order.submit(() => payout(request, orderKey(request)));
        }}
      />
      <BackToWallet />
    </StyledVerticalStack>
  );
}
