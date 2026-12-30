import {
  Asset,
  AssetCategory,
  CustodyOrderPaymentInfo,
  Fiat,
  FiatPaymentMethod,
  TransactionError,
  TransactionType,
} from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLink,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import React, { useEffect, useMemo, useState } from 'react';
import { Urls } from 'src/config/urls';
import { useOrderUIContext } from 'src/contexts/order-ui.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useAppParams } from 'src/hooks/app-params.hook';
import { AmountError, OrderType } from 'src/hooks/order.hook';
import { isAsset } from 'src/util/utils';
import { ExchangeRate } from '../exchange-rate';
import { PrivateAssetHint } from '../private-asset-hint';
import { QuoteErrorHint } from '../quote-error-hint';
import { SanctionHint } from '../sanction-hint';
import { PaymentInfoContent } from './payment-info-content';

export interface PaymentInfoProps {
  className?: string;
  orderType: OrderType;
  isLoading: boolean;
  paymentInfo?: CustodyOrderPaymentInfo;
  paymentMethod?: FiatPaymentMethod;
  sourceAsset: Asset | Fiat;
  targetAsset: Asset | Fiat;
  errorMessage?: string;
  amountError?: AmountError;
  kycError?: TransactionError;
  confirmButtonLabel?: string;
  retry: () => void;
  confirmPayment: () => Promise<void>;
}

export const PaymentInfo = React.memo(function PaymentInfoComponent({
  className,
  orderType,
  isLoading,
  paymentInfo,
  paymentMethod,
  errorMessage,
  amountError,
  kycError,
  sourceAsset,
  targetAsset,
  confirmButtonLabel,
  retry,
  confirmPayment,
}: PaymentInfoProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { flags } = useAppParams();
  const { setPaymentNameForm } = useOrderUIContext();

  const localRef = React.useRef<HTMLDivElement>(null);

  const [isProcessingCardPayment, setIsProcessingCardPayment] = useState(false);

  useEffect(() => {
    if (paymentInfo && localRef.current) {
      localRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [paymentInfo]);

  const privateAssets = useMemo(
    () => [sourceAsset, targetAsset].filter((a) => a && isAsset(a) && a.category === AssetCategory.PRIVATE),
    [sourceAsset, targetAsset],
  );

  function onCardBuy(info: CustodyOrderPaymentInfo) {
    if (info.error === TransactionError.NAME_REQUIRED) {
      setPaymentNameForm(true);
    } else if (info?.buyInfos?.paymentLink && info.isValid) {
      setIsProcessingCardPayment(true);
      window.location.href = info.buyInfos.paymentLink;
    }
  }

  const isBankWire = paymentMethod !== FiatPaymentMethod.CARD;

  return (
    <div ref={localRef}>
      <StyledVerticalStack center className={className}>
        {isLoading && !paymentInfo ? (
          <StyledLoadingSpinner size={SpinnerSize.LG} />
        ) : (
          <>
            {kycError && <QuoteErrorHint type={TransactionType.BUY} error={kycError} />}

            {errorMessage && (
              <StyledVerticalStack center className="text-center">
                <p className="text-dfxGray-800 text-sm">{errorMessage}</p>
                <StyledButton
                  width={StyledButtonWidth.MIN}
                  label={translate('general/actions', 'Retry')}
                  onClick={retry}
                  className="mt-4"
                  color={StyledButtonColor.STURDY_WHITE}
                />
              </StyledVerticalStack>
            )}

            {paymentInfo &&
              !kycError &&
              !errorMessage &&
              !amountError?.hideInfos &&
              targetAsset &&
              (privateAssets?.length && !flags?.includes('private') ? (
                <PrivateAssetHint asset={privateAssets[0] as Asset} />
              ) : (
                <StyledVerticalStack className="text-left" gap={4}>
                  <ExchangeRate
                    exchangeRate={paymentInfo.exchangeRate}
                    rate={paymentInfo.rate}
                    fees={paymentInfo.fees}
                    feeCurrency={sourceAsset}
                    from={sourceAsset}
                    to={targetAsset}
                    steps={paymentInfo.priceSteps}
                    amountIn={paymentInfo.amount}
                    amountOut={paymentInfo.estimatedAmount}
                    type={TransactionType.BUY}
                  />

                  <>
                    {isBankWire && orderType !== OrderType.SWAP && paymentInfo?.buyInfos && (
                      <PaymentInfoContent info={paymentInfo} />
                    )}
                    <SanctionHint />
                    <div className="w-full text-center leading-none">
                      <StyledLink
                        label={translate(
                          'screens/payment',
                          'Please note that by using this service you automatically accept our terms and conditions. The effective exchange rate is fixed when the money is received and processed by DFX.',
                        )}
                        url={Urls.termsAndConditions}
                        small
                        dark
                      />
                      {orderType === OrderType.SWAP ? (
                        <StyledButton
                          width={StyledButtonWidth.FULL}
                          label={translate('screens/swap', 'Confirm swap')}
                          onClick={confirmPayment}
                          className="mt-4"
                        />
                      ) : isBankWire ? (
                        <StyledButton
                          width={StyledButtonWidth.FULL}
                          label={
                            confirmButtonLabel ??
                            translate('screens/buy', 'Click here once you have issued the transfer')
                          }
                          onClick={confirmPayment}
                          className="mt-4"
                          caps={false}
                        />
                      ) : (
                        <StyledButton
                          width={StyledButtonWidth.FULL}
                          label={translate('general/actions', 'Next')}
                          onClick={() => onCardBuy(paymentInfo)}
                          isLoading={isProcessingCardPayment}
                          className="mt-4"
                        />
                      )}
                    </div>
                  </>
                </StyledVerticalStack>
              ))}
          </>
        )}
      </StyledVerticalStack>
    </div>
  );
});
