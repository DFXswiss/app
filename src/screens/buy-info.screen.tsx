import {
  ApiError,
  Asset,
  Buy,
  BuyPaymentInfo,
  Fiat,
  FiatPaymentMethod,
  PersonalIbanProvider,
  TransactionError,
  TransactionType,
  Utils,
  useAsset,
  useAssetContext,
  useBuy,
  useFiat,
  useFiatContext,
  useUserContext,
} from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledInfoText,
  StyledLink,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useRef, useState } from 'react';
import { Urls } from 'src/config/urls';
import { PaymentInformationContent } from 'src/components/payment/payment-info-buy';
import { ErrorHint } from '../components/error-hint';
import { BuyCompletion } from '../components/payment/buy-completion';
import { QuoteErrorHint } from '../components/quote-error-hint';
import { CloseType, useAppHandlingContext } from '../contexts/app-handling.context';
import { useLayoutContext } from '../contexts/layout.context';
import { useSettingsContext } from '../contexts/settings.context';
import { useWalletContext } from '../contexts/wallet.context';
import { useAppParams } from '../hooks/app-params.hook';
import { useAddressGuard } from '../hooks/guard.hook';
import { useLayoutOptions } from '../hooks/layout-config.hook';
import { usePersonalIbanRows } from '../hooks/personal-iban-rows.hook';
import { usePersonalIbanSelection } from '../hooks/personal-iban.hook';
import { getKycErrorFromMessage } from '../util/api-error';
import { isProvisionalApproval } from '../util/provisional-approval';
import {
  canRequestPersonalIban,
  deriveEffectivePersonalIbanProvider,
  getPersonalIbanErrorMessage,
  getPersonalIbanKycMessage,
  getYapealAlternative,
  isExplicitPersonalIbanRequest,
  isKycRequiredMessage,
  isPersonalIbanApplicable,
  isUnrecognizedPersonalIbanSelector,
  isVerifiedFrickPersonalIbanResponse,
  isVerifiedYapealPersonalIbanResponse,
  personalIbanCurrencies,
  personalIbanMismatchSentence,
} from '../util/personal-iban';

export default function BuyInfoScreen(): JSX.Element {
  useAddressGuard();

  const { translate } = useSettingsContext();
  const { user, isUserLoading } = useUserContext();
  const {
    assetIn,
    assetOut,
    amountIn,
    amountOut,
    externalTransactionId,
    availableBlockchains,
  } = useAppParams();
  const {
    requestedPersonalIban,
    personalIban,
    customerIdentity,
    hasAuthenticatedCustomer,
  } = usePersonalIbanSelection();
  const { getAssets } = useAssetContext();
  const { getAsset } = useAsset();
  const { getCurrency } = useFiat();
  const { currencies, receiveFor } = useBuy();
  const { currencies: fiatCurrencies } = useFiatContext();
  const { closeServices, isEmbedded, canClose } = useAppHandlingContext();
  // Close hands the customer back to the partner (frame, widget or redirect); the app alone has nothing to close, and
  // its way back is the arrow at the top left (CONTRIBUTING.md, "Navigation: the way back").
  const partnerClose = isEmbedded || canClose;
  const { isInitialized: isWalletInitialized } = useWalletContext();
  const { scrollToTop } = useLayoutContext();
  const activeUser =
    user !== undefined && user.accountId === customerIdentity ? user : undefined;
  const isActiveUserLoading =
    isUserLoading || (hasAuthenticatedCustomer && activeUser === undefined);
  const {
    activePersonalIbans,
    personalIbanRowsSettled,
    userLoadTimedOut,
  } = usePersonalIbanRows(
    customerIdentity,
    hasAuthenticatedCustomer,
    isActiveUserLoading,
  );

  const [isLoading, setIsLoading] = useState(true);
  // Quote data and its sent provider are committed atomically and only remain active for the
  // customer identity that loaded them.
  const [paymentInfoState, setPaymentInfoState] = useState<{
    info: Buy;
    sentProvider: PersonalIbanProvider | undefined;
    identity: number | undefined;
  }>();
  const [showsCompletion, setShowsCompletion] = useState(false);
  const [completedPaymentInfo, setCompletedPaymentInfo] = useState<{
    info: Buy;
    identity: number | undefined;
  }>();
  const [asset, setAsset] = useState<Asset>();
  const [currency, setCurrency] = useState<Fiat>();
  const [customAmountError, setCustomAmountError] = useState<string>();
  const [errorMessage, setErrorMessage] = useState<string>();
  const [personalIbanProviderUnavailable, setPersonalIbanProviderUnavailable] = useState<{
    value: true;
    identity: number | undefined;
  }>();
  const [kycError, setKycError] = useState<TransactionError>();
  const [kycMessageOverride, setKycMessageOverride] = useState<string>();
  // Bumps to re-run the guarded fetch from the Retry button without a second unguarded code path.
  const [retryToken, setRetryToken] = useState(0);
  // Explicit acknowledgement before showing ordinary details when the selector is set but
  // inapplicable or the Frick response failed compatibility checks (A2 / B1 / C1).
  const [continueWithoutPersonalIban, setContinueWithoutPersonalIban] = useState<{
    value: boolean;
    identity: number | undefined;
  }>();
  // Suppress an unrecognized selector so the customer can continue with an ordinary quote (A3).
  const [suppressPersonalIban, setSuppressPersonalIban] = useState<{
    value: boolean;
    identity: number | undefined;
  }>();
  // Selector acknowledgement and suppression only apply to the account that chose them. The
  // identity check closes the same-commit race in which the quote effect can run before the
  // selector-scoped reset has committed after an in-place account switch.
  const activeContinueWithoutPersonalIban =
    continueWithoutPersonalIban !== undefined &&
    continueWithoutPersonalIban.identity === customerIdentity
      ? continueWithoutPersonalIban.value
      : false;
  const activeSuppressPersonalIban =
    suppressPersonalIban !== undefined && suppressPersonalIban.identity === customerIdentity
      ? suppressPersonalIban.value
      : false;
  const [providerOverride, setProviderOverride] = useState<{
    provider: PersonalIbanProvider;
    identity: number | undefined;
  }>();
  // An override only applies to the account it was chosen for; a stale override from a
  // since-swapped account must never leak into a newer account's provider derivation. This
  // closes a race where the quote-load effect can run in the same commit as a still-pending
  // providerOverride reset.
  const activeProviderOverride =
    providerOverride !== undefined && providerOverride.identity === customerIdentity
      ? providerOverride.provider
      : undefined;
  const [automaticFrickSuppressed, setAutomaticFrickSuppressed] = useState<{
    value: boolean;
    identity: number | undefined;
  }>();
  const activeAutomaticFrickSuppressed =
    automaticFrickSuppressed !== undefined &&
    automaticFrickSuppressed.identity === customerIdentity
      ? automaticFrickSuppressed.value
      : false;
  const [frickKycFallbackHint, setFrickKycFallbackHint] = useState<{
    value: boolean;
    identity: number | undefined;
  }>();
  const activeFrickKycFallbackHint =
    frickKycFallbackHint !== undefined &&
    frickKycFallbackHint.identity === customerIdentity
      ? frickKycFallbackHint.value
      : false;
  const activeCompletedPaymentInfo =
    completedPaymentInfo !== undefined && completedPaymentInfo.identity === customerIdentity
      ? completedPaymentInfo.info
      : undefined;
  const activePersonalIbanProviderUnavailable =
    personalIbanProviderUnavailable !== undefined &&
    personalIbanProviderUnavailable.identity === customerIdentity &&
    personalIbanProviderUnavailable.value;
  const activePaymentInfoState =
    paymentInfoState !== undefined && paymentInfoState.identity === customerIdentity
      ? paymentInfoState
      : undefined;
  const paymentInfo = activePaymentInfoState?.info;
  const sentPersonalIbanProvider = activePaymentInfoState?.sentProvider;

  const quoteGeneration = useRef(0);
  const customerIdentityRef = useRef(customerIdentity);
  customerIdentityRef.current = customerIdentity;

  const effectivePersonalIban = activeSuppressPersonalIban ? undefined : personalIban;
  const personalIbanSelector = activeSuppressPersonalIban
    ? undefined
    : requestedPersonalIban;
  // the currencies the API offers a personal IBAN for (GET /fiat); undefined until the list has loaded
  const personalIbanCurrencyNames = personalIbanCurrencies(fiatCurrencies);
  const displayedFrickCurrencyList = (personalIbanCurrencyNames ?? []).join(', ');
  const isPersonalIbanEligible = isPersonalIbanApplicable(
    currency?.name,
    FiatPaymentMethod.BANK,
    personalIbanCurrencyNames,
  );
  // The API decides whether the account may hold a personal IBAN (capability canRequestPersonalIban of /v2/user);
  // no user yet means no.
  const personalIbanAllowed = activeUser !== undefined && canRequestPersonalIban(activeUser);
  // Raw hook value (ignores local suppression state) - see buy.screen.tsx for why.
  const hasRequestedPersonalIbanSelector = requestedPersonalIban !== undefined;
  const hasApplicableExplicitPersonalIbanRequest =
    isPersonalIbanEligible &&
    isExplicitPersonalIbanRequest(personalIbanSelector);
  const shouldWaitForApplicableExplicitCustomer =
    hasApplicableExplicitPersonalIbanRequest &&
    (!isWalletInitialized || !hasAuthenticatedCustomer);
  // The row list only matters for the automatic Frick-default branch (no explicit override or
  // URL/widget selector, eligible currency, KYC permits Frick or is still loading, not already
  // retried this generation) - gating any other request would delay an unrelated quote.
  // The row list decides the default provider, so the first quote must not race it; a failed load
  // resolves the gate immediately via the empty list from the usePersonalIbanRows hook.
  const shouldWaitForPersonalIbanRows =
    hasAuthenticatedCustomer &&
    isPersonalIbanEligible &&
    activeProviderOverride === undefined &&
    !hasRequestedPersonalIbanSelector &&
    !activeAutomaticFrickSuppressed &&
    ((isActiveUserLoading && !userLoadTimedOut) ||
      (!isActiveUserLoading && personalIbanAllowed && !personalIbanRowsSettled));

  // The customer's existing, still-payable Yapeal row for the selected currency, if any.
  const yapealAlternative = getYapealAlternative(activePersonalIbans, currency?.name);

  // Same explicit decision tree as buy.screen.tsx - see the detailed comments there.
  const effectiveProvider = deriveEffectivePersonalIbanProvider({
    providerOverride: activeProviderOverride,
    hasRequestedPersonalIbanSelector,
    personalIban: effectivePersonalIban,
    hasYapealAlternative: yapealAlternative !== undefined,
    isUserLoading: isActiveUserLoading,
    personalIbanAllowed,
    automaticFrickSuppressed: activeAutomaticFrickSuppressed,
  });
  const requestPersonalIbanProvider = isPersonalIbanEligible ? effectiveProvider : undefined;

  // default params
  useEffect(() => {
    const blockchains = availableBlockchains ?? [];
    const blockchainAssets = getAssets(blockchains, { buyable: true, comingSoon: false });

    if (!asset) setAsset(getAsset(blockchainAssets, assetOut));
  }, [assetOut, getAsset, getAssets]);

  useEffect(() => {
    setProviderOverride(undefined);
    setAutomaticFrickSuppressed(undefined);
    setFrickKycFallbackHint(undefined);
    setShowsCompletion(false);
    setCompletedPaymentInfo(undefined);
  }, [customerIdentity]);

  useEffect(() => {
    if (!currency) setCurrency(getCurrency(currencies, assetIn));
  }, [assetIn, getCurrency, currencies]);

  // Reset acknowledgement / suppression when the account, live selector or quote inputs change.
  useEffect(() => {
    setContinueWithoutPersonalIban(undefined);
    setSuppressPersonalIban(undefined);
  }, [requestedPersonalIban, asset, currency, amountIn, amountOut, customerIdentity]);

  // The provider-switch override and Frick fallback state must not survive a selector or
  // currency change - otherwise a stale override could silently apply to an unrelated quote.
  useEffect(() => {
    setProviderOverride(undefined);
    setAutomaticFrickSuppressed(undefined);
    setFrickKycFallbackHint(undefined);
  }, [requestedPersonalIban, currency]);

  // Race-protected quote fetch: a stale response must never overwrite a newer one after
  // personalIban / inputs change at runtime (widget attribute, browser back/forward).
  useEffect(() => {
    let isRunning = true;
    const generation = ++quoteGeneration.current;
    const loadingCustomerIdentity = customerIdentity;
    setPersonalIbanProviderUnavailable(undefined);

    if (shouldWaitForApplicableExplicitCustomer || shouldWaitForPersonalIbanRows) {
      setPaymentInfoState(undefined);
      setErrorMessage(undefined);
      setPersonalIbanProviderUnavailable(undefined);
      setKycError(undefined);
      setKycMessageOverride(undefined);
      setIsLoading(false);
      return () => {
        isRunning = false;
      };
    }

    if (!(asset && currency && (amountIn || amountOut))) {
      const inputIsComplete = (amountIn || amountOut) && assetIn && assetOut;
      if (!inputIsComplete) setErrorMessage('Missing required information');
      return () => {
        isRunning = false;
      };
    }

    setErrorMessage(undefined);
    setPersonalIbanProviderUnavailable(undefined);
    setKycError(undefined);
    setKycMessageOverride(undefined);
    setPaymentInfoState(undefined);

    // Feature-specific errors apply only to a request that actually carried the provider.
    // personalIbanSelector keeps the raw requested value even when ineligible or unrecognized;
    // effectivePersonalIban reflects an explicitly recognized Frick selector (subject to
    // suppression), but is NOT filtered by currency/payment-method eligibility — that check
    // (isPersonalIbanEligible) is computed separately and re-applied at each call site above.
    const personalIbanErrorApplies = requestPersonalIbanProvider !== undefined;

    if (isUnrecognizedPersonalIbanSelector(personalIbanSelector)) {
      const personalIbanErrorText = getPersonalIbanErrorMessage(
        'PersonalIbanProviderUnsupported',
        personalIbanCurrencyNames,
      );
      setPaymentInfoState(undefined);
      setErrorMessage(
        personalIbanErrorText
          ? translate('screens/payment', personalIbanErrorText, { currencies: displayedFrickCurrencyList })
          : translate('screens/payment', 'The requested personal IBAN provider is not recognized.'),
      );
      setIsLoading(false);
      return () => {
        isRunning = false;
      };
    }

    const request: BuyPaymentInfo = {
      asset,
      currency,
      externalTransactionId,
      ...(requestPersonalIbanProvider !== undefined
        ? { personalIbanProvider: requestPersonalIbanProvider }
        : {}),
    };
    if (amountIn) {
      request.amount = +amountIn;
    } else {
      request.targetAmount = Number(amountOut);
    }

    setIsLoading(true);
    receiveFor(request)
      .then((buy) => {
        if (
          !isRunning ||
          generation !== quoteGeneration.current ||
          customerIdentityRef.current !== loadingCustomerIdentity
        )
          return;
        const validatedBuy = validateBuy(buy);
        setPaymentInfoState(
          validatedBuy === undefined
            ? undefined
            : {
                info: validatedBuy,
                sentProvider: request.personalIbanProvider,
                identity: loadingCustomerIdentity,
              },
        );
      })
      .catch((error: ApiError) => {
        if (
          !isRunning ||
          generation !== quoteGeneration.current ||
          customerIdentityRef.current !== loadingCustomerIdentity
        )
          return;
        setPaymentInfoState(undefined);

        // The client snapshot allowed the automatic Frick default, but the authoritative server
        // rejected it with KycRequired. Retry without a selector and keep a visible hint instead
        // of showing the blocking KYC screen; see buy.screen.tsx for the detailed rationale.
        const isAutoFrickDefaultRequest =
          requestPersonalIbanProvider === PersonalIbanProvider.FRICK &&
          !activeAutomaticFrickSuppressed &&
          activeProviderOverride === undefined &&
          requestedPersonalIban === undefined;
        if (isAutoFrickDefaultRequest && isKycRequiredMessage(error.message)) {
          setAutomaticFrickSuppressed({ value: true, identity: loadingCustomerIdentity });
          setFrickKycFallbackHint({ value: true, identity: loadingCustomerIdentity });
          setKycError(undefined);
          setKycMessageOverride(undefined);
          setErrorMessage(undefined);
          return;
        }

        // KycRequired with an actual selector → action-capable KYC path + feature explanation (A3/B3).
        if (personalIbanErrorApplies && isKycRequiredMessage(error.message)) {
          setKycError(TransactionError.KYC_REQUIRED);
          setKycMessageOverride(translate('screens/payment', getPersonalIbanKycMessage()));
          setErrorMessage(undefined);
          return;
        }
        const personalIbanErrorText = personalIbanErrorApplies
          ? getPersonalIbanErrorMessage(error.message, personalIbanCurrencyNames)
          : undefined;
        if (personalIbanErrorText) {
          setErrorMessage(
            translate('screens/payment', personalIbanErrorText, { currencies: displayedFrickCurrencyList }),
          );
          if (error.message?.includes('PersonalIbanProviderNotAvailable') === true) {
            setPersonalIbanProviderUnavailable({
              value: true,
              identity: loadingCustomerIdentity,
            });
          }
        } else {
          const kycErrorFromMessage = getKycErrorFromMessage(error.message);
          if (kycErrorFromMessage) {
            setKycError(kycErrorFromMessage);
            setKycMessageOverride(undefined);
          } else {
            setErrorMessage(error.message ?? 'Unknown error');
          }
        }
      })
      .finally(() => {
        if (isRunning && generation === quoteGeneration.current) setIsLoading(false);
      });

    return () => {
      isRunning = false;
    };
  }, [
    asset,
    currency,
    amountIn,
    amountOut,
    effectivePersonalIban,
    effectiveProvider,
    requestPersonalIbanProvider,
    personalIbanSelector,
    shouldWaitForApplicableExplicitCustomer,
    shouldWaitForPersonalIbanRows,
    retryToken,
    activeProviderOverride,
    requestedPersonalIban,
    yapealAlternative,
    activeAutomaticFrickSuppressed,
    customerIdentity,
  ]);

  function validateBuy(buy: Buy): Buy | undefined {
    setCustomAmountError(undefined);
    setKycError(undefined);
    setKycMessageOverride(undefined);

    if (isProvisionalApproval(buy)) return buy;

    switch (buy.error) {
      case TransactionError.AMOUNT_TOO_LOW:
        setCustomAmountError(
          translate('screens/payment', 'Entered amount is below minimum deposit of {{amount}} {{currency}}', {
            amount: Utils.formatAmount(buy.minVolume),
            currency: buy.currency.name,
          }),
        );
        return undefined;

      case TransactionError.AMOUNT_TOO_HIGH:
        setCustomAmountError(
          translate('screens/payment', 'Entered amount is above maximum deposit of {{amount}} {{currency}}', {
            amount: Utils.formatAmount(buy.maxVolume),
            currency: buy.currency.name,
          }),
        );
        return;

      case TransactionError.LIMIT_EXCEEDED:
      case TransactionError.KYC_REQUIRED:
      case TransactionError.KYC_DATA_REQUIRED:
      case TransactionError.KYC_REQUIRED_INSTANT:
      case TransactionError.BANK_TRANSACTION_MISSING:
      case TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING:
      case TransactionError.VIDEO_IDENT_REQUIRED:
      case TransactionError.NATIONALITY_NOT_ALLOWED:
      case TransactionError.IBAN_CURRENCY_MISMATCH:
      case TransactionError.PAYMENT_METHOD_NOT_ALLOWED:
      case TransactionError.TRADING_NOT_ALLOWED:
      case TransactionError.RECOMMENDATION_REQUIRED:
      case TransactionError.EMAIL_REQUIRED:
        setKycError(buy.error);
        return undefined;
    }

    return buy;
  }

  function handleContinueWithoutPersonalIban() {
    if (personalIbanProviderVerificationFailed) {
      // Discard an unverifiable provider-backed response before fetching standard details.
      // Together these state changes suppress URL, toggle and automatic-default provider paths.
      setPaymentInfoState(undefined);
      setContinueWithoutPersonalIban(undefined);
      setSuppressPersonalIban({ value: true, identity: customerIdentity });
      setProviderOverride(undefined);
      setAutomaticFrickSuppressed({ value: true, identity: customerIdentity });
    } else {
      // Inapplicable offers were already requested without a selector.
      setContinueWithoutPersonalIban({ value: true, identity: customerIdentity });
    }
  }

  function onSubmit(info: Buy): void {
    setCompletedPaymentInfo({ info, identity: customerIdentity });
    setShowsCompletion(true);
    scrollToTop();
  }

  function onSwitchPersonalIbanProvider(provider: PersonalIbanProvider) {
    setProviderOverride({ provider, identity: customerIdentity });
    setAutomaticFrickSuppressed(undefined);
    setFrickKycFallbackHint(undefined);
  }

  function handleShowAvailableIban() {
    setPaymentInfoState(undefined);
    setErrorMessage(undefined);
    setPersonalIbanProviderUnavailable(undefined);
    setContinueWithoutPersonalIban(undefined);
    setProviderOverride(undefined);
    if (requestedPersonalIban !== undefined) {
      setSuppressPersonalIban({ value: true, identity: customerIdentity });
    }
    setAutomaticFrickSuppressed({ value: true, identity: customerIdentity });
  }

  const verifiedFrick =
    paymentInfo != null &&
    sentPersonalIbanProvider === PersonalIbanProvider.FRICK &&
    isVerifiedFrickPersonalIbanResponse(paymentInfo);
  const verifiedYapeal =
    paymentInfo != null &&
    sentPersonalIbanProvider === PersonalIbanProvider.YAPEAL &&
    isVerifiedYapealPersonalIbanResponse(paymentInfo);
  const hasVerifiedYapealResponse =
    paymentInfo != null && isVerifiedYapealPersonalIbanResponse(paymentInfo);
  const personalIbanProviderVerificationFailed =
    paymentInfo != null &&
    ((sentPersonalIbanProvider === PersonalIbanProvider.FRICK && !verifiedFrick) ||
      (sentPersonalIbanProvider === PersonalIbanProvider.YAPEAL && !verifiedYapeal));
  const showBank = verifiedFrick;

  const switchTarget: PersonalIbanProvider | undefined =
    verifiedFrick && yapealAlternative !== undefined
      ? PersonalIbanProvider.YAPEAL
      : hasVerifiedYapealResponse &&
        sentPersonalIbanProvider !== PersonalIbanProvider.FRICK &&
        personalIbanAllowed
      ? PersonalIbanProvider.FRICK
      : undefined;

  // A selector not used for this offer (inapplicable currency/method), or a provider-backed
  // response that failed compatibility verification, requires explicit acknowledgement.
  const needsPersonalIbanAcknowledgement =
    paymentInfo != null &&
    !activeContinueWithoutPersonalIban &&
    ((personalIbanSelector !== undefined &&
      !isPersonalIbanApplicable(paymentInfo.currency.name, FiatPaymentMethod.BANK, personalIbanCurrencyNames) &&
      !isPersonalIbanApplicable(currency?.name, FiatPaymentMethod.BANK, personalIbanCurrencyNames)) ||
      personalIbanProviderVerificationFailed);

  const isUnrecognizedBlocked =
    isUnrecognizedPersonalIbanSelector(personalIbanSelector) &&
    errorMessage != null;
  const showsActiveCompletion = showsCompletion && activeCompletedPaymentInfo !== undefined;

  useLayoutOptions({ textStart: true });

  return (
    <>
      {showsActiveCompletion && activeCompletedPaymentInfo ? (
        // BuyCompletion treats a missing user as a spinner with no back button. Pass the raw context
        // value because an identity-filtered undefined would strand the customer here.
        <BuyCompletion
          user={user}
          paymentInfo={activeCompletedPaymentInfo}
          navigateOnClose={false}
        />
      ) : isUnrecognizedBlocked ? (
        <StyledVerticalStack center className="text-center" gap={4}>
          <ErrorHint message={errorMessage} />
          <StyledButton
            width={StyledButtonWidth.FULL}
            label={translate('screens/payment', 'Continue without personal IBAN')}
            onClick={() =>
              setSuppressPersonalIban({ value: true, identity: customerIdentity })
            }
            color={StyledButtonColor.STURDY_WHITE}
          />
          {partnerClose && (
            <StyledButton
              width={StyledButtonWidth.FULL}
              label={translate('general/actions', 'Close')}
              onClick={() => closeServices({ type: CloseType.CANCEL }, false)}
            />
          )}
        </StyledVerticalStack>
      ) : errorMessage ? (
        <StyledVerticalStack center className="text-center">
          <ErrorHint message={errorMessage} />

          {activePersonalIbanProviderUnavailable && (
            <StyledButton
              width={StyledButtonWidth.FULL}
              label={translate('screens/payment', 'Show available IBAN')}
              onClick={handleShowAvailableIban}
              color={StyledButtonColor.STURDY_WHITE}
            />
          )}

          <StyledButton
            width={StyledButtonWidth.MIN}
            label={translate('general/actions', 'Retry')}
            onClick={() => setRetryToken((t) => t + 1)}
            className="mt-4"
            color={StyledButtonColor.STURDY_WHITE}
          />
          {partnerClose && (
            <StyledButton
              width={StyledButtonWidth.FULL}
              label={translate('general/actions', 'Close')}
              onClick={() => closeServices({ type: CloseType.CANCEL }, false)}
            />
          )}
        </StyledVerticalStack>
      ) : isLoading ? (
        <div className="mt-4">
          <StyledLoadingSpinner size={SpinnerSize.LG} />
        </div>
      ) : customAmountError ? (
        <>
          <StyledInfoText invertedIcon>{customAmountError}</StyledInfoText>
          {partnerClose && (
            <StyledButton
              width={StyledButtonWidth.FULL}
              label={translate('general/actions', 'Close')}
              onClick={() => closeServices({ type: CloseType.CANCEL }, false)}
            />
          )}
        </>
      ) : kycError ? (
        <QuoteErrorHint type={TransactionType.BUY} error={kycError} message={kycMessageOverride} />
      ) : needsPersonalIbanAcknowledgement ? (
        <StyledVerticalStack center className="text-center" gap={4}>
          <StyledInfoText invertedIcon>
            {personalIbanProviderVerificationFailed
              ? translate(
                  'screens/payment',
                  'The personal IBAN response could not be verified for this offer. You can continue with the standard payment details, or cancel.',
                )
              : translate(
                  'screens/payment',
                  personalIbanMismatchSentence(personalIbanCurrencyNames),
                  { currencies: displayedFrickCurrencyList },
                )}
          </StyledInfoText>
          <StyledButton
            width={StyledButtonWidth.FULL}
            label={translate('screens/payment', 'Continue without personal IBAN')}
            onClick={handleContinueWithoutPersonalIban}
            color={StyledButtonColor.STURDY_WHITE}
          />
          {partnerClose && (
            <StyledButton
              width={StyledButtonWidth.FULL}
              label={translate('general/actions', 'Close')}
              onClick={() => closeServices({ type: CloseType.CANCEL }, false)}
            />
          )}
        </StyledVerticalStack>
      ) : (
        paymentInfo && (
          <>
            <PaymentInformationContent
              info={paymentInfo}
              showBank={showBank}
              personalIbanProviderSwitch={
                switchTarget === undefined
                  ? undefined
                  : {
                      target: switchTarget,
                      onSwitch: onSwitchPersonalIbanProvider,
                    }
              }
            />

            {isProvisionalApproval(paymentInfo) && (
              <StyledInfoText invertedIcon>
                {translate(
                  'screens/payment',
                  'Your account is only provisionally approved. This allows you to make a deposit, but your crypto assets will only be delivered once your onboarding is complete.',
                )}
              </StyledInfoText>
            )}

            {activeFrickKycFallbackHint && (
              <StyledInfoText invertedIcon>
                {translate(
                  'screens/payment',
                  'Your new Bank Frick IBAN requires KYC level 50 - we are showing your existing IBAN instead.',
                )}
              </StyledInfoText>
            )}

            {effectivePersonalIban !== undefined &&
              !isPersonalIbanApplicable(paymentInfo.currency.name, FiatPaymentMethod.BANK, personalIbanCurrencyNames) && (
                <StyledInfoText invertedIcon>
                  {translate(
                    'screens/payment',
                    personalIbanMismatchSentence(personalIbanCurrencyNames),
                    { currencies: displayedFrickCurrencyList },
                  )}
                </StyledInfoText>
              )}

            <div className="pt-4 leading-none">
              <StyledLink
                label={translate(
                  'screens/payment',
                  'Please note that by using this service you automatically accept our terms and conditions. The effective exchange rate is fixed when the money is received and processed by DFX.',
                )}
                url={Urls.termsAndConditions}
                small
                dark
              />
            </div>

            {!isProvisionalApproval(paymentInfo) && (
              <StyledButton
                width={StyledButtonWidth.FULL}
                label={translate('screens/buy', 'Click here once you have issued the transfer')}
                onClick={() => onSubmit(paymentInfo)}
                caps={false}
                className="mt-4"
              />
            )}
          </>
        )
      )}
    </>
  );
}
