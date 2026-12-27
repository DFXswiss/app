import { Asset, Blockchain, Fees, Fiat, PriceStep, TransactionType, Utils, useFiat } from '@dfx.swiss/react';
import {
  DfxIcon,
  IconColor,
  IconSize,
  IconVariant,
  StyledCollapsible,
  StyledInfoText,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import BigNumber from 'bignumber.js';
import { ReactNode, type JSX } from 'react';
import { useSettingsContext } from '../contexts/settings.context';
import { useWalletDesign } from '../contexts/wallet-design.context';
import { ReactComponent as PathArrow } from '../static/assets/path-arrow.svg';

interface ExchangeRateProps {
  exchangeRate: number;
  rate: number;
  fees: Fees;
  feeCurrency: Fiat | Asset;
  from: Fiat | Asset;
  to: Fiat | Asset;
  steps: PriceStep[];
  amountIn: number;
  amountOut: number;
  type: TransactionType;
  walletDesign?: boolean;
}

function formatQuoteValue(value: number | string): string {
  return new BigNumber(value).toFixed();
}

// One line of the fee breakdown of the wallet design: the English label (translated in screens/payment), the value
// with its currency and whether it is the total.
export interface WalletFeeRow {
  label: 'DFX fee' | 'Platform fee' | 'Bank fee' | 'Network fee' | 'Total fee';
  value: string;
  total?: boolean;
}

// The fee lines of the wallet design, as the exchange rate's details show them (and the wallet's own trade pages):
// the DFX fee with its rate (and minimum), the platform fee, the bank fee (fixed and variable together; never for a
// swap), the network fee with its start fee, and the total.
export function walletFeeRows(fees: Fees, feeCurrency: Fiat | Asset, type: TransactionType): WalletFeeRow[] {
  const standaloneFee = (value: number | string) => `${formatQuoteValue(value)} ${feeCurrency.name}`;
  const standaloneMinFee = fees.min ? `, min. ${standaloneFee(fees.min)}` : '';
  const standaloneBankFee =
    type === TransactionType.SWAP || (fees.bank == null && fees.bankFixed == null && fees.bankVariable == null)
      ? undefined
      : (fees.bank ?? new BigNumber(fees.bankFixed ?? 0).plus(fees.bankVariable ?? 0).toFixed());
  const standaloneNetworkFee = new BigNumber(fees.network).plus(fees.networkStart ?? 0).toFixed();

  return [
    { label: 'DFX fee', value: `${standaloneFee(fees.dfx)} (${(fees.rate * 100).toFixed(2)}%${standaloneMinFee})` },
    ...(fees.platform != null ? [{ label: 'Platform fee' as const, value: standaloneFee(fees.platform) }] : []),
    ...(standaloneBankFee != null ? [{ label: 'Bank fee' as const, value: standaloneFee(standaloneBankFee) }] : []),
    { label: 'Network fee', value: standaloneFee(standaloneNetworkFee) },
    { label: 'Total fee', value: standaloneFee(fees.total), total: true },
  ];
}

// The Layer 2 the exchange rate's details suggest for an asset of Bitcoin or Ethereum, if any.
export function layerTwoReplacement(to: Fiat | Asset): string | undefined {
  if (!('blockchain' in to)) return undefined;
  if (to.blockchain === Blockchain.BITCOIN) return 'Lightning';
  if (to.blockchain === Blockchain.ETHEREUM) return 'Arbitrum / Optimism';
  return undefined;
}

// The sentence of the details that the exchange rate is not guaranteed (screens/payment).
export const RATE_NOT_GUARANTEED =
  'This exchange rate is not guaranteed. The effective rate will be determined once the transactions have been received by DFX and the crypto assets can be delivered.';

interface WalletRateDisclosureProps {
  rate?: string;
  children?: ReactNode;
}

function WalletRateDisclosure({ rate, children }: WalletRateDisclosureProps): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <details className="dfx-wallet-rate-details">
      <summary className={rate == null ? 'dfx-wallet-rate-summary-unavailable' : undefined}>
        <span className="dfx-wallet-rate-metric">
          <span>{translate('screens/payment', 'Exchange rate')}</span>
          <strong>{rate ?? '—'}</strong>
        </span>
        <span className="dfx-wallet-rate-control">
          <span>{translate('screens/payment', 'Details')}</span>
          <span className="dfx-wallet-rate-chevron" aria-hidden="true">
            <DfxIcon icon={IconVariant.EXPAND_MORE} size={IconSize.LG} />
          </span>
        </span>
      </summary>
      <div className="dfx-wallet-rate-content">{children}</div>
    </details>
  );
}

export function UnavailableFeeDisclosure(): JSX.Element | null {
  const walletDesign = useWalletDesign();
  const { translate } = useSettingsContext();

  if (!walletDesign) return null;

  return (
    <div className="dfx-wallet-rate-card dfx-wallet-rate-card-inline w-full">
      <WalletRateDisclosure>
        <p className="text-sm text-dfxGray-700">
          {translate('screens/payment', 'Fees are shown as soon as an offer is available.')}
        </p>
      </WalletRateDisclosure>
    </div>
  );
}

export function ExchangeRate({
  exchangeRate,
  rate,
  fees,
  feeCurrency,
  from,
  to,
  steps,
  amountIn,
  amountOut,
  type,
  walletDesign = false,
}: ExchangeRateProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { toSymbol } = useFiat();

  const feeSymbol = 'blockchain' in feeCurrency ? ` ${feeCurrency.name}` : toSymbol(feeCurrency);
  const rateText = `${
    rate === Number.MAX_VALUE
      ? '∞'
      : 'blockchain' in from
        ? Utils.formatAmountCrypto(rate)
        : Utils.formatAmount(rate)
  } ${from.name}/${to.name}`;

  const baseRate = `${
    'blockchain' in from ? Utils.formatAmountCrypto(exchangeRate) : Utils.formatAmount(exchangeRate)
  } ${from.name}/${to.name}`;
  const minFee = `, min. ${fees.min}${feeSymbol}`;
  const totalFee = `${fees.total}${feeSymbol}`;
  const dfxFee = `${fees.dfx}${feeSymbol} (${(fees.rate * 100).toFixed(2)}%${fees.min ? minFee : ''})`;
  const networkFee = `${fees.network}${feeSymbol}`;
  const bankFixedFee = type !== TransactionType.SWAP && fees.bankFixed ? `${fees.bankFixed}${feeSymbol}` : undefined;
  const bankPercentFee =
    type !== TransactionType.SWAP && fees.bankVariable ? `${fees.bankVariable}${feeSymbol}` : undefined;
  const bankFee =
    type !== TransactionType.SWAP && !bankFixedFee && !bankPercentFee && fees.bank ? `${fees.bank}${feeSymbol}` : false;
  const networkStartFee = fees?.networkStart ? `${fees?.networkStart}${feeSymbol}` : undefined;
  const platformFee = fees.platform ? `${fees.platform}${feeSymbol}` : undefined;

  const l1Replacement = layerTwoReplacement(to);

  const outputInfo =
    type === TransactionType.BUY
      ? 'The output amount is computed as the input amount minus the DFX fee, bank fee and the network fee over the base rate. That is, {{output}} {{outputSymbol}} = ({{input}} {{inputSymbol}} - {{dfxFee}} {{feeSymbol}} - {{bankFee}} {{feeSymbol}} - {{networkFee}} {{feeSymbol}}) ÷ {{baseRate}}.'
      : type === TransactionType.SWAP
        ? 'The output amount is computed as the input amount minus the DFX fee and the network fee over the base rate. That is, {{output}} {{outputSymbol}} = ({{input}} {{inputSymbol}} - {{dfxFee}} {{feeSymbol}} - {{networkFee}} {{feeSymbol}}) ÷ {{baseRate}}.'
        : 'The output amount is computed as the input amount times the base rate minus the DFX fee, bank fee and the network fee. That is, {{output}} {{inputSymbol}} = {{input}} {{outputSymbol}} × {{baseRate}} - {{dfxFee}} {{feeSymbol}} - {{bankFee}} {{feeSymbol}} - {{networkFee}} {{feeSymbol}}.';

  function renderBreakdown() {
    return (
      <StyledVerticalStack gap={2}>
        <div className="dfx-wallet-rate-breakdown grid gap-1 w-full text-sm grid-cols-[10rem_1fr]">
          <div className="text-dfxGray-800">{translate('screens/payment', 'Base rate')}</div>
          <StyledVerticalStack gap={1}>
            <div>{baseRate}</div>
            {steps.map((step: any, index: any) => (
              <div key={index} className="flex flex-row gap-1 text-xs text-dfxGray-700 leading-tight">
                <PathArrow className="w-2.5 h-2.5" />
                {translate('screens/payment', '{{from}} to {{to}} at {{price}} {{from}}/{{to}} on {{source}}', {
                  source: step.source,
                  from: step.from,
                  to: step.to,
                  price: step.price,
                })}
              </div>
            ))}
          </StyledVerticalStack>
          <div className="text-dfxGray-800">{translate('screens/payment', 'Total fee')}</div>
          <div>{totalFee}</div>
          <div className="text-dfxGray-800">{translate('screens/payment', 'DFX fee')}</div>
          <div>{dfxFee}</div>
          {platformFee && (
            <>
              <div className="text-dfxGray-800">{translate('screens/payment', 'Platform fee')}</div>
              <div>{platformFee}</div>
            </>
          )}
          {bankFixedFee && (
            <>
              <div className="text-dfxGray-800">{translate('screens/payment', 'Bank fee (fixed)')}</div>
              <div>{bankFixedFee}</div>
            </>
          )}
          {bankPercentFee && (
            <>
              <div className="text-dfxGray-800">{translate('screens/payment', 'Bank fee (percent)')}</div>
              <div>{bankPercentFee}</div>
            </>
          )}
          {bankFee && (
            <>
              <div className="text-dfxGray-800">{translate('screens/payment', 'Bank fee')}</div>
              <div>{bankFee}</div>
            </>
          )}
          <div className="text-dfxGray-800">{translate('screens/payment', 'Network fee')}</div>
          <StyledVerticalStack>
            <div>{networkFee}</div>
            {l1Replacement && (
              <div className="mt-1 text-xs text-dfxGray-700 leading-tight">
                {translate(
                  'screens/buy',
                  'Use {{chain}} as a Layer 2 solution to benefit from lower transaction fees',
                  { chain: l1Replacement },
                )}
              </div>
            )}
          </StyledVerticalStack>

          {networkStartFee && (
            <>
              <div className="text-dfxGray-800">{translate('screens/payment', 'Network start fee')}</div>
              <div>{networkStartFee}</div>
            </>
          )}
        </div>
        <StyledInfoText iconColor={IconColor.GRAY} discreet>
          {translate(`screens/${type.toLowerCase()}`, outputInfo, {
            input: amountIn,
            inputSymbol: from.name,
            output: amountOut,
            outputSymbol: to.name,
            dfxFee: fees.dfx,
            bankFee: fees.bank,
            networkFee: fees.network,
            feeSymbol,
            baseRate,
          })}
        </StyledInfoText>
        <StyledInfoText iconColor={IconColor.GRAY} discreet>
          {translate(
            'screens/payment',
            'This exchange rate is not guaranteed. The effective rate will be determined once the transactions have been received by DFX and the crypto assets can be delivered.',
          )}
        </StyledInfoText>
      </StyledVerticalStack>
    );
  }

  // The markup of the wallet design's details as before the wallet's own trade pages (their values are those of
  // walletFeeRows above); kept node for node, so no screen of the app changes with those pages.
  function renderStandaloneBreakdown() {
    const standaloneFee = (value: number | string) => `${formatQuoteValue(value)} ${feeCurrency.name}`;
    const standaloneMinFee = fees.min ? `, min. ${standaloneFee(fees.min)}` : '';
    const showBankFees = type !== TransactionType.SWAP;
    const standaloneBankFee =
      !showBankFees || (fees.bank == null && fees.bankFixed == null && fees.bankVariable == null)
        ? undefined
        : fees.bank ?? new BigNumber(fees.bankFixed ?? 0).plus(fees.bankVariable ?? 0).toFixed();
    const standaloneNetworkFee = new BigNumber(fees.network).plus(fees.networkStart ?? 0).toFixed();

    return (
      <StyledVerticalStack gap={2}>
        <div className="dfx-wallet-rate-breakdown dfx-wallet-rate-fees grid gap-1 w-full text-sm grid-cols-[10rem_1fr]">
          <div className="dfx-wallet-rate-fee-label text-dfxGray-800">
            {translate('screens/payment', 'DFX fee')}
          </div>
          <div className="dfx-wallet-rate-value">
            {standaloneFee(fees.dfx)} ({(fees.rate * 100).toFixed(2)}%{standaloneMinFee})
          </div>
          {fees.platform != null && (
            <>
              <div className="dfx-wallet-rate-fee-label text-dfxGray-800">
                {translate('screens/payment', 'Platform fee')}
              </div>
              <div className="dfx-wallet-rate-value">{standaloneFee(fees.platform)}</div>
            </>
          )}
          {standaloneBankFee != null && (
            <>
              <div className="dfx-wallet-rate-fee-label text-dfxGray-800">
                {translate('screens/payment', 'Bank fee')}
              </div>
              <strong className="dfx-wallet-rate-value">{standaloneFee(standaloneBankFee)}</strong>
            </>
          )}
          <div className="dfx-wallet-rate-fee-label text-dfxGray-800">
            {translate('screens/payment', 'Network fee')}
          </div>
          <div className="dfx-wallet-rate-value">{standaloneFee(standaloneNetworkFee)}</div>

          <div className="dfx-wallet-rate-fee-label dfx-wallet-rate-total-row text-dfxGray-800">
            {translate('screens/payment', 'Total fee')}
          </div>
          <strong className="dfx-wallet-rate-total-row dfx-wallet-rate-value">
            {standaloneFee(fees.total)}
          </strong>
        </div>

        {l1Replacement && (
          <div className="dfx-wallet-rate-layer-two-hint text-xs text-dfxGray-700 leading-tight">
            {translate(
              'screens/buy',
              'Use {{chain}} as a Layer 2 solution to benefit from lower transaction fees',
              { chain: l1Replacement },
            )}
          </div>
        )}
        <StyledInfoText iconColor={IconColor.GRAY} discreet>
          {translate(
            'screens/payment',
            'This exchange rate is not guaranteed. The effective rate will be determined once the transactions have been received by DFX and the crypto assets can be delivered.',
          )}
        </StyledInfoText>
      </StyledVerticalStack>
    );
  }

  const legacy = (
    <StyledCollapsible
      full
      label={translate('screens/payment', 'Exchange rate')}
      title={rateText}
    >
      {renderBreakdown()}
    </StyledCollapsible>
  );

  if (!walletDesign) return legacy;

  return (
    <WalletRateDisclosure rate={rateText}>
      {renderStandaloneBreakdown()}
    </WalletRateDisclosure>
  );
}
