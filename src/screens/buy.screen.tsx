import { Asset, Fiat, TransactionType, useFiat } from '@dfx.swiss/react';
import { Urls } from 'src/config/urls';
import {
  AssetIconVariant,
  IconColor,
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledDropdown,
  StyledHorizontalStack,
  StyledInfoText,
  StyledInput,
  StyledLink,
  StyledLoadingSpinner,
  StyledSearchDropdown,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import type { JSX } from 'react';
import { PaymentInformationContent } from 'src/components/payment/payment-info-buy';
import { useWindowContext } from 'src/contexts/window.context';
import { displayWalletAddress } from 'src/util/lnurl';
import { isProvisionalApproval } from 'src/util/provisional-approval';
import { ErrorHint } from '../components/error-hint';
import { ExchangeRate, UnavailableFeeDisclosure } from '../components/exchange-rate';
import type { WalletTradeMode } from '../components/home/wallet-trade';
import { ReceivingAddress } from '../components/order/receiving-address';
import { AddressSwitch } from '../components/payment/address-switch';
import { BuyCompletion } from '../components/payment/buy-completion';
import { PrivateAssetHint } from '../components/private-asset-hint';
import { QuoteErrorHint } from '../components/quote-error-hint';
import { QuoteRequestError } from '../components/quote-request-error';
import { SanctionHint } from '../components/sanction-hint';
import { TradeForm } from '../components/trade-form';
import { useLayoutContext } from '../contexts/layout.context';
import { useSettingsContext } from '../contexts/settings.context';
import { useWalletDesign } from '../contexts/wallet-design.context';
import { Address, Side, useBuyPage } from '../hooks/buy-page.hook';
import { useLayoutOptions } from '../hooks/layout-config.hook';

// The text of the wallet's buy page when the DFX API sells no asset on the wallet's chain, instead of an empty form.
export const WALLET_BUY_UNAVAILABLE = 'Buying into this wallet is not available yet.';

// The look of the page in every place that does not have the design of the standalone app (the widget, a frame, a brand
// of its own), and on the passkey wallet's own page /wallet/buy (`wallet`). What the page does is useBuyPage.
export default function BuyScreen({ wallet }: { wallet?: WalletTradeMode }): JSX.Element {
  const buy = useBuyPage(wallet);
  const { paymentInfo, kycError, errorMessage, customAmountError, isLoading, disclosedQuote } = buy;
  const { translate, translateError } = useSettingsContext();
  const { toDescription, toSymbol } = useFiat();
  const { width } = useWindowContext();
  const { rootRef } = useLayoutContext();
  const walletDesign = useWalletDesign();

  useLayoutOptions(
    {
      title: buy.title,
      textStart: true,
    },
    wallet === undefined,
  );

  const quoteDisclosure = disclosedQuote ? (
    <ExchangeRate
      exchangeRate={disclosedQuote.exchangeRate}
      rate={disclosedQuote.rate}
      fees={disclosedQuote.fees}
      feeCurrency={disclosedQuote.currency}
      from={disclosedQuote.currency}
      to={disclosedQuote.asset}
      steps={disclosedQuote.priceSteps}
      amountIn={disclosedQuote.amount}
      amountOut={disclosedQuote.estimatedAmount}
      type={TransactionType.BUY}
      walletDesign={walletDesign}
    />
  ) : null;

  return (
    <>
      {buy.showsSwitchScreen ? (
        <AddressSwitch onClose={(r) => (r ? buy.onAddressSwitch() : buy.onCloseSwitchScreen())} />
      ) : buy.completedPaymentInfo ? (
        // BuyCompletion treats a missing user as a spinner with no back button. Pass the raw context
        // value because an identity-filtered undefined would strand the customer here.
        <BuyCompletion
          user={buy.user}
          paymentInfo={buy.completedPaymentInfo}
          navigateOnClose={wallet === undefined}
          onClose={wallet?.onDone}
        />
      ) : buy.walletChainUnavailable ? (
        <p role="alert" className="w-full text-left text-dfxBlue-800" data-testid="wallet-trade-unavailable">
          {translate('screens/buy', WALLET_BUY_UNAVAILABLE)}
        </p>
      ) : (
        <TradeForm control={buy.control} rules={buy.rules} onSubmit={buy.handleFormSubmit} translate={translateError}>
          <StyledVerticalStack gap={8} full center className="dfx-wallet-trade-stack">
            {buy.availableCurrencies && buy.availableAssets && (
              <>
                <div className="dfx-wallet-amount-card">
                  <StyledVerticalStack gap={2} full className="dfx-wallet-amount-row">
                    <h2 className="text-dfxGray-700">{translate('screens/buy', 'You spend')}</h2>
                    <StyledHorizontalStack gap={1}>
                      <div className="flex-[3_1_9rem]">
                        <StyledInput
                          type="number"
                          placeholder="0.00"
                          prefix={buy.selectedCurrency && toSymbol(buy.selectedCurrency)}
                          name="amount"
                          forceError={customAmountError != null}
                          forceErrorMessage={customAmountError}
                          loading={isLoading === Side.SPEND}
                          disabled={isLoading === Side.SPEND}
                          full
                        />
                      </div>
                      <div className="flex-[1_0_9rem]">
                        <StyledDropdown<Fiat>
                          rootRef={rootRef}
                          name="currency"
                          placeholder={translate('general/actions', 'Select') + '...'}
                          items={buy.availableCurrencies}
                          labelFunc={(item) => item.name}
                          descriptionFunc={(item) => toDescription(item)}
                          full
                        />
                      </div>
                    </StyledHorizontalStack>
                  </StyledVerticalStack>

                  <StyledVerticalStack gap={2} full className="dfx-wallet-amount-row">
                    <h2 className="text-dfxGray-700">
                      {translate('screens/buy', buy.shownQuote?.rate === 1 ? 'You get' : 'You get about')}
                    </h2>
                    <StyledHorizontalStack gap={1}>
                      <div className="flex-[3_1_9rem]">
                        <StyledInput
                          type="number"
                          name="targetAmount"
                          loading={isLoading === Side.GET}
                          disabled={isLoading === Side.GET}
                          full
                        />
                      </div>
                      <div className="flex-[1_0_9rem]">
                        <StyledSearchDropdown<Asset>
                          rootRef={rootRef}
                          name="asset"
                          placeholder={translate('general/actions', 'Select') + '...'}
                          items={buy.availableAssets}
                          labelFunc={(item) => item.name}
                          assetIconFunc={(item) => item.name as AssetIconVariant}
                          descriptionFunc={(item) => item.description}
                          filterFunc={(item: Asset, search?: string | undefined) =>
                            !search || item.name.toLowerCase().includes(search.toLowerCase())
                          }
                          full
                        />
                      </div>
                    </StyledHorizontalStack>

                    {wallet ? null : !buy.hideTargetSelection ? (
                      <StyledDropdown<Address>
                        rootRef={rootRef}
                        name="address"
                        items={buy.addressItems}
                        labelFunc={(item) => displayWalletAddress(item.address, { width })}
                        descriptionFunc={(item) => item.label}
                        full
                        forceEnable
                      />
                    ) : buy.selectedAddress?.chain ? (
                      <ReceivingAddress address={buy.selectedAddress.address} blockchain={buy.selectedAddress.label} />
                    ) : null}
                  </StyledVerticalStack>

                  {walletDesign &&
                    (quoteDisclosure ? (
                      <div className="dfx-wallet-rate-card dfx-wallet-rate-card-inline w-full">{quoteDisclosure}</div>
                    ) : (
                      <UnavailableFeeDisclosure />
                    ))}
                </div>

                {isLoading && !paymentInfo ? (
                  <StyledVerticalStack center>
                    <StyledLoadingSpinner size={SpinnerSize.LG} />
                  </StyledVerticalStack>
                ) : (
                  <>
                    {buy.showsPriceEstimate && !walletDesign && quoteDisclosure}

                    {kycError && (
                      <QuoteErrorHint
                        type={TransactionType.BUY}
                        error={kycError}
                        message={buy.kycMessageOverride}
                        showAlreadyVerifiedLink={
                          !walletDesign || (buy.hasAuthenticatedCustomer && buy.canLinkVerifiedAccount)
                        }
                      />
                    )}

                    {buy.isUnrecognizedBlocked && (
                      <StyledVerticalStack center className="text-center" gap={4}>
                        <ErrorHint message={errorMessage as string} />
                        <StyledButton
                          width={StyledButtonWidth.FULL}
                          label={translate('screens/payment', 'Continue without personal IBAN')}
                          onClick={buy.onIgnoreUnrecognizedIban}
                          color={StyledButtonColor.STURDY_WHITE}
                        />
                      </StyledVerticalStack>
                    )}

                    {errorMessage && !buy.isUnrecognizedBlocked && (
                      <QuoteRequestError message={errorMessage} onRetry={buy.onRetry}>
                        {buy.isPersonalIbanUnavailable && (
                          <StyledButton
                            width={StyledButtonWidth.FULL}
                            label={translate('screens/payment', 'Show available IBAN')}
                            onClick={buy.onShowAvailableIban}
                            color={StyledButtonColor.STURDY_WHITE}
                          />
                        )}
                      </QuoteRequestError>
                    )}

                    {paymentInfo &&
                      !kycError &&
                      !errorMessage &&
                      !customAmountError &&
                      (buy.isHiddenPrivateAsset && buy.selectedAsset ? (
                        <PrivateAssetHint asset={buy.selectedAsset} />
                      ) : buy.needsPersonalIbanAcknowledgement ? (
                        <>
                          <StyledVerticalStack center className="text-center" gap={4}>
                            <StyledInfoText iconColor={IconColor.BLUE}>
                              {buy.personalIbanProviderVerificationFailed
                                ? translate(
                                    'screens/payment',
                                    'The personal IBAN response could not be verified for this offer. You can continue with the standard payment details, or cancel.',
                                  )
                                : buy.personalIbanMismatch}
                            </StyledInfoText>
                            <StyledButton
                              width={StyledButtonWidth.FULL}
                              label={translate('screens/payment', 'Continue without personal IBAN')}
                              onClick={buy.onContinueWithoutPersonalIban}
                              color={StyledButtonColor.STURDY_WHITE}
                            />
                          </StyledVerticalStack>
                        </>
                      ) : (
                        <>
                          {!walletDesign && quoteDisclosure}

                          <div>
                            <PaymentInformationContent
                              info={paymentInfo}
                              showBank={buy.showBank}
                              personalIbanProviderSwitch={buy.personalIbanProviderSwitch}
                            />
                          </div>
                          {isProvisionalApproval(paymentInfo) && (
                            <StyledInfoText iconColor={IconColor.BLUE}>
                              {translate(
                                'screens/payment',
                                'Your account is only provisionally approved. This allows you to make a deposit, but your crypto assets will only be delivered once your onboarding is complete.',
                              )}
                            </StyledInfoText>
                          )}
                          <SanctionHint />
                          {buy.showsFrickKycFallbackHint && (
                            <StyledInfoText iconColor={IconColor.BLUE}>
                              {translate(
                                'screens/payment',
                                'Your new Bank Frick IBAN requires KYC level 50 - we are showing your existing IBAN instead.',
                              )}
                            </StyledInfoText>
                          )}
                          {buy.showsPersonalIbanMismatch && (
                            <StyledInfoText iconColor={IconColor.BLUE}>{buy.personalIbanMismatch}</StyledInfoText>
                          )}
                          {buy.offersPersonalIban && (
                            <StyledVerticalStack gap={4}>
                              <h2 className="text-dfxBlue-800 text-center">
                                {translate('screens/payment', 'New: Personal IBAN in your own name!')}
                              </h2>
                              <StyledInfoText iconColor={IconColor.BLUE}>
                                {translate(
                                  'screens/payment',
                                  'Personal IBANs are in your own name, which means you make the transfer to yourself instead of DFX AG. Such transactions are often processed faster and more reliably by banks.',
                                )}
                              </StyledInfoText>
                              <StyledButton
                                width={StyledButtonWidth.FULL}
                                label={translate('screens/payment', 'Generate personal IBAN')}
                                onClick={() => buy.onCreatePersonalIban(paymentInfo.currency.name)}
                                color={StyledButtonColor.STURDY_WHITE}
                              />
                            </StyledVerticalStack>
                          )}
                          <div className="w-full leading-none">
                            <StyledLink
                              label={translate(
                                'screens/payment',
                                'Please note that by using this service you automatically accept our terms and conditions. The effective exchange rate is fixed when the money is received and processed by DFX.',
                              )}
                              url={Urls.termsAndConditions}
                              small
                              dark
                            />
                            {!isProvisionalApproval(paymentInfo) && (
                              <StyledButton
                                width={StyledButtonWidth.FULL}
                                label={translate('screens/buy', 'Click here once you have issued the transfer')}
                                onClick={buy.onConfirm}
                                disabled={!buy.isQuoteFinal}
                                isLoading={buy.isConfirming}
                                caps={false}
                                className="mt-4 dfx-wallet-primary-action"
                                color={walletDesign ? StyledButtonColor.BLUE : undefined}
                              />
                            )}
                          </div>
                        </>
                      ))}
                  </>
                )}
              </>
            )}
          </StyledVerticalStack>
        </TradeForm>
      )}
    </>
  );
}
