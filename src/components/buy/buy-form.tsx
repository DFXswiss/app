import { Asset, Fiat, TransactionType, useFiat } from '@dfx.swiss/react';
import { AssetIconVariant, DfxAssetIcon } from '@dfx.swiss/react-components';
import type { JSX, ReactNode } from 'react';
import { useController } from 'react-hook-form';
import { useSettingsContext } from '../../contexts/settings.context';
import { useWindowContext } from '../../contexts/window.context';
import { Side, type Address, type BuyPageState, type FormData } from '../../hooks/buy-page.hook';
import { displayWalletAddress } from '../../util/lnurl';
import { layerTwoReplacement, RATE_NOT_GUARANTEED, tradeRateText, walletFeeRows } from '../../util/trade-fees';
import { Card, Rows, SegmentedChoice, Select, TextField, UnfoldingRow } from '../design';

// A segmented choice has room for two to four options (DESIGN.md, "Segmented choice").
const MOST_SEGMENTS = 4;

interface FormPartProps {
  buy: BuyPageState;
}

/** What the customer pays and gets, where it goes, and the rate with its fees. */
export function BuyForm({ buy }: FormPartProps): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <>
      <Card>
        <div className="flex flex-col gap-ds-group">
          <AmountField
            buy={buy}
            name="amount"
            label={translate('screens/buy', 'You spend')}
            placeholder="0.00"
            error={buy.customAmountError}
            loading={buy.isLoading === Side.SPEND}
            unit={buy.selectedCurrency?.name}
          />
          <CurrencyChoice buy={buy} />
        </div>
      </Card>
      <Card>
        <div className="flex flex-col gap-ds-group">
          <AmountField
            buy={buy}
            name="targetAmount"
            label={translate('screens/buy', buy.shownQuote?.rate === 1 ? 'You get' : 'You get about')}
            loading={buy.isLoading === Side.GET}
            unit={
              buy.selectedAsset && (
                <>
                  <span aria-hidden="true">
                    <DfxAssetIcon asset={buy.selectedAsset.name as AssetIconVariant} />
                  </span>
                  {buy.selectedAsset.name}
                </>
              )
            }
          />
          <AssetSelect buy={buy} />
          <TargetAddress buy={buy} />
        </div>
      </Card>
      <RateAndFees buy={buy} />
    </>
  );
}

// A bare field with its unit at the right. It is a number field as before, so the amount keeps its format.
function AmountField({
  buy,
  name,
  label,
  placeholder,
  error,
  loading,
  unit,
}: FormPartProps & {
  name: 'amount' | 'targetAmount';
  label: string;
  placeholder?: string;
  error?: string;
  loading: boolean;
  unit?: ReactNode;
}): JSX.Element {
  const { field } = useController({ control: buy.control, name });

  return (
    <div className="flex items-end gap-ds-group">
      <div className="min-w-0 flex-1">
        <TextField
          amount
          type="number"
          step="any"
          inputMode="decimal"
          autoComplete="off"
          label={label}
          placeholder={placeholder}
          error={error}
          loading={loading}
          disabled={loading}
          {...field}
          value={field.value ?? ''}
        />
      </div>
      <span className="flex h-ds-size-control shrink-0 items-center gap-ds-close text-ds-body-strong">{unit}</span>
    </div>
  );
}

function CurrencyChoice({ buy }: FormPartProps): JSX.Element | null {
  const { translate, translateError } = useSettingsContext();
  const { toDescription } = useFiat();
  const { field, fieldState } = useController<FormData, 'currency'>({
    control: buy.control,
    name: 'currency',
    rules: buy.rules.currency,
  });
  const currencies = buy.availableCurrencies ?? [];
  const label = translate('screens/payment', 'Currency');
  const value = (field.value as Fiat | undefined)?.name ?? '';
  const onChange = (name: string) => field.onChange(currencies.find((currency) => currency.name === name));

  // The unit of the amount already names the only currency.
  if (currencies.length === 1 && currencies[0].name === value) return null;
  if (currencies.length <= MOST_SEGMENTS) {
    return (
      <SegmentedChoice
        label={label}
        options={currencies.map(({ name }) => ({ value: name, label: name }))}
        value={value}
        onChange={onChange}
      />
    );
  }
  return (
    <Select
      onCard
      label={label}
      options={currencies.map((currency) => ({
        value: currency.name,
        label: currency.name,
        detail: toDescription(currency),
      }))}
      value={value}
      onChange={onChange}
      error={fieldState.error?.message && translateError(fieldState.error.message)}
    />
  );
}

function AssetSelect({ buy }: FormPartProps): JSX.Element {
  const { translate, translateError } = useSettingsContext();
  const { field, fieldState } = useController<FormData, 'asset'>({
    control: buy.control,
    name: 'asset',
    rules: buy.rules.asset,
  });
  const assets = buy.availableAssets ?? [];

  return (
    <Select
      onCard
      search
      label={translate('screens/payment', 'Asset')}
      options={assets.map(({ uniqueName, name, description }) => ({
        value: uniqueName,
        label: name,
        detail: description,
      }))}
      value={(field.value as Asset | undefined)?.uniqueName}
      onChange={(uniqueName) => field.onChange(assets.find((asset) => asset.uniqueName === uniqueName))}
      error={fieldState.error?.message && translateError(fieldState.error.message)}
    />
  );
}

// The address that receives the asset. An embedding site may hide the choice, but never the address (SEC-074).
function TargetAddress({ buy }: FormPartProps): JSX.Element | null {
  const { translate } = useSettingsContext();
  const { width } = useWindowContext();
  const { field } = useController({ control: buy.control, name: 'address' });

  if (buy.hideTargetSelection) {
    const { selectedAddress } = buy;
    if (!selectedAddress?.chain) return null;
    return (
      <div data-testid="receiving-address">
        <p className="text-ds-label text-ds-secondary">{translate('screens/buy', 'Receiving address')}</p>
        <p className="break-all font-ds-code text-ds-code">
          {displayWalletAddress(selectedAddress.address, { displayLength: selectedAddress.address.length })}
        </p>
        <p className="text-ds-detail text-ds-secondary">{selectedAddress.label}</p>
      </div>
    );
  }

  // The last entry of the list is no address but the way to another one.
  const other = buy.addressItems.find(({ chain }) => !chain);
  return (
    <Select
      onCard
      label={translate('screens/buy', 'Target address')}
      options={buy.addressItems.flatMap(({ address, label, chain }) =>
        chain ? [{ value: chain, label: displayWalletAddress(address, { width }), detail: label }] : [],
      )}
      value={(field.value as Address | undefined)?.chain}
      onChange={(chain) => field.onChange(buy.addressItems.find((item) => item.chain === chain))}
      action={other && { label: other.label, onPress: () => field.onChange(other) }}
    />
  );
}

function RateAndFees({ buy }: FormPartProps): JSX.Element {
  const { translate } = useSettingsContext();
  const quote = buy.disclosedQuote;
  const layerTwo = quote && layerTwoReplacement(quote.asset);

  return (
    <Rows>
      <UnfoldingRow
        title={translate('screens/payment', 'Exchange rate')}
        detail={quote ? tradeRateText(quote.rate, quote.currency, quote.asset) : '—'}
      >
        {quote ? (
          <div className="flex flex-col gap-ds-close text-ds-detail">
            <dl className="flex flex-col gap-ds-close">
              {walletFeeRows(quote.fees, quote.currency, TransactionType.BUY).map(({ label, value, total }) => (
                <div key={label} className="flex flex-wrap justify-between gap-x-ds-group">
                  <dt className="text-ds-label text-ds-secondary">{translate('screens/payment', label)}</dt>
                  <dd className={`tabular-nums ${total ? 'text-ds-body-strong' : ''}`}>{value}</dd>
                </div>
              ))}
            </dl>
            {layerTwo && (
              <p>
                {translate(
                  'screens/buy',
                  'Use {{chain}} as a Layer 2 solution to benefit from lower transaction fees',
                  { chain: layerTwo },
                )}
              </p>
            )}
            <p className="text-ds-secondary">{translate('screens/payment', RATE_NOT_GUARANTEED)}</p>
          </div>
        ) : (
          <p className="text-ds-detail text-ds-secondary">
            {translate('screens/payment', 'Fees are shown as soon as an offer is available.')}
          </p>
        )}
      </UnfoldingRow>
    </Rows>
  );
}
