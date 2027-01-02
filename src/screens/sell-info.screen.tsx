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
  useAuthContext,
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
import {
  liveRetryDelay,
  publishLiveVersion,
  useLiveVersion,
  usePasskeyLiveUpdates,
} from 'src/components/home/wallet/passkey-live';
import { saleCancellationTitle } from 'src/components/home/wallet/passkey-outgoing';
import { useSubmittedPayment } from 'src/components/home/wallet/passkey-payment-status';
import { getOpenPasskey, subscribeOpenPasskey } from 'src/components/home/wallet/passkey-session';
import { FeatureFlags } from 'src/config/feature-flags';
import {
  endedNote,
  keptPaymentTxid,
  PAYMENT_MAY_HAVE_BEEN_SENT,
  paymentAlreadyOut,
  paymentCause,
  paymentFailure,
  prepareEnded,
  sentNotFinal,
  submitFailureCode,
} from 'src/components/home/wallet/passkey-submit';
import { WalletType, useWalletContext } from 'src/contexts/wallet.context';
import {
  compareSale,
  OPEN_SALE_WALLET_HINT,
  SALE_QUOTE_CHANGED,
  type SaleAsked,
  salePrepareEnded,
  SELL_FAILED_MANUAL,
  SELL_OFFER_INVALID,
  shownSale,
  WALLET_SELL_FAILED,
} from 'src/util/sell-failure';
import { forgetOpenSale, noteOpenSale, type OpenSale, openSaleKey, readOpenSale } from 'src/util/open-sale';
import { hasUserRejectedCode } from 'src/util/user-rejection';
import { useCountdown } from 'src/hooks/countdown.hook';
import { preparedAgainText, useReviewedPayment } from 'src/hooks/reviewed-payment.hook';
import { useTxHelper } from 'src/hooks/tx-helper.hook';
import { ErrorHint } from '../components/error-hint';
import { SellCompletion } from '../components/payment/sell-completion';
import { QuoteErrorHint } from '../components/quote-error-hint';
import { CloseType, useAppHandlingContext } from '../contexts/app-handling.context';
import { useSettingsContext } from '../contexts/settings.context';
import { useAppParams } from '../hooks/app-params.hook';
import { useAddressGuard } from '../hooks/guard.hook';
import { useLayoutOptions } from '../hooks/layout-config.hook';

// The tab is hidden or the browser offline: the page asks nothing then.
const awayFromPage = (): boolean => document.visibilityState === 'hidden' || navigator.onLine === false;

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
  const { session } = useAuthContext();
  const { sendTransaction, canSendTransaction, paymentOutcome } = useTxHelper();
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
  // The cause of a failed passkey payment, under the button (showPaymentFailure), and the payment that may be on its way:
  // the order it pays and its failure. It hides the button, and the page follows it (below).
  const [paymentError, setPaymentError] = useState<string>();
  // `restored`: found again after a reload or a return to the page (open-sale.ts), with the order as it was noted.
  const [openPayment, setOpenPayment] = useState<{ order: Sell; failure?: unknown; restored?: OpenSale }>();
  const paymentMayBeSent = openPayment !== undefined;
  const restored = openPayment?.restored;
  const saleKey = openSaleKey(session?.account, { assetIn, assetOut, amountIn, amountOut, externalTransactionId });
  // A Bitcoin payment that had to be prepared again waits here for the customer's confirmation of its fee.
  const reviewed = useReviewedPayment();
  // The order the running payment pays: the newest one, also for a payment that was prepared for an earlier click.
  const payingOrder = useRef<Sell | undefined>(undefined);
  // The questions for the sale of that order that have no answer yet.
  const [saleQuestions, setSaleQuestions] = useState(0);

  // The payment of this sale that is or may be out, from before the page was loaded: a sent one opens its completion, any
  // other is followed like one of this page, and no new order is asked for meanwhile (fetchData).
  useEffect(() => {
    const note = readOpenSale(saleKey);
    if (note?.sent) complete(note.order as Sell, note.txid);
    else if (note) setOpenPayment({ order: note.order as Sell, restored: note });
    // Another sale than the one that was found again.
    else if (restored) setOpenPayment(undefined);
  }, [saleKey]);

  // The page shows the completion of `order`, and a reload does the same for a payment that was noted.
  function complete(order: Sell, txid: string | undefined): void {
    const note = readOpenSale(saleKey);
    if (note) noteOpenSale(saleKey, { ...note, txid, sent: true });
    setSellTxId(txid);
    setConfirmedPaymentInfo(order);
    setPaymentError(undefined);
    setShowsCompletion(true);
  }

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
  // CONTRIBUTING.md, older than this page's wallet payments). No payment of the passkey wallet waits for this: the asking
  // stops while that wallet sends, for a payment that may be on its way (followed below) and with the completion. An
  // answer for an order the page no longer shows, or after one of these, is ignored.
  const walletSends = activeWallet === WalletType.PASSKEY && isProcessing;
  useEffect(() => {
    if (!paymentInfo || isLoading || walletSends || paymentMayBeSent || showsCompletion) return;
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
  }, [paymentInfo, isLoading, walletSends, paymentMayBeSent, showsCompletion]);

  // A payment of the passkey wallet is followed by wallet-api's row of its transaction (useSubmittedPayment below): after
  // its submit, and from the moment its outcome is unknown by the transaction it was prepared as. While the outcome is
  // unknown the DFX order is asked for its sale as well, whether the row can be read or not (the failure names no
  // transaction, or the wallet is locked and has no session to read with): whichever says first that the payment arrived
  // opens the completion. The order never names the transaction of the payment where it is known.
  const passkey = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const preparedTxid = keptPaymentTxid(openPayment?.failure) ?? restored?.txid;
  const rowTxid = activeWallet === WalletType.PASSKEY ? (showsCompletion ? sellTxId : preparedTxid) : undefined;
  const waits = paymentMayBeSent && !showsCompletion;
  const readsRow = waits && rowTxid !== undefined && passkey?.keys !== undefined;

  // The order is asked once when the page starts to wait and once for every announcement of the wallet's events
  // (wallet-api's stream, passkey-live.ts: `chain` announces what happens to the payment, `history` that the sale of the
  // DFX account changed), never by a timer. useSubmittedPayment opens that stream for the transaction it follows; without
  // one the page opens it itself.
  usePasskeyLiveUpdates(waits && rowTxid === undefined ? passkey?.token : undefined);
  const live = useLiveVersion();
  // The order that is asked for; none once its sale arrived, the completion opened or the page is gone. Only an answer
  // for it counts.
  const askedOrder = useRef<number | undefined>(undefined);
  // The repetition of a question that got no answer (below); a newer question takes its place.
  const saleRetry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    askedOrder.current = waits ? openPayment?.order.id : undefined;
    return () => {
      askedOrder.current = undefined;
      clearTimeout(saleRetry.current);
      saleRetry.current = undefined;
    };
  }, [openPayment, waits]);

  // 404 Not Found is the DFX API's answer that it has no sale of the order yet: the next announcement, return or click
  // asks again. A question that failed otherwise (no network, a 5xx) is no answer: a sale that was announced by exactly
  // that event would stay unseen until something else happens, so the question is repeated like a failed read of the
  // live updates (liveRetryDelay: a growing delay up to its maximum), until it is answered, while the tab is visible and
  // the browser online; the return of either asks anyway. A refusal of the session (401, 403) ends it: no repetition
  // changes that answer.
  function askSale(failures: number): void {
    const order = openPayment?.order;
    if (!order || askedOrder.current !== order.id) return;
    clearTimeout(saleRetry.current);
    saleRetry.current = undefined;
    setSaleQuestions((count) => count + 1);
    getTransactionByRequestId(order.id)
      .then((tx) => {
        if (askedOrder.current !== order.id) return;
        askedOrder.current = undefined;
        clearTimeout(saleRetry.current);
        saleRetry.current = undefined;
        // A known transaction stays the one the page shows and follows.
        complete(order, preparedTxid ?? tx.inputTxId);
      })
      .catch((error: unknown) => {
        if (askedOrder.current !== order.id) return;
        const status = (error as { statusCode?: unknown } | undefined)?.statusCode;
        if (status === 404 || status === 401 || status === 403) return;
        if (awayFromPage()) return;
        clearTimeout(saleRetry.current);
        saleRetry.current = setTimeout(() => {
          saleRetry.current = undefined;
          // Asked at the moment it fires: the tab may have been hidden or gone offline since it was scheduled.
          if (!awayFromPage()) askSale(failures + 1);
        }, liveRetryDelay(failures));
      })
      .finally(() => setSaleQuestions((count) => count - 1));
  }

  // A hidden tab and a lost network end a waiting repetition: the return of either asks at once, and a repetition left
  // over from before would be a second question for it.
  useEffect(() => {
    if (!waits) return;
    const left = () => {
      if (!awayFromPage()) return;
      clearTimeout(saleRetry.current);
      saleRetry.current = undefined;
    };
    window.addEventListener('offline', left);
    document.addEventListener('visibilitychange', left);
    return () => {
      window.removeEventListener('offline', left);
      document.removeEventListener('visibilitychange', left);
    };
  }, [waits]);

  function askForSale(): void {
    askSale(0);
  }

  useEffect(() => {
    if (waits) askForSale();
  }, [openPayment, waits, live]);

  // The events do not reach every such page: wallet-api may have the stream off or refuse it, its config may not answer
  // yet (passkey-live.ts reads it again), and a locked wallet has no session for it. The sale must not stay unseen then,
  // so the page asks once whenever the customer comes back to it (the window gets the focus, the tab shows again, the
  // network is back) and on the customer's own click ("Check again" below, in the place of the payment button, which stays
  // away). With an open wallet session the live updates announce each such return themselves, also without the stream, and
  // that announcement is the one question; the page listens itself only where they do not run, so that one return is never
  // two questions.
  const listens = waits && !(passkey?.token !== undefined && FeatureFlags.walletLiveUpdates);
  useEffect(() => {
    if (!listens) return;
    const shown = () => {
      if (document.visibilityState !== 'hidden') askForSale();
    };
    window.addEventListener('focus', askForSale);
    window.addEventListener('online', askForSale);
    document.addEventListener('visibilitychange', shown);
    return () => {
      window.removeEventListener('focus', askForSale);
      window.removeEventListener('online', askForSale);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [openPayment, listens]);

  // A payment found again has no signed transaction to submit again, so wallet-api is asked what became of it, with the
  // same questions as the order: once, and for every announcement, return and click. Only the wallet that paid can ask.
  // Its word that nothing was sent ends the payment for good, and the sale is offered anew.
  const wallet = restored?.wallet;
  const asksWallet = Boolean(waits && passkey?.keys && wallet && wallet === session?.address && canSendTransaction());
  useEffect(() => {
    if (!asksWallet || !openPayment || !restored?.prepareId) return;
    let ended = false;
    void paymentOutcome(restored.prepareId).then(({ txid, unsent }) => {
      if (ended) return;
      if (txid) complete(openPayment.order, txid);
      if (!unsent) return;
      forgetOpenSale(saleKey);
      setOpenPayment(undefined);
      fetchData();
    });
    return () => {
      ended = true;
    };
  }, [openPayment, asksWallet, live]);

  // A payment that may be on its way keeps its order: the page follows it, and a new quote would be another order.
  useEffect(() => {
    if (remainingSeconds <= 1 && !isProcessing && !showsCompletion && !paymentMayBeSent) fetchData();
  }, [remainingSeconds, isProcessing, showsCompletion]);

  useEffect(() => fetchData(), [asset, currency, bankAccount, amountIn, amountOut]);

  // The side the link names: the quote is asked by it, also at the confirmation (compareSale).
  const asked: SaleAsked = amountIn ? { amount: +amountIn } : { targetAmount: Number(amountOut) };

  function fetchData() {
    // A new order would be another sale next to the payment that is or may be out.
    if (readOpenSale(saleKey)) return;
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
    const answer = compareSale(newest, shownSale(shown, { account: iban }));
    // A payment that waits for its confirmation was prepared for the order shown before.
    if (answer !== 'same') reviewed.drop();
    switch (answer) {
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
        payingOrder.current = newest;
        const txid = await reviewed.pay(newest, (review) => sendTransaction(newest, { review, onSigning }));
        // The payment had to be prepared again: the page shows its fee, and the next click confirms exactly it.
        if (txid === undefined) return;
        noteOpenSale(saleKey, { ...readOpenSale(saleKey), order, wallet: session?.address, txid, sent: true });
        complete(order, txid);
        return;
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

  // From the customer's confirmation on the payment may go out, so it is noted before it is signed: a page that is loaded
  // again in the middle of it finds it.
  function onSigning(ids: { prepareId: string; txid: string }): void {
    if (payingOrder.current) noteOpenSale(saleKey, { order: payingOrder.current, wallet: session?.address, ...ids });
  }

  // The network can refuse a passkey payment after its submit: the completion then shows its open outcome, and the order
  // is not offered again (sentNotFinal).
  // A payment whose outcome is not known is followed as well, from the moment it failed, by the transaction it was
  // prepared as: wallet-api's row of it says that the payment was sent, and the completion opens with it. A failed read
  // of that row is repeated by the hook, and a later change reaches the page on wallet-api's live events.
  const sentPayment = useSubmittedPayment(rowTxid);
  const arrivedTxid = showsCompletion ? undefined : sentPayment?.txid;
  // A payment that is being or was cancelled pays nothing to DFX, also one that is completed here from wallet-api's row
  // after a lost submit: the completion shows that state instead of its success, and it decides over an open outcome.
  const cancelled = saleCancellationTitle(sentPayment);

  useEffect(() => {
    if (arrivedTxid === undefined || !openPayment) return;
    complete(openPayment.order, arrivedTxid);
  }, [arrivedTxid]);

  // The note of a payment ends with its completion: the customer closed it or left the page for another one of the app.
  // One whose outcome is open stays noted, as it can still be confirmed.
  const notFinal = !cancelled && sentNotFinal(sentPayment);
  const completed = useRef<string | undefined>(undefined);
  completed.current = showsCompletion && !notFinal ? saleKey : undefined;
  function forgetCompleted(): void {
    if (completed.current) forgetOpenSale(completed.current);
  }
  useEffect(() => forgetCompleted, []);

  // A failed wallet payment, as /sell shows it (sell.screen.tsx showPaymentFailure and showFinalFailure). A rejection
  // in the wallet keeps the customer on the order. The passkey wallet names the cause under the button and keeps the
  // order and its rate: wallet-api's sentence or the text of the error's code (the device's refusals before the
  // signature included), else the general failure; nothing was signed or sent, and the next click prepares a new
  // payment. A signed payment whose submit got no answer (submit-unknown) may be on its way, and one that wallet-api says
  // is out already is (paymentAlreadyOut): the sentence stays, and the button goes with the deposit address and its
  // instructions, so that no second payment follows; the page follows the payment of `order`, the one it pays
  // (openPayment), and shows the completion once wallet-api names it or its sale arrived. Another wallet shows the manual
  // transfer, whose Retry loads the order again.
  function showPaymentFailure(error: unknown, order: Sell): void {
    if (activeWallet === WalletType.PASSKEY) {
      // Only a payment that is or may be out outlives a reload; any other failure sent nothing.
      const mayBeOut = submitFailureCode(error) === 'submit-unknown' || paymentAlreadyOut(error);
      if (!mayBeOut) forgetOpenSale(saleKey);
      else if (!readOpenSale(saleKey)) {
        noteOpenSale(saleKey, { order, wallet: session?.address, txid: keptPaymentTxid(error) });
      }
    }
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
      setOpenPayment({ order, failure: error });
      return;
    }
    if (paymentAlreadyOut(error)) setOpenPayment({ order, failure: error });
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

  const paymentNotice = paymentError ?? (reviewed.again && preparedAgainText(translate, reviewed.again));

  // In the place of the payment button while the payment may be on its way: it sends nothing. One click asks the DFX API
  // once whether the sale arrived and, where wallet-api's row of the payment can be read, reads that row once: the live
  // version it raises is the question of both.
  const checkAgain = (
    <div className="pt-2 w-full leading-none">
      <StyledButton
        width={StyledButtonWidth.FULL}
        label={translate('screens/home', 'Check again')}
        onClick={() => (readsRow ? publishLiveVersion() : askForSale())}
        caps={false}
        className="mt-4"
        color={StyledButtonColor.STURDY_WHITE}
        isLoading={saleQuestions > 0}
      />
    </div>
  );

  return (
    <>
      {showsCompletion && confirmedPaymentInfo ? (
        <SellCompletion
          paymentInfo={confirmedPaymentInfo}
          navigateOnClose={false}
          txId={sellTxId}
          notFinal={notFinal}
          cancelled={cancelled}
          onClosed={forgetCompleted}
        />
      ) : restored ? (
        // No address and no payment button: the payment noted before the page was loaded may be out.
        <StyledVerticalStack gap={4} full>
          <div role="alert" className="text-left text-dfxBlue-800" data-testid="sell-info-open-payment">
            <p className="text-base font-bold">{translate('screens/home', PAYMENT_MAY_HAVE_BEEN_SENT)}</p>
            <p>
              {`${Utils.formatAmountCrypto(restored.order.amount)} ${restored.order.asset.name} → ${Utils.formatAmount(
                restored.order.estimatedAmount,
              )} ${restored.order.currency.name}`}
            </p>
            {!passkey?.keys && <p>{translate('screens/sell', OPEN_SALE_WALLET_HINT)}</p>}
          </div>
          {checkAgain}
        </StyledVerticalStack>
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
              {paymentMayBeSent ? null : !isLoading ? (
                <PaymentInformationContent
                  info={paymentInfo}
                  infoText={getPaymentInfoString(paymentInfo, bankAccount)}
                  showAmount={true}
                />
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
                {paymentMayBeSent && checkAgain}
                {paymentNotice && (
                  <p
                    role="alert"
                    className="pt-2 w-full text-left text-dfxRed-150"
                    data-testid="sell-info-payment-error"
                  >
                    {paymentNotice}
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
