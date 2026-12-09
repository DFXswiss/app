import { Asset, Sell, useAssetContext, useAuthContext, useBankAccountContext } from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorHint } from '../components/error-hint';
import { formatMoney } from '../components/home/wallet/passkey-price';
import { useSettingsContext } from '../contexts/settings.context';
import {
  FIAT_BALANCE_CURRENCIES,
  FiatBalanceCurrency,
  FiatBalanceDeposit,
  FiatBalanceOrder,
  FiatBalanceSell,
  useFiatBalance,
} from '../hooks/fiat-balance.hook';
import { useAddressGuard } from '../hooks/guard.hook';
import { useLayoutOptions } from '../hooks/layout-config.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { useTxHelper } from '../hooks/tx-helper.hook';

// The DFX order pages of the EUR and CHF balances (/fiat-balance?action=…&currency=…). The passkey wallet shows the
// balances from wallet-api and opens this page after the DFX login. Each action is one order on the DFX API; the API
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
  TRANSACTIONS_PAUSED: 'This function is paused at the moment. Please try again later.',
};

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

// An amount as the customer types it: digits, optionally with Swiss grouping (1'000 or 1’000, one kind of apostrophe
// throughout, groups of three), and decimals after a point or a comma: up to two for EUR and CHF, any number for the
// asset of a sale (`decimals` undefined; the API knows the precision of the asset and refuses with its code). Anything
// else is not an amount; the API checks the range, the limit and the balance.
export function parseFiatAmount(input: string, decimals: number | undefined = 2): number | undefined {
  const trimmed = input.trim();
  const fraction = decimals === undefined ? '\\d+' : `\\d{1,${decimals}}`;
  const pattern = new RegExp(`^(?:\\d+|\\d{1,3}(['’])\\d{3}(?:\\1\\d{3})*)(?:[.,]${fraction})?$`);
  if (!pattern.test(trimmed)) return undefined;
  const amount = Number(trimmed.replace(/['’]/g, '').replace(',', '.'));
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
// path and never confirms an order of the /sell route. undefined: the asset is not one the session can send.
export function plainTransfer(info: FiatBalanceSell, assets: Asset[]): Sell | undefined {
  const asset = assets.find((candidate) => candidate.id === info.asset.id);
  if (!asset) return undefined;
  const transfer: Pick<Sell, 'asset' | 'amount' | 'depositAddress'> = {
    asset,
    amount: info.amount,
    depositAddress: info.depositAddress,
  };
  return transfer as Sell;
}

interface Failure {
  code?: string;
  text: string;
}

function failureOf(caught: unknown): Failure {
  const code = fiatErrorCode(caught);
  const known = code !== undefined ? ERROR_TEXTS[code] : undefined;
  const message = (caught as { message?: unknown } | null | undefined)?.message;
  return { code, text: known ?? (typeof message === 'string' && message ? message : UNKNOWN_ERROR) };
}

export default function FiatBalanceScreen(): JSX.Element {
  useAddressGuard('/login');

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
      onClick={() => navigate('/wallet')}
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

  if (failure) return <FailureView failure={failure} />;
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
  const { translate } = useSettingsContext();
  const { buy } = useFiatBalance();
  const assets = useSessionAssets({ buyable: true });
  const [amount, setAmount] = useState('');
  const [assetId, setAssetId] = useState('');
  const order = useOrder<FiatBalanceOrder>();
  const parsed = parseFiatAmount(amount);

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
        onClick={() => void order.submit(() => buy({ currency, amount: parsed as number, assetId: Number(assetId) }))}
      />
    </StyledVerticalStack>
  );
}

function SellPanel({ currency }: PanelProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const { sell } = useFiatBalance();
  const { sendTransaction, canSendTransaction } = useTxHelper();
  const assets = useSessionAssets({ sellable: true });
  const [amount, setAmount] = useState('');
  const [assetId, setAssetId] = useState('');
  const order = useOrder<FiatBalanceSell>();
  const payment = useOrder<string>();
  const parsed = parseFiatAmount(amount, undefined);
  const info = order.result;

  if (info && payment.result) {
    return (
      <StyledVerticalStack gap={4} full>
        <p className="font-semibold text-dfxBlue-800" role="status">
          {translate(SCREEN, 'Your payment was sent. The proceeds are credited to your {{currency}} balance.', {
            currency,
          })}
        </p>
        <BackToWallet />
      </StyledVerticalStack>
    );
  }

  // A sale the API refused: its reason and the way back to the form, never the address or an instruction to pay.
  if (info && !info.isValid) {
    return (
      <StyledVerticalStack gap={4} full>
        <FailureView failure={failureOf({ code: info.error, message: 'This sale cannot be placed.' })} />
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate(SCREEN, 'Change the sale')}
          onClick={order.reset}
        />
        <BackToWallet />
      </StyledVerticalStack>
    );
  }

  if (info) {
    const transfer = plainTransfer(info, assets);
    return (
      <StyledVerticalStack gap={4} full>
        <div className="rounded-md bg-dfxGray-300/50 px-4 py-2" data-testid="fiat-sell-details">
          <Row
            label={translate(SCREEN, 'You send')}
            value={`${formatAssetAmount(info.amount, locale)} ${info.asset.name}`}
          />
          <Row
            label={translate(SCREEN, 'You receive about')}
            value={formatFiat(info.estimatedAmount, info.currency, locale)}
          />
          <Row label={translate(SCREEN, 'Deposit address')} value={info.depositAddress} />
        </div>
        {payment.failure && <FailureView failure={payment.failure} />}
        {transfer && canSendTransaction() ? (
          <StyledButton
            width={StyledButtonWidth.FULL}
            label={translate(SCREEN, 'Pay from wallet')}
            isLoading={payment.busy}
            onClick={() => void payment.submit(() => sendTransaction(transfer))}
          />
        ) : (
          <p className="text-dfxGray-800">{translate(SCREEN, 'Send exactly this amount to the deposit address.')}</p>
        )}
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
      {order.failure && <FailureView failure={order.failure} />}
      <StyledButton
        width={StyledButtonWidth.FULL}
        label={translate(SCREEN, 'Continue')}
        isLoading={order.busy}
        disabled={parsed === undefined || !assetId}
        onClick={() => void order.submit(() => sell({ assetId: Number(assetId), currency, amount: parsed as number }))}
      />
    </StyledVerticalStack>
  );
}

function PayoutPanel({ currency }: PanelProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { payout } = useFiatBalance();
  const { bankAccounts, isLoading } = useBankAccountContext();
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const order = useOrder<FiatBalanceOrder>();
  const parsed = parseFiatAmount(amount);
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
      {accounts.length === 0 ? (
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
        onClick={() =>
          void order.submit(() => payout({ currency, amount: parsed as number, bankAccountId: Number(accountId) }))
        }
      />
    </StyledVerticalStack>
  );
}
