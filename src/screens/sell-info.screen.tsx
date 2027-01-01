import {
  ApiError,
  Asset,
  BankAccount,
  Fiat,
  Sell,
  SellPaymentInfo,
  TransactionError,
  TransactionType,
  Utils,
  Validations,
  useAsset,
  useAssetContext,
  useBankAccount,
  useBankAccountContext,
  useFiat,
  useSell,
  useTransaction,
} from '@dfx.swiss/react';
import { Urls } from 'src/config/urls';
import {
  AlignContent,
  IconColor,
  SpinnerSize,
  SpinnerVariant,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledDataTable,
  StyledDataTableRow,
  StyledInfoText,
  StyledInfoTextSize,
  StyledLink,
  StyledLoadingSpinner,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { BankAccountParamConfirmation } from 'src/components/payment/bank-account-param-confirmation';
import { PaymentInformationContent } from 'src/components/payment/payment-info-sell';
import { useLiveVersion, usePasskeyLiveUpdates } from 'src/components/home/wallet/passkey-live';
import { FeatureFlags } from 'src/config/feature-flags';
import { getOpenPasskey, subscribeOpenPasskey } from 'src/components/home/wallet/passkey-session';
import {
  endedNote,
  PAYMENT_MAY_HAVE_BEEN_SENT,
  paymentAlreadyOut,
  paymentCause,
  paymentFailure,
  prepareEnded,
  submitFailureCode,
} from 'src/components/home/wallet/passkey-submit';
import { WalletType, useWalletContext } from 'src/contexts/wallet.context';
import {
  compareSale,
  SALE_QUOTE_CHANGED,
  type SaleAsked,
  salePrepareEnded,
  SELL_FAILED_MANUAL,
  SELL_OFFER_INVALID,
  shownSale,
  WALLET_SELL_FAILED,
} from 'src/util/sell-failure';
import { hasUserRejectedCode } from 'src/util/user-rejection';
import { useCountdown } from 'src/hooks/countdown.hook';
import { useTxHelper } from 'src/hooks/tx-helper.hook';
import { ErrorHint } from '../components/error-hint';
import { SellCompletion } from '../components/payment/sell-completion';
import { QuoteErrorHint } from '../components/quote-error-hint';
import { CloseType, useAppHandlingContext } from '../contexts/app-handling.context';
import { useSettingsContext } from '../contexts/settings.context';
import { useAppParams } from '../hooks/app-params.hook';
import { useAddressGuard } from '../hooks/guard.hook';
import { useLayoutOptions } from '../hooks/layout-config.hook';

export default function SellInfoScreen(): JSX.Element {
  useAddressGuard();

  const { allowedCountries, translate } = useSettingsContext();
  const { bankAccounts } = useBankAccountContext();
  const { getAccount } = useBankAccount();
  const {
    assetIn,
    assetOut,
    amountIn,
    amountOut,
    bankAccount: bankAccountParam,
    externalTransactionId,
    availableBlockchains,
  } = useAppParams();
  const { getAssets } = useAssetContext();
  const { getAsset } = useAsset();
  const { getCurrency } = useFiat();
  const { currencies, receiveFor } = useSell();
  const { closeServices, isEmbedded, canClose } = useAppHandlingContext();
  // Close hands the customer back to the partner (frame, widget or redirect); the app alone has nothing to close, and
  // its way back is the arrow at the top left (CONTRIBUTING.md, "Navigation: the way back").
  const partnerClose = isEmbedded || canClose;
  const { sendTransaction, canSendTransaction } = useTxHelper();
  const { activeWallet } = useWalletContext();
  const { getTransactionByRequestId } = useTransaction();
  const { timer, remainingSeconds, startTimer } = useCountdown();

  const [isLoading, setIsLoading] = useState(true);
  const [paymentInfo, setPaymentInfo] = useState<Sell>();
  const [showsCompletion, setShowsCompletion] = useState(false);
  const [confirmedPaymentInfo, setConfirmedPaymentInfo] = useState<Sell>();
  const [asset, setAsset] = useState<Asset>();
  const [currency, setCurrency] = useState<Fiat>();
  const [bankAccount, setBankAccount] = useState<BankAccount>();
  const [customAmountError, setCustomAmountError] = useState<string>();
  const [errorMessage, setErrorMessage] = useState<string>();
  const [kycError, setKycError] = useState<TransactionError>();
  const [isProcessing, setIsProcessing] = useState(false);
  const [sellTxId, setSellTxId] = useState<string>();
  // The cause of a failed passkey payment, under the button (showPaymentFailure), and the order whose payment may be
  // on its way, which hides the button.
  const [paymentError, setPaymentError] = useState<string>();
  const [mayBeSentOrder, setMayBeSentOrder] = useState<Sell>();
  const paymentMayBeSent = mayBeSentOrder !== undefined;
  // A payment of the passkey wallet that may be on its way is followed by the wallet's events (wallet-api's stream,
  // passkey-live.ts), which this page opens for as long as it waits: `chain` announces what happens to the payment and
  // `history` that the sale of the DFX account changed. Each announcement raises the live version.
  const passkey = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const liveToken = paymentMayBeSent && !showsCompletion ? passkey?.token : undefined;
  usePasskeyLiveUpdates(liveToken);
  const live = useLiveVersion();
  // The order whose payment the page follows by those events; none once its sale arrived or the page is gone.
  const followedOrder = useRef<number | undefined>(undefined);
  // The questions for the sale of that order that have no answer yet.
  const [saleQuestions, setSaleQuestions] = useState(0);

  // default params
  useEffect(() => {
    const blockchains = availableBlockchains ?? [];
    const blockchainAssets = getAssets(blockchains, { sellable: true, comingSoon: false });

    if (!asset) setAsset(getAsset(blockchainAssets, assetIn));
  }, [assetIn, getAsset, getAssets]);

  useEffect(() => {
    if (!currency) setCurrency(getCurrency(currencies, assetOut));
  }, [assetOut, getCurrency, currencies]);

  // The `bank-account` link parameter is unsigned: an IBAN that is not on the account is added only after the
  // customer confirms it (BankAccountParamConfirmation below), never by the link alone (SEC-077).
  useEffect(() => {
    if (bankAccountParam && bankAccounts !== undefined) {
      const account = getAccount(bankAccounts, bankAccountParam);
      if (account) {
        setBankAccount(account);
      } else {
        const ibanIsValid = Validations.Iban(allowedCountries).validate(bankAccountParam);
        if (ibanIsValid !== true) setErrorMessage(`Invalid IBAN: ${ibanIsValid}`);
      }
    }
  }, [bankAccountParam, getAccount, bankAccounts, allowedCountries]);

  const bankAccountParamToConfirm =
    !bankAccount &&
    bankAccountParam &&
    bankAccounts !== undefined &&
    !getAccount(bankAccounts, bankAccountParam) &&
    Validations.Iban(allowedCountries).validate(bankAccountParam) === true
      ? bankAccountParam
      : undefined;

  useEffect(() => {
    if (!paymentInfo || isLoading) return;
    const priceTimestamp = new Date(paymentInfo.timestamp);
    const expiration = priceTimestamp.setMinutes(priceTimestamp.getMinutes() + 15);
    startTimer(new Date(expiration));
  }, [paymentInfo, isLoading]);

  // A transfer by hand to the deposit address of the shown order, from whatever wallet: the DFX API announces no
  // change of an order to this page, so the page asks whether the sale arrived (a known defect against the event rule,
  // CONTRIBUTING.md, older than this page's wallet payments). No payment of the passkey wallet waits for this: one that
  // may be on its way is followed by the wallet's events below, and the asking ends then. It also ends with the
  // completion, and an answer for an order the page no longer shows, or after the completion, is ignored.
  useEffect(() => {
    if (!paymentInfo || isLoading || paymentMayBeSent || showsCompletion) return;
    let ended = false;
    const checkTransactionInterval = setInterval(() => {
      getTransactionByRequestId(paymentInfo.id)
        .then((tx) => {
          if (ended) return;
          ended = true;
          clearInterval(checkTransactionInterval);
          setSellTxId(tx.inputTxId);
          setConfirmedPaymentInfo(paymentInfo);
          setShowsCompletion(true);
        })
        .catch(() => {
          // ignore 404 Not Found
        });
    }, 5000);

    return () => {
      ended = true;
      clearInterval(checkTransactionInterval);
    };
  }, [paymentInfo, isLoading, paymentMayBeSent, showsCompletion]);

  // The payment of the passkey wallet that may be on its way: the page asks the DFX API for its sale once when it
  // starts to wait and once for every announcement of the wallet's events, never by a timer. An answer counts only
  // while the page still follows that order.
  useEffect(() => {
    followedOrder.current = showsCompletion ? undefined : mayBeSentOrder?.id;
    return () => {
      followedOrder.current = undefined;
    };
  }, [mayBeSentOrder, showsCompletion]);

  function askForSale(order: Sell): void {
    if (followedOrder.current !== order.id) return;
    setSaleQuestions((count) => count + 1);
    getTransactionByRequestId(order.id)
      .then((tx) => {
        if (followedOrder.current !== order.id) return;
        followedOrder.current = undefined;
        setSellTxId(tx.inputTxId);
        setConfirmedPaymentInfo(order);
        setShowsCompletion(true);
      })
      .catch(() => {
        // 404 Not Found: the DFX API has no sale of this order yet; the next announcement asks again.
      })
      .finally(() => setSaleQuestions((count) => count - 1));
  }

  useEffect(() => {
    if (!mayBeSentOrder || showsCompletion) return;
    askForSale(mayBeSentOrder);
  }, [mayBeSentOrder, live, showsCompletion]);

  // The wallet's events do not reach every such page: wallet-api may have the stream off or refuse it, its config may
  // not answer yet (passkey-live.ts reads it again), and a locked wallet has no session for it. The sale of the payment
  // must not stay unseen then, so the page asks once whenever the customer comes back to it (the window gets the
  // focus, the tab shows again, the network is back) and on the customer's own click ("Check again" below, in the
  // place of the payment button, which stays away). None of this is a timer. With an open wallet session the live
  // updates above announce each such return themselves, also without the stream, and that announcement is the one
  // question; the page listens itself only where they do not run, so that one return is never two questions.
  const liveAnnouncesReturn = liveToken !== undefined && FeatureFlags.walletLiveUpdates;
  useEffect(() => {
    if (!mayBeSentOrder || showsCompletion || liveAnnouncesReturn) return;
    const order = mayBeSentOrder;
    const ask = () => askForSale(order);
    const shown = () => {
      if (document.visibilityState !== 'hidden') ask();
    };
    window.addEventListener('focus', ask);
    window.addEventListener('online', ask);
    document.addEventListener('visibilitychange', shown);
    return () => {
      window.removeEventListener('focus', ask);
      window.removeEventListener('online', ask);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [mayBeSentOrder, showsCompletion, liveAnnouncesReturn]);

  // A payment that may be on its way keeps its order: the page follows it, and a new quote would be another order.
  useEffect(() => {
    if (remainingSeconds <= 1 && !isProcessing && !showsCompletion && !paymentMayBeSent) fetchData();
  }, [remainingSeconds, isProcessing]);

  useEffect(() => fetchData(), [asset, currency, bankAccount, amountIn, amountOut]);

  // The side the link names: the quote is asked by it, also at the confirmation (compareSale).
  const asked: SaleAsked = amountIn ? { amount: +amountIn } : { targetAmount: Number(amountOut) };

  function fetchData() {
    if (!(asset && currency && bankAccount && (amountIn || amountOut))) {
      const inputIsComplete = (amountIn || amountOut) && assetIn && assetOut && bankAccountParam;
      !inputIsComplete && setErrorMessage('Missing required information');
      return;
    }

    setErrorMessage(undefined);

    const request: SellPaymentInfo = {
      ...asked,
      asset,
      currency,
      iban: bankAccount?.iban,
      externalTransactionId,
      exactPrice: true,
    };

    setIsLoading(true);
    receiveFor(request)
      .then(validateSell)
      .then(setPaymentInfo)
      .catch((error: ApiError) => {
        setPaymentInfo(undefined);
        setErrorMessage(error.message ?? 'Unknown error');
      })
      .finally(() => setIsLoading(false));
  }

  function validateSell(sell: Sell): Sell | undefined {
    setCustomAmountError(undefined);
    setKycError(undefined);

    switch (sell.error) {
      case TransactionError.AMOUNT_TOO_LOW:
        setCustomAmountError(
          translate('screens/payment', 'Entered amount is below minimum deposit of {{amount}} {{currency}}', {
            amount: Utils.formatAmountCrypto(sell.minVolume),
            currency: sell.asset.name,
          }),
        );
        return undefined;

      case TransactionError.AMOUNT_TOO_HIGH:
        setCustomAmountError(
          translate('screens/payment', 'Entered amount is above maximum deposit of {{amount}} {{currency}}', {
            amount: Utils.formatAmountCrypto(sell.maxVolume),
            currency: sell.asset.name,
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
      case TransactionError.TAX_RESIDENCE_REQUIRED:
        setKycError(sell.error);
        return undefined;
    }

    // The passkey wallet never pays an order that is no valid offer, so the page shows none it has no text for.
    if (activeWallet === WalletType.PASSKEY && (!sell.isValid || sell.error)) {
      setErrorMessage(translate('screens/sell', SELL_OFFER_INVALID));
      return undefined;
    }

    return sell;
  }

  // The passkey wallet pays only the order the page shows: it asks the DFX API for the newest quote of the sale and
  // compares it with what the customer sees (compareSale). Undefined: nothing may be sent, and the page says why.
  async function newestOrder(shown: Sell): Promise<Sell | undefined> {
    const { asset, currency } = shown;
    const iban = bankAccount?.iban;
    let newest: Sell;
    try {
      newest = await receiveFor({ ...asked, asset, currency, iban, externalTransactionId, exactPrice: true });
    } catch (error) {
      // No payment was started: the DFX API's answer to the quote, as for the page's own quote request.
      setPaymentInfo(undefined);
      setErrorMessage((error as ApiError).message ?? 'Unknown error');
      return undefined;
    }
    switch (compareSale(newest, shownSale(shown, { account: iban }))) {
      case 'same':
        return newest;

      // The page shows exactly the compared order. Loading it once more could answer yet another price.
      case 'changed':
        setPaymentError(translate('screens/sell', SALE_QUOTE_CHANGED));
        setPaymentInfo(newest);
        return undefined;

      case 'refused':
        setPaymentInfo(validateSell(newest));
        return undefined;

      // Another sale than the one on the page: it is not taken over. Retry loads the order from the link again.
      case 'other':
        setPaymentInfo(undefined);
        setErrorMessage(translate('screens/sell', SALE_QUOTE_CHANGED));
        return undefined;
    }
  }

  async function handleNext(paymentInfo: Sell): Promise<void> {
    if (canSendTransaction() && !activeWallet) {
      closeServices({ type: CloseType.SELL, isComplete: false, sell: paymentInfo }, false);
      return;
    }

    setIsProcessing(true);
    setPaymentError(undefined);

    let order = paymentInfo;
    try {
      if (activeWallet === WalletType.PASSKEY && canSendTransaction()) {
        const newest = await newestOrder(paymentInfo);
        if (!newest) return;
        // The page shows and follows the order that is paid.
        order = newest;
        setPaymentInfo(newest);
      }
      if (canSendTransaction()) await sendTransaction(order).then(setSellTxId);
      setConfirmedPaymentInfo(order);
      setShowsCompletion(true);
    } catch (error) {
      showPaymentFailure(error, order);
    } finally {
      setIsProcessing(false);
    }
  }

  // A failed wallet payment, as /sell shows it (sell.screen.tsx showPaymentFailure and showFinalFailure). A rejection
  // in the wallet keeps the customer on the order. The passkey wallet names the cause under the button and keeps the
  // order and its rate: wallet-api's sentence or the text of the error's code (the device's refusals before the
  // signature included), else the general failure; nothing was signed or sent, and the next click prepares a new
  // payment. A signed payment whose submit got no answer (submit-unknown) may be on its way, and one that wallet-api says
  // is out already is (paymentAlreadyOut): the sentence stays, and the button goes with the deposit address and its
  // instructions, so that no second payment follows; the page follows `order`, the one that payment pays, by the
  // wallet's events and shows the completion once its sale arrived (mayBeSentOrder). Another wallet shows the manual
  // transfer, whose Retry loads the order again.
  function showPaymentFailure(error: unknown, order: Sell): void {
    if (hasUserRejectedCode(error)) return;
    if (activeWallet !== WalletType.PASSKEY) {
      setErrorMessage(translate('screens/sell', SELL_FAILED_MANUAL));
      return;
    }
    if (prepareEnded(error)) {
      setPaymentError(salePrepareEnded(translate, endedNote(error)));
      return;
    }
    if (submitFailureCode(error) === 'submit-unknown') {
      // No sentence of wallet-api here: it may ask to try again, and this page has no button for that.
      setPaymentError(translate('screens/home', PAYMENT_MAY_HAVE_BEEN_SENT));
      setMayBeSentOrder(order);
      return;
    }
    if (paymentAlreadyOut(error)) setMayBeSentOrder(order);
    if (submitFailureCode(error)) {
      setPaymentError(translate('screens/home', paymentFailure(error).text));
      return;
    }
    const cause = paymentCause(error);
    setPaymentError(cause ? translate('screens/home', cause) : translate('screens/sell', WALLET_SELL_FAILED));
  }

  function getPaymentInfoString(paymentInfo: Sell, selectedBankAccount: BankAccount): string {
    return (
      paymentInfo &&
      selectedBankAccount &&
      translate('screens/payment', 'Please send the specified amount to the address below.')
    );
  }

  useLayoutOptions({ textStart: true });

  return (
    <>
      {showsCompletion && confirmedPaymentInfo ? (
        <SellCompletion paymentInfo={confirmedPaymentInfo} navigateOnClose={false} txId={sellTxId} />
      ) : errorMessage ? (
        <StyledVerticalStack center className="text-center">
          <ErrorHint message={errorMessage} />

          <StyledButton
            width={StyledButtonWidth.MIN}
            label={translate('general/actions', 'Retry')}
            onClick={fetchData}
            className="mt-4"
            color={StyledButtonColor.STURDY_WHITE}
          />
        </StyledVerticalStack>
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
        <QuoteErrorHint type={TransactionType.SELL} error={kycError} />
      ) : bankAccountParamToConfirm ? (
        <BankAccountParamConfirmation iban={bankAccountParamToConfirm} onConfirmed={setBankAccount} />
      ) : !paymentInfo ? (
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      ) : (
        bankAccount &&
        paymentInfo && (
          <>
            <StyledVerticalStack gap={8} full>
              <StyledVerticalStack gap={1} full>
                <StyledDataTable
                  label={translate('screens/payment', 'Transaction Details')}
                  alignContent={AlignContent.RIGHT}
                  showBorder
                  minWidth={false}
                >
                  <StyledDataTableRow label={translate('screens/payment', 'Amount')} isLoading={isLoading}>
                    {`${paymentInfo.estimatedAmount.toFixed(2)} ${paymentInfo.currency.name}`}
                  </StyledDataTableRow>
                  <StyledDataTableRow
                    label={`${translate('screens/payment', 'Beneficiary bank account')} (${translate(
                      'screens/payment',
                      'IBAN',
                    )})`}
                  >
                    {Utils.formatIban(paymentInfo.beneficiary.iban)}
                  </StyledDataTableRow>
                  {paymentInfo.beneficiary.name && (
                    <StyledDataTableRow label={translate('screens/payment', 'Beneficiary name')}>
                      {paymentInfo.beneficiary.name}
                    </StyledDataTableRow>
                  )}
                </StyledDataTable>
                <StyledInfoText
                  textSize={StyledInfoTextSize.XS}
                  iconColor={IconColor.GRAY}
                  isLoading={!(timer.minutes > 0 || timer.seconds > 0)}
                  discreet
                >
                  {translate(
                    'screens/payment',
                    'The exchange rate of {{rate}} {{currency}}/{{asset}} is fixed for {{timer}}, after which it will be recalculated.',
                    {
                      rate: Utils.formatAmount(1 / paymentInfo.rate),
                      currency: paymentInfo.currency.name,
                      asset: paymentInfo.asset.name,
                      timer: `${timer.minutes}m ${timer.seconds}s`,
                    },
                  )}
                </StyledInfoText>
              </StyledVerticalStack>

              {/* No address and no transfer by hand next to a payment that is out already or may be: it would pay twice. */}
              {!isLoading ? (
                !paymentMayBeSent && (
                  <PaymentInformationContent
                    info={paymentInfo}
                    infoText={getPaymentInfoString(paymentInfo, bankAccount)}
                    showAmount={true}
                  />
                )
              ) : (
                <div className="flex w-full items-center justify-center">
                  <StyledLoadingSpinner size={SpinnerSize.LG} variant={SpinnerVariant.LIGHT_MODE} />
                </div>
              )}
            </StyledVerticalStack>

            {!isLoading && (
              <>
                <div className="pt-2 w-full leading-none">
                  <StyledLink
                    label={translate(
                      'screens/payment',
                      'Please note that by using this service you automatically accept our terms and conditions.',
                    )}
                    url={Urls.termsAndConditions}
                    small
                    dark
                  />
                </div>

                {canSendTransaction() && !paymentMayBeSent && (
                  <div className="pt-2 w-full leading-none">
                    <StyledButton
                      width={StyledButtonWidth.FULL}
                      label={translate('screens/sell', 'Complete transaction in your wallet')}
                      onClick={() => handleNext(paymentInfo)}
                      caps={false}
                      className="mt-4"
                      isLoading={isProcessing}
                    />
                  </div>
                )}
                {/* In the place of the payment button while the payment may be on its way: it sends nothing, it only
                    asks the DFX API once whether the sale arrived. */}
                {mayBeSentOrder && (
                  <div className="pt-2 w-full leading-none">
                    <StyledButton
                      width={StyledButtonWidth.FULL}
                      label={translate('screens/home', 'Check again')}
                      onClick={() => askForSale(mayBeSentOrder)}
                      caps={false}
                      className="mt-4"
                      color={StyledButtonColor.STURDY_WHITE}
                      isLoading={saleQuestions > 0}
                    />
                  </div>
                )}
                {paymentError && (
                  <p
                    role="alert"
                    className="pt-2 w-full text-left text-dfxRed-150"
                    data-testid="sell-info-payment-error"
                  >
                    {paymentError}
                  </p>
                )}
              </>
            )}
          </>
        )
      )}
    </>
  );
}
