import {
  ApiError,
  Asset,
  AssetCategory,
  BankAccount,
  Blockchain,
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
  useFiat,
  useSell,
  useSessionContext,
} from '@dfx.swiss/react';
import {
  AssetIconVariant,
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledDropdown,
  StyledHorizontalStack,
  StyledInput,
  StyledLink,
  StyledLoadingSpinner,
  StyledSearchDropdown,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useRef, useState, type JSX } from 'react';
import { FieldPath, FieldPathValue, useForm, useWatch } from 'react-hook-form';
import { BankAccountSelector } from 'src/components/order/bank-account-selector';
import { AddressSwitch } from 'src/components/payment/address-switch';
import { PaymentInformationContent } from 'src/components/payment/payment-info-sell';
import { PrivateAssetHint } from 'src/components/private-asset-hint';
import { addressLabel } from 'src/config/labels';
import { Urls } from 'src/config/urls';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useWindowContext } from 'src/contexts/window.context';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { AlreadyVerifiedLink } from '../components/already-verified-link';
import { ExchangeRate, UnavailableFeeDisclosure } from '../components/exchange-rate';
import { SellCompletion } from '../components/payment/sell-completion';
import { QuoteErrorHint } from '../components/quote-error-hint';
import { QuoteRequestError, SESSION_EXPIRED_ERROR } from '../components/quote-request-error';
import { SanctionHint } from '../components/sanction-hint';
import { SellAddressCheckHint } from '../components/sell-address-check-hint';
import { useAppHandlingContext } from '../contexts/app-handling.context';
import { AssetBalance } from '../contexts/balance.context';
import { useSettingsContext } from '../contexts/settings.context';
import { WalletType, useWalletContext } from '../contexts/wallet.context';
import { TradeForm } from '../components/trade-form';
import type { WalletTradeMode } from '../components/home/wallet-trade';
import { useWalletDesign } from '../contexts/wallet-design.context';
import { useAppParams } from '../hooks/app-params.hook';
import { useBlockchain } from '../hooks/blockchain.hook';
import useDebounce from '../hooks/debounce.hook';
import { useAddressGuard } from '../hooks/guard.hook';
import { useCustomerUser } from '../hooks/customer-user.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { useTxHelper } from '../hooks/tx-helper.hook';
import {
  defaultSellAmount,
  exceedsSellBalance,
  filterSellAssets,
  offeredSellAssets,
  receiveSellQuote,
  SELL_FORM_LOAD_FAILED,
  sellBalance,
  sellQuoteFailure,
  sellQuoteProblem,
  useSellLists,
  useSellPayment,
  WALLET_SELL_UNAVAILABLE,
} from '../hooks/sell-shared.hook';
import { saleCancellationTitle } from '../components/home/wallet/passkey-outgoing';
import {
  PAYMENT_RESUBMIT_HINT,
  paymentFailure,
  sentNotFinal,
  submitFailureCode,
} from '../components/home/wallet/passkey-submit';
import { customerKycCapabilities } from '../util/customer-kyc-capability.util';
import { displayWalletAddress } from '../util/lnurl';
import {
  SALE_QUOTE_CHANGED,
  type SaleAnswer,
  type SaleAsked,
  SELL_OFFER_INVALID,
  shownSale,
} from '../util/sell-failure';

// The texts of the wallet's sell page and of a form that could not load, shared with the wallet's own sale.
export { SELL_FORM_LOAD_FAILED, WALLET_SELL_FAILED, WALLET_SELL_UNAVAILABLE } from '../hooks/sell-shared.hook';

enum Side {
  SPEND = 'SPEND',
  GET = 'GET',
}

interface Address {
  address: string;
  label: string;
  chain?: Blockchain;
}

interface FormData {
  bankAccount: BankAccount;
  currency: Fiat;
  asset: Asset;
  amount: string;
  targetAmount: string;
  address: Address;
}

interface CustomAmountError {
  key: string;
  defaultValue: string;
  interpolation?: Record<string, string | number> | undefined;
  hideInfos: boolean;
}

interface ValidatedData extends SellPaymentInfo {
  sideToUpdate?: Side;
}

// `wallet`: the form on the passkey wallet's own page /wallet/sell. The open wallet pays the sell itself after the
// customer confirms (useTxHelper, paid through wallet-api), so the page shows no deposit address, no QR code and no
// manual transfer, and leaves the layout and the session guard to the wallet around it.
export default function SellScreen({ wallet }: { wallet?: WalletTradeMode }): JSX.Element {
  useAddressGuard('/login', wallet === undefined);

  const { translate, translateError, currency: prefCurrency } = useSettingsContext();
  const { isInitialized, isHandingOff } = useAppHandlingContext();
  const { logout } = useSessionContext();
  const { session, isLoggedIn } = useAuthContext();
  const { width } = useWindowContext();
  const { blockchain: walletBlockchain, activeWallet, switchBlockchain } = useWalletContext();
  const { getBalances, canSendTransaction } = useTxHelper();
  const { assets, assetsLoading, getAssets } = useAssetContext();
  const { getAsset, isSameAsset } = useAsset();
  const { navigate } = useNavigation();
  const {
    assets: assetFilter,
    assetIn,
    assetOut,
    amountIn,
    amountOut,
    blockchain,
    externalTransactionId,
    flags,
    setParams,
    hideTargetSelection,
    availableBlockchains,
  } = useAppParams();
  const { toDescription, getCurrency, getDefaultCurrency } = useFiat();
  const { receiveFor } = useSell();
  const { toString } = useBlockchain();
  const { rootRef } = useLayoutContext();
  const walletDesign = useWalletDesign();
  const customerIdentity = typeof session?.account === 'number' ? session.account : undefined;
  const hasAuthenticatedCustomer = customerIdentity !== undefined && isLoggedIn;
  // The API decides whether the account may still be linked to a verified one (canLinkVerifiedAccount of /v2/user); a
  // missing or malformed field hides the link. The user of the session's account (useCustomerUser) answers both whether
  // it is known and what it allows, as for AlreadyVerifiedLink itself: the SDK's user of an account left behind neither
  // hides nor shows the link.
  const { user: customerUser, isSettled: isCustomerUserSettled } = useCustomerUser();
  const canLinkVerifiedAccount = isCustomerUserSettled && customerKycCapabilities(customerUser).canLinkVerifiedAccount;

  // The app-wide bank accounts (BankAccountContext) load only when a DFX session starts, keep a failed load silent and
  // stay as they are when a sign-in replaces an open session of another DFX account, as the passkey wallet's own DFX
  // sign-in does. The app-wide currencies (FiatContext) load once when the app starts and keep a failure silent too.
  // So the wallet's page, and every page after Try again, loads the bank accounts of the signed-in DFX account itself,
  // and the screen loads the currencies itself when the app has none (useSellLists). While a list is missing the page
  // shows a spinner, and when a load failed it says so with Try again, instead of a page without its form.
  const { bankAccounts, sellableCurrencies, formLoadFailed, usesOwnAccounts, reload, addAccount } = useSellLists(
    wallet !== undefined,
  );

  const [availableAssets, setAvailableAssets] = useState<Asset[]>();
  // On the wallet's page, once the DFX API's assets have loaded: none of them is sold on the wallet's chain. Read from
  // the asset context in this render, not from availableAssets, which its effect sets only one commit later.
  const walletChainUnavailable =
    wallet !== undefined &&
    !assetsLoading &&
    assets.size > 0 &&
    offeredAssets([wallet.blockchain as Blockchain]).length === 0;
  const [customAmountError, setCustomAmountError] = useState<CustomAmountError>();
  const [errorMessage, setErrorMessage] = useState<string>();
  const [kycError, setKycError] = useState<TransactionError>();
  const [isLoading, setIsLoading] = useState<Side>();
  const [paymentInfo, setPaymentInfo] = useState<Sell>();
  const [isQuoteFinal, setIsQuoteFinal] = useState(false);
  const [balances, setBalances] = useState<AssetBalance[]>();
  const [bankAccountSelection, setBankAccountSelection] = useState(false);
  const [showsSwitchScreen, setShowsSwitchScreen] = useState(false);
  const [validatedData, setValidatedData] = useState<ValidatedData>();
  const [retryToken, setRetryToken] = useState(0);
  // A plain quote shown without its exact price because it was above the paying wallet's balance (see the quote effect).
  const [heldQuote, setHeldQuote] = useState<Sell>();
  // The payment from the wallet (useSellPayment): a signed payment whose submit failed is kept, with the order it pays
  // and its IBAN, and while it is kept the page shows only that order and Try again (resubmitKept); it is also stored
  // for the open passkey session, so a return to the page restores it. On the wallet's page a payment the wallet
  // refused names its cause (walletError) under the form without the general error headline; the quote and its rate
  // stay. The wallet holds its Back while a payment runs, from the click on, or waits to be submitted again.
  const {
    isProcessing,
    keptPayment,
    keptError,
    walletError,
    setWalletError,
    alreadyOut,
    isTxDone,
    confirmedPaymentInfo,
    sellTxId,
    sentPayment,
    pay,
    resubmitKept,
  } = useSellPayment({
    wallet: wallet !== undefined,
    onBusy: wallet?.onBusy,
    setErrorMessage,
    externalTransactionId,
    onRequote: showRequote,
    onQuoteFailed: showQuoteFailure,
  });
  // The note beside the new quote, until the customer confirms again.
  const [quoteChanged, setQuoteChanged] = useState(false);
  // The side the shown final quote was asked by: its confirmation asks the DFX API the same again (compareSale).
  const quoteAskedRef = useRef<SaleAsked>();
  // The quoteGeneration of the quote the running payment confirmed: a form edited since has a quote of its own.
  const confirmedGeneration = useRef<number>();
  // A payment that is being or was cancelled pays nothing to DFX, also one whose lost submit the hook completed from
  // wallet-api's row: the completion shows that state instead of its success, and it decides over an open outcome.
  const cancelled = saleCancellationTitle(sentPayment);
  const notFinal = !cancelled && sentNotFinal(sentPayment);

  // form
  const { control, handleSubmit, setValue, resetField } = useForm<FormData>({ mode: 'onTouched' });

  const selectedBankAccount = useWatch({ control, name: 'bankAccount' });
  const selectedAsset = useWatch({ control, name: 'asset' });
  const enteredAmount = useWatch({ control, name: 'amount' });
  const selectedCurrency = useWatch({ control, name: 'currency' });
  const selectedTargetAmount = useWatch({ control, name: 'targetAmount' });
  const selectedAddress = useWatch({ control, name: 'address' });

  const previousAmountRef = useRef<string | undefined>(undefined);
  const previousTargetAmountRef = useRef<string | undefined>(undefined);
  const spendClearedByUserRef = useRef(false);
  const targetClearedByUserRef = useRef(false);
  const isExactPriceWriteRef = useRef(false);
  const quoteGeneration = useRef(0);
  const enteredAmountLiveRef = useRef(enteredAmount);
  const selectedTargetAmountLiveRef = useRef(selectedTargetAmount);
  enteredAmountLiveRef.current = enteredAmount;
  selectedTargetAmountLiveRef.current = selectedTargetAmount;
  if (!enteredAmount && previousAmountRef.current) spendClearedByUserRef.current = true;
  if (!selectedTargetAmount && previousTargetAmountRef.current) targetClearedByUserRef.current = true;

  const availableBalance = selectedAsset && findBalance(selectedAsset);
  // An amount above the known balance, from the typed amount (else the quote's), so it never waits for a quote. Quote
  // errors (minimum, maximum, KYC) go first, as before. The balance shows in the page's own amount format.
  const spendAmount = enteredAmount ? Number(enteredAmount) : paymentInfo?.amount;
  // Only a balance answer that names the asset is a balance: a missing one is no balance of 0.
  const knownBalance = selectedAsset && findBalance(selectedAsset);
  const balanceError: CustomAmountError | undefined =
    selectedAsset &&
    knownBalance !== undefined &&
    spendAmount !== undefined &&
    spendAmount > knownBalance &&
    !customAmountError &&
    !kycError
      ? {
          key: 'screens/payment',
          defaultValue: 'Entered amount is higher than available balance of {{amount}} {{asset}}',
          interpolation: { amount: Utils.formatAmountCrypto(knownBalance), asset: selectedAsset.name },
          hideInfos: false,
        }
      : undefined;
  const amountError = customAmountError ?? balanceError;
  // Where the app's own wallet pays (the wallet's page, or /sell with the passkey wallet active), an amount above its
  // balance is not sent: the page blocks it with the balance message alone - no payment text, no quote error, no
  // confirmation. Elsewhere (the deposit-address flow, a connected wallet, an integrator's hand-off) the message stays
  // a hint, as before. The check leaves out the network fee, which only wallet-api knows when it prepares the payment:
  // an amount that fits the balance but not with the fee is refused by wallet-api (InsufficientFunds, shown as
  // walletError). Declared deviation from "Where the logic lives" (owner's order for app#2017), until wallet-api
  // answers the amount a payment can send.
  // The passkey wallet pays on /sell only while it can sign for this DFX session; otherwise /sell is the deposit flow.
  const walletPays = wallet !== undefined || (activeWallet === WalletType.PASSKEY && canSendTransaction());
  const overBalanceBlocked = walletPays && balanceError !== undefined;
  const walletAmountBlocked = overBalanceBlocked || (wallet !== undefined && customAmountError !== undefined);
  // A quote error is not shown while the balance message names the cause.
  const quoteErrorMessage = overBalanceBlocked ? undefined : errorMessage;
  // The quote's answers arrive after the render that asked, so they read the paying wallet and its balance live.
  const walletBalanceLive = useRef({ walletPays, balances });
  walletBalanceLive.current = { walletPays, balances };
  function exceedsWalletBalance(sell: Sell): boolean {
    const { walletPays: pays, balances: live } = walletBalanceLive.current;
    return exceedsSellBalance(sell, live, pays);
  }

  useEffect(() => {
    availableAssets && getBalances(availableAssets, selectedAddress?.address, selectedAddress?.chain).then(setBalances);
  }, [getBalances, availableAssets]);

  // default params
  function setVal(field: FieldPath<FormData>, value: FieldPathValue<FormData, FieldPath<FormData>>) {
    setValue(field, value, { shouldValidate: true });
  }

  const filteredAssets = assets && filterAssets(Array.from(assets.values()).flat(), assetFilter);
  const blockchains = availableBlockchains?.filter((b) => filteredAssets?.some((a) => a.blockchain === b));

  const addressItems: Address[] =
    session?.address && blockchains?.length
      ? [
          ...blockchains.map((b) => ({
            address: addressLabel(session),
            label: toString(b),
            chain: b,
          })),
          {
            address: translate('screens/buy', 'Switch address'),
            label: translate('screens/buy', 'Login with a different address'),
          },
        ]
      : [];

  useEffect(() => {
    const activeBlockchain = wallet?.blockchain ?? walletBlockchain ?? blockchain;
    const blockchains = activeBlockchain ? [activeBlockchain as Blockchain] : (availableBlockchains ?? []);
    const activeAssets = offeredAssets(blockchains);
    setAvailableAssets(activeAssets);

    const asset = getAsset(activeAssets, assetIn) ?? (activeBlockchain && activeAssets[0]);
    if (asset) setVal('asset', asset);
  }, [assetIn, getAsset, getAssets, blockchain, walletBlockchain]);

  useEffect(() => {
    const currency =
      getCurrency(sellableCurrencies, assetOut) ??
      getCurrency(sellableCurrencies, prefCurrency?.name) ??
      getDefaultCurrency(sellableCurrencies);
    if (prefCurrency && currency) setVal('currency', currency);
  }, [assetOut, getCurrency, prefCurrency, sellableCurrencies]);

  useEffect(() => {
    if (amountIn) {
      if (!spendClearedByUserRef.current) setVal('amount', amountIn);
    } else if (amountOut) {
      if (!targetClearedByUserRef.current) setVal('targetAmount', amountOut);
    } else if (
      selectedAsset &&
      !enteredAmount &&
      !selectedTargetAmount &&
      !spendClearedByUserRef.current &&
      !targetClearedByUserRef.current
    ) {
      setVal('amount', defaultSellAmount(selectedAsset));
    }
  }, [amountIn, amountOut, selectedAsset]);

  useEffect(() => setAddress(), [session?.address, translate, addressItems.length]);

  useEffect(() => {
    if (selectedAddress) {
      if (selectedAddress.chain) {
        if (blockchain !== selectedAddress.chain) {
          setParams({ blockchain: selectedAddress.chain });
          switchBlockchain(selectedAddress.chain);
          resetField('asset');
          setAvailableAssets(undefined);
        }
      } else {
        setShowsSwitchScreen(true);
        setAddress();
      }
    }
  }, [selectedAddress]);

  useEffect(() => {
    if (!selectedBankAccount?.preferredCurrency) return;
    const currency = getCurrency(sellableCurrencies, selectedBankAccount.preferredCurrency.name);
    if (currency) setVal('currency', currency);
  }, [selectedBankAccount, sellableCurrencies, getCurrency]);

  useEffect(() => {
    if (!enteredAmount) {
      setCustomAmountError(undefined);
    }
  }, [enteredAmount]);

  // A field the user emptied stays an edit in progress until they type again.
  // SPEND data changed
  useEffect(() => {
    const exactPriceWrite = isExactPriceWriteRef.current;
    if (enteredAmount) {
      spendClearedByUserRef.current = false;
      if (enteredAmount !== previousAmountRef.current && !exactPriceWrite) {
        targetClearedByUserRef.current = false;
      }
    } else if (previousAmountRef.current) {
      spendClearedByUserRef.current = true;
    }
    if (enteredAmount !== previousAmountRef.current) isExactPriceWriteRef.current = false;
    previousAmountRef.current = enteredAmount;

    const requiresUpdate =
      enteredAmount !== paymentInfo?.amount?.toString() || selectedAsset?.uniqueName !== paymentInfo?.asset.uniqueName;

    const hasSpendData = enteredAmount && selectedAsset;
    const hasGetData = selectedTargetAmount && selectedCurrency && selectedBankAccount;

    if (spendClearedByUserRef.current || targetClearedByUserRef.current) {
      quoteGeneration.current += 1;
      isExactPriceWriteRef.current = false;
      setIsQuoteFinal(false);
    } else if (requiresUpdate && !exactPriceWrite) {
      quoteGeneration.current += 1;
      setIsQuoteFinal(false);
      setPaymentInfo(undefined);
    }

    if (requiresUpdate) {
      if (hasSpendData && !targetClearedByUserRef.current) {
        updateData(Side.GET);
      } else if (spendClearedByUserRef.current || targetClearedByUserRef.current) {
        setValidatedData(undefined);
        setPaymentInfo(undefined);
        setKycError(undefined);
        setErrorMessage(undefined);
        setCustomAmountError(undefined);
        setIsLoading(undefined);
      } else if (hasGetData) {
        updateData(Side.SPEND);
      }
    }
  }, [enteredAmount, selectedAsset]);

  // GET data changed
  useEffect(() => {
    const exactPriceWrite = isExactPriceWriteRef.current;
    if (selectedTargetAmount) {
      targetClearedByUserRef.current = false;
      if (selectedTargetAmount !== previousTargetAmountRef.current && !exactPriceWrite) {
        spendClearedByUserRef.current = false;
      }
    } else if (previousTargetAmountRef.current) {
      targetClearedByUserRef.current = true;
    }
    if (selectedTargetAmount !== previousTargetAmountRef.current) isExactPriceWriteRef.current = false;
    previousTargetAmountRef.current = selectedTargetAmount;

    const requiresUpdate =
      selectedTargetAmount !== paymentInfo?.estimatedAmount?.toString() ||
      selectedCurrency?.name !== paymentInfo?.currency?.name ||
      selectedBankAccount?.iban !== validatedData?.iban;

    const hasSpendData = enteredAmount && selectedAsset;
    const hasGetData = selectedTargetAmount && selectedCurrency && selectedBankAccount;

    if (spendClearedByUserRef.current || targetClearedByUserRef.current) {
      quoteGeneration.current += 1;
      isExactPriceWriteRef.current = false;
      setIsQuoteFinal(false);
    } else if (requiresUpdate && !exactPriceWrite) {
      quoteGeneration.current += 1;
      setIsQuoteFinal(false);
      setPaymentInfo(undefined);
    }

    if (requiresUpdate) {
      if (hasGetData && !spendClearedByUserRef.current) {
        const ibanOnlyChange =
          Boolean(enteredAmount) &&
          selectedBankAccount?.iban !== validatedData?.iban &&
          selectedTargetAmount === paymentInfo?.estimatedAmount?.toString() &&
          selectedCurrency?.name === paymentInfo?.currency?.name;
        updateData(ibanOnlyChange ? Side.GET : Side.SPEND);
      } else if (targetClearedByUserRef.current || spendClearedByUserRef.current) {
        setValidatedData(undefined);
        setPaymentInfo(undefined);
        setKycError(undefined);
        setErrorMessage(undefined);
        setCustomAmountError(undefined);
        setIsLoading(undefined);
      } else if (hasSpendData) {
        updateData(Side.GET);
      }
    }
  }, [selectedTargetAmount, selectedCurrency, selectedBankAccount]);

  function updateData(sideToUpdate: Side) {
    const data = validateData({
      amount: sideToUpdate === Side.GET ? enteredAmount : undefined,
      currency: selectedCurrency,
      asset: selectedAsset,
      targetAmount: sideToUpdate === Side.SPEND || enteredAmount === undefined ? selectedTargetAmount : undefined,
      bankAccount: selectedBankAccount,
    });

    setValidatedData(data ? { ...data, sideToUpdate } : undefined);
  }

  useEffect(() => {
    let isRunning = true;

    setErrorMessage(undefined);
    setWalletError(undefined);
    setKycError(undefined);
    setPaymentInfo(undefined);
    setIsQuoteFinal(false);
    setIsLoading(undefined);
    setHeldQuote(undefined);

    if (!validatedData) return;

    const generation = quoteGeneration.current;
    const data: SellPaymentInfo = { ...validatedData, externalTransactionId };
    // The first (plain) quote: its amounts and rate stay when the exact price fails or is not asked for.
    let plainQuote: Sell | undefined;

    setIsLoading(validatedData.sideToUpdate);
    receiveSellQuote(receiveFor, data, (sell) => {
      if (!isRunning || !sell || generation !== quoteGeneration.current) return false;
      validateSell(sell);
      setPaymentInfo(sell);
      plainQuote = sell;
      // Above the paying wallet's balance the page is blocked anyway: no exact price is asked for, the plain quote
      // shows as information.
      if (exceedsWalletBalance(sell)) {
        showQuote(sell);
        setHeldQuote(sell);
        return false;
      }
      return true;
    })
      .then((info) => {
        if (!isRunning || !info) return;
        if (generation !== quoteGeneration.current) return;
        showQuote(info);
        quoteAskedRef.current =
          data.targetAmount !== undefined ? { targetAmount: data.targetAmount } : { amount: data.amount as number };
        setIsQuoteFinal(true);
      })
      .catch((error: ApiError) => {
        if (!isRunning || generation !== quoteGeneration.current) return;
        // PUT /v1/sell/paymentInfos sends no coded KYC or ident-data rejection: its KYC limits come in the quote's
        // error field (validateSell), so every rejection here is shown with its message (sellQuoteFailure).
        if (plainQuote) showQuote(plainQuote);
        else setPaymentInfo(undefined);
        setIsQuoteFinal(false);
        showQuoteFailure(error);
      })
      .finally(() => {
        if (isRunning && generation === quoteGeneration.current) setIsLoading(undefined);
      });

    return () => {
      isRunning = false;
    };
  }, [useDebounce(validatedData, 500), retryToken]);

  // A held quote whose amount the wallet can pay now (a new balance, or the wallet no longer pays) asks for the quote
  // again, exact price included, so the confirmation does not stay disabled without a reason.
  useEffect(() => {
    if (heldQuote && !exceedsWalletBalance(heldQuote)) setRetryToken((token) => token + 1);
  }, [heldQuote, balances, walletPays]);

  // Writes a quote's other side into the form. Where the passkey wallet pays, the asked side too when the quote answers
  // another amount than the entered one: the wallet sends the quote's amount, so the form shows no other. A field the
  // customer emptied meanwhile needs no check here: emptying it moves quoteGeneration in the same commit, so every
  // caller has returned on the generation check already.
  function showQuote(info: Sell): void {
    const amount = info.amount.toString();
    const target = info.estimatedAmount.toString();
    const showsAskedSide = walletBalanceLive.current.walletPays && info.isValid;
    const asksPayout = validatedData?.sideToUpdate === Side.SPEND;
    const writesAmount = asksPayout
      ? enteredAmountLiveRef.current !== amount
      : showsAskedSide && Number(enteredAmountLiveRef.current) !== info.amount;
    const writesTarget = asksPayout
      ? showsAskedSide && Number(selectedTargetAmountLiveRef.current) !== info.estimatedAmount
      : selectedTargetAmountLiveRef.current !== target;
    isExactPriceWriteRef.current = writesAmount || writesTarget;
    if (writesAmount) setVal('amount', amount);
    if (writesTarget) setVal('targetAmount', target);
    setPaymentInfo(info);
  }

  // The newest quote is not what the form showed at the confirmation, and nothing was sent. One of the same sale with
  // another amount or payout shows in the form exactly as it was compared; asking once more could answer yet another
  // price. A quote of another sale is not taken over: the form asks for its quote again, as after an edit meanwhile.
  function showRequote(newest: Sell, answer: Exclude<SaleAnswer, 'same'>): void {
    setQuoteChanged(answer !== 'refused');
    if (confirmedGeneration.current !== quoteGeneration.current || answer === 'other') {
      setRetryToken((token) => token + 1);
      return;
    }
    validateSell(newest);
    showQuote(newest);
    if (answer === 'refused' && !sellQuoteProblem(newest)) {
      setErrorMessage(translate('screens/sell', SELL_OFFER_INVALID));
    }
  }

  function showQuoteFailure(error: ApiError): void {
    const failure = sellQuoteFailure(error);
    // The login was rejected: a retry would resend the same request, so ask for a new sign-in.
    setErrorMessage(failure.kind === 'expired' ? SESSION_EXPIRED_ERROR : failure.message);
  }

  function validateSell(sell: Sell): void {
    setCustomAmountError(undefined);
    setKycError(undefined);

    // tx errors
    const problem = sellQuoteProblem(sell);
    if (problem?.kind === 'amount') {
      setCustomAmountError({
        key: 'screens/payment',
        defaultValue:
          problem.error === TransactionError.AMOUNT_TOO_LOW
            ? 'Entered amount is below minimum deposit of {{amount}} {{currency}}'
            : 'Entered amount is above maximum deposit of {{amount}} {{currency}}',
        interpolation: {
          amount: Utils.formatAmountCrypto(problem.limit),
          currency: sell.asset.name,
        },
        hideInfos: true,
      });
      return;
    }
    if (problem?.kind === 'kyc') {
      setKycError(problem.error);
      return;
    }
    // The balance is checked on every render (balanceError), whichever of quote and balance came first.
  }

  function validateData({
    amount: amountStr,
    currency,
    asset,
    targetAmount: targetAmountStr,
    bankAccount,
  }: Partial<FormData>): SellPaymentInfo | undefined {
    const amount = Number(amountStr);
    const targetAmount = Number(targetAmountStr);
    if (asset != null && currency != null && bankAccount != null) {
      return amount > 0
        ? { amount, currency, asset, iban: bankAccount.iban }
        : targetAmount > 0
          ? { currency, asset, targetAmount, iban: bankAccount.iban }
          : undefined;
    }
  }

  function findBalance(asset: Asset): number | undefined {
    return sellBalance(balances, asset);
  }

  function findBalanceString(asset: Asset): string {
    const balance = findBalance(asset);
    return balance != null ? Utils.formatAmountCrypto(balance) : '';
  }

  // The chosen account becomes the form's. An account added on this page (or confirmed from a link) joins the list the
  // screen loaded itself, which the app-wide add does not update.
  function selectBankAccount(account: BankAccount): void {
    setVal('bankAccount', account);
    addAccount(account);
  }

  function getPaymentInfoString(paymentInfo: Sell, selectedBankAccount: BankAccount): string {
    return (
      paymentInfo &&
      selectedBankAccount &&
      translate(
        'screens/sell',
        'Send the selected amount to the address below. This address can be used multiple times, it is always the same for payouts from {{chain}} to your IBAN {{iban}} in {{currency}}.',
        {
          chain: toString(paymentInfo.asset.blockchain),
          currency: paymentInfo.currency.name,
          iban: Utils.formatIban(selectedBankAccount.iban) ?? '',
        },
      )
    );
  }

  // The wallet's page names what happens, without the deposit address: the wallet sends the amount itself.
  function getWalletPaymentInfoString(paymentInfo: Sell, selectedBankAccount: BankAccount | undefined): string {
    return translate(
      'screens/sell',
      'Your wallet sends {{amount}} {{asset}} to DFX when you confirm. DFX pays the proceeds out to your IBAN {{iban}} in {{currency}}.',
      {
        amount: Utils.formatAmountCrypto(paymentInfo.amount),
        asset: paymentInfo.asset.name,
        currency: paymentInfo.currency.name,
        iban: Utils.formatIban(selectedBankAccount?.iban) ?? '',
      },
    );
  }

  // misc
  // The assets the form offers on the blockchains: sellable, public (or the asked one), within the URL's asset filter.
  function offeredAssets(blockchains: Blockchain[]): Asset[] {
    return offeredSellAssets(getAssets, blockchains, assetIn, assetFilter, isSameAsset);
  }

  function filterAssets(assets: Asset[], filter?: string): Asset[] {
    return filterSellAssets(assets, filter, isSameAsset);
  }

  function onSubmit(_data?: FormData) {
    if (spendClearedByUserRef.current || targetClearedByUserRef.current) return;
    if (
      !paymentInfo ||
      !isQuoteFinal ||
      alreadyOut ||
      kycError ||
      errorMessage ||
      customAmountError?.hideInfos ||
      walletAmountBlocked ||
      isProcessing ||
      isHandingOff
    )
      return;
    if (selectedAsset?.category === AssetCategory.PRIVATE && !flags?.includes('private')) return;
    setQuoteChanged(false);
    confirmedGeneration.current = quoteGeneration.current;
    // What the form shows at this click, not what its quote says.
    const shown = shownSale(paymentInfo, {
      account: selectedBankAccount?.iban,
      asset: selectedAsset,
      currency: selectedCurrency?.name,
      amount: Number(enteredAmount),
      payout: Number(selectedTargetAmount),
    });
    void pay(paymentInfo, selectedBankAccount, selectedCurrency, quoteAskedRef.current, shown);
  }

  function setAddress() {
    // The wallet's page has no address choice: the wallet pays from its own addresses.
    if (wallet) return;
    if (isInitialized && session?.address && addressItems) {
      const address = addressItems.find((a) => blockchain && a.chain === blockchain) ?? addressItems[0];
      setVal('address', address);
    }
  }

  function onAddressSwitch() {
    logout();
    navigate('/connect', { setRedirect: true });
  }

  const rules = Utils.createRules({
    bankAccount: Validations.Required,
    asset: Validations.Required,
    currency: Validations.Required,
    amount: Validations.Required,
  });
  const handleFormSubmit = handleSubmit(onSubmit);

  useLayoutOptions(
    {
      title: bankAccountSelection
        ? translate('screens/sell', 'Select payment account')
        : isTxDone && !notFinal && !cancelled
          ? translate('screens/buy', 'Done!')
          : showsSwitchScreen
            ? translate('screens/buy', 'Switch address')
            : translate('navigation/links', 'Sell'),
      onBack: bankAccountSelection ? () => setBankAccountSelection(false) : undefined,
      textStart: true,
    },
    wallet === undefined,
  );

  const hasVisibleQuoteDisclosure =
    paymentInfo != null &&
    !kycError &&
    !quoteErrorMessage &&
    !customAmountError?.hideInfos &&
    !(selectedAsset?.category === AssetCategory.PRIVATE && !flags?.includes('private'));

  const quoteDisclosure =
    hasVisibleQuoteDisclosure && paymentInfo ? (
      <ExchangeRate
        exchangeRate={1 / paymentInfo.exchangeRate}
        rate={1 / paymentInfo.rate}
        fees={paymentInfo.feesTarget}
        feeCurrency={paymentInfo.currency}
        from={paymentInfo.currency}
        to={paymentInfo.asset}
        steps={paymentInfo.priceSteps}
        amountIn={paymentInfo.amount}
        amountOut={paymentInfo.estimatedAmount}
        type={TransactionType.SELL}
        walletDesign={walletDesign}
      />
    ) : null;

  return (
    <>
      {showsSwitchScreen ? (
        <AddressSwitch onClose={(r) => (r ? onAddressSwitch() : setShowsSwitchScreen(false))} />
      ) : isTxDone && confirmedPaymentInfo ? (
        <SellCompletion
          paymentInfo={confirmedPaymentInfo}
          navigateOnClose={wallet === undefined}
          txId={sellTxId}
          onClose={wallet?.onDone}
          notFinal={notFinal}
          cancelled={cancelled}
        />
      ) : keptPayment ? (
        // Only the kept order and its Try again: what the page shows is what Try again submits.
        <div className="flex w-full flex-col gap-4" data-testid="sell-kept-payment">
          <div role="alert" className="w-full text-left text-dfxRed-150">
            {/* wallet-api's sentence when it gave one (paymentFailure), as the wallet's own send shows it */}
            <p className="font-semibold">{translate('screens/home', paymentFailure(keptPayment.failure).text)}</p>
            {submitFailureCode(keptPayment.failure) === 'submit-unknown' && (
              <p className="text-dfxBlue-800">{translate('screens/home', PAYMENT_RESUBMIT_HINT)}</p>
            )}
          </div>
          {keptError && (
            <p className="w-full text-left text-dfxRed-150" data-testid="sell-kept-error">
              {keptError}
            </p>
          )}
          <p className="w-full text-left text-dfxBlue-800" data-testid="sell-kept-order">
            {Utils.formatAmountCrypto(keptPayment.paymentInfo.amount)} {keptPayment.paymentInfo.asset.name} →{' '}
            {Utils.formatIban(keptPayment.iban) ?? ''} ({keptPayment.paymentInfo.currency.name})
          </p>
          <StyledButton
            width={StyledButtonWidth.FULL}
            label={translate('screens/home', 'Try again')}
            onClick={() => void resubmitKept(keptPayment)}
            caps={false}
            className="dfx-wallet-primary-action"
            isLoading={isProcessing}
            color={walletDesign ? StyledButtonColor.BLUE : undefined}
          />
        </div>
      ) : walletChainUnavailable ? (
        <p role="alert" className="w-full text-left text-dfxBlue-800" data-testid="wallet-trade-unavailable">
          {translate('screens/sell', WALLET_SELL_UNAVAILABLE)}
        </p>
      ) : !(sellableCurrencies && bankAccounts) ? (
        formLoadFailed ? (
          <div className="flex w-full flex-col gap-4" data-testid="sell-form-load-failed">
            <p role="alert" className="w-full text-left text-dfxRed-150">
              {translate('screens/sell', SELL_FORM_LOAD_FAILED)}
            </p>
            <StyledButton
              width={StyledButtonWidth.FULL}
              label={translate('screens/home', 'Try again')}
              onClick={reload}
              caps={false}
              className="dfx-wallet-primary-action"
              color={walletDesign ? StyledButtonColor.BLUE : undefined}
            />
          </div>
        ) : (
          <StyledVerticalStack center>
            <div role="status" data-testid="sell-form-loading">
              <StyledLoadingSpinner size={SpinnerSize.LG} />
            </div>
          </StyledVerticalStack>
        )
      ) : (
        <TradeForm control={control} rules={rules} onSubmit={handleFormSubmit} translate={translateError}>
          {availableAssets && (
            <StyledVerticalStack gap={8} full center className="dfx-wallet-trade-stack relative">
              <SellAddressCheckHint blockchain={selectedAsset?.blockchain} />
              <div className="dfx-wallet-amount-card">
                <StyledVerticalStack gap={2} full className="dfx-wallet-amount-row">
                  <h2 className="text-dfxGray-700">{translate('screens/buy', 'You spend')}</h2>
                  <StyledHorizontalStack gap={1}>
                    <div className="flex-[3_1_9rem]">
                      <StyledInput
                        type="number"
                        placeholder="0.00"
                        prefix={selectedAsset && selectedAsset.name}
                        name="amount"
                        // No MAX while the passkey wallet pays (its page, or the app's /sell with it active): a sell
                        // pays exactly the quoted amount with the network fee on top, so the whole balance can never
                        // be paid, and no fee-aware maximum exists yet.
                        buttonLabel={
                          availableBalance && !wallet && activeWallet !== WalletType.PASSKEY ? 'MAX' : undefined
                        }
                        buttonClick={() => availableBalance && setVal('amount', `${availableBalance}`)}
                        forceError={
                          (kycError &&
                            [
                              TransactionError.BANK_TRANSACTION_MISSING,
                              TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING,
                            ].includes(kycError)) ||
                          amountError != null
                        }
                        forceErrorMessage={
                          amountError && translate(amountError.key, amountError.defaultValue, amountError.interpolation)
                        }
                        loading={isLoading === Side.SPEND}
                        disabled={isLoading === Side.SPEND}
                        full
                      />
                    </div>

                    <div className="flex-[1_0_9rem]">
                      <StyledSearchDropdown<Asset>
                        rootRef={rootRef}
                        name="asset"
                        placeholder={translate('general/actions', 'Select') + '...'}
                        items={availableAssets.sort((a, b) => {
                          const balanceA = findBalance(a) || 0;
                          const balanceB = findBalance(b) || 0;
                          return balanceB - balanceA;
                        })}
                        labelFunc={(item) => item.name}
                        balanceFunc={findBalanceString}
                        assetIconFunc={(item) => item.name as AssetIconVariant}
                        descriptionFunc={(item) => toString(item.blockchain)}
                        filterFunc={(item: Asset, search?: string | undefined) =>
                          !search || item.name.toLowerCase().includes(search.toLowerCase())
                        }
                        hideBalanceWhenClosed
                        full
                      />
                    </div>
                  </StyledHorizontalStack>
                  {!wallet && !hideTargetSelection && (
                    <StyledDropdown<Address>
                      rootRef={rootRef}
                      name="address"
                      items={addressItems}
                      labelFunc={(item) => displayWalletAddress(item.address, { width })}
                      descriptionFunc={(item) => item.label}
                      full
                      forceEnable
                    />
                  )}
                </StyledVerticalStack>

                <StyledVerticalStack gap={2} full className="dfx-wallet-amount-row">
                  <h2 className="text-dfxGray-700">
                    {translate('screens/buy', paymentInfo?.rate === 1 ? 'You get' : 'You get about')}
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
                      <StyledDropdown<Fiat>
                        rootRef={rootRef}
                        name="currency"
                        placeholder={translate('general/actions', 'Select') + '...'}
                        items={sellableCurrencies}
                        labelFunc={(item) => item.name}
                        descriptionFunc={(item) => toDescription(item)}
                        full
                      />
                    </div>
                  </StyledHorizontalStack>
                  <BankAccountSelector
                    value={selectedBankAccount}
                    onChange={selectBankAccount}
                    accounts={usesOwnAccounts ? bankAccounts : undefined}
                    placeholder={translate('screens/sell', 'Add or select your IBAN')}
                    isModalOpen={bankAccountSelection}
                    onModalToggle={setBankAccountSelection}
                    modalVariant={wallet ? 'dialog' : undefined}
                  />
                  {!isLoading && !paymentInfo && !kycError && !errorMessage && <AlreadyVerifiedLink />}
                </StyledVerticalStack>

                {walletDesign &&
                  (hasVisibleQuoteDisclosure && paymentInfo ? (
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
                  {kycError && !customAmountError && (
                    <QuoteErrorHint
                      type={TransactionType.SELL}
                      error={kycError}
                      showAlreadyVerifiedLink={!walletDesign || (hasAuthenticatedCustomer && canLinkVerifiedAccount)}
                    />
                  )}

                  {quoteErrorMessage && (
                    <QuoteRequestError
                      message={quoteErrorMessage}
                      onRetry={() => setRetryToken((token) => token + 1)}
                    />
                  )}

                  {quoteChanged && paymentInfo && (
                    <p role="status" className="w-full text-left text-dfxBlue-800" data-testid="sell-quote-changed">
                      {translate('screens/sell', SALE_QUOTE_CHANGED)}
                    </p>
                  )}

                  {walletError && (
                    <p role="alert" className="w-full text-left text-dfxRed-150" data-testid="wallet-sell-error">
                      {walletError}
                    </p>
                  )}

                  {/* A payment of this order that is out already is not offered again, nor its deposit address. */}
                  {paymentInfo &&
                    !alreadyOut &&
                    !kycError &&
                    !quoteErrorMessage &&
                    !customAmountError?.hideInfos &&
                    (selectedAsset?.category === AssetCategory.PRIVATE && !flags?.includes('private') ? (
                      <PrivateAssetHint asset={selectedAsset} />
                    ) : (
                      <>
                        {!walletDesign && quoteDisclosure}

                        {overBalanceBlocked ? null : wallet ? (
                          <p className="w-full text-left text-dfxBlue-800" data-testid="wallet-sell-info">
                            {getWalletPaymentInfoString(paymentInfo, selectedBankAccount)}
                          </p>
                        ) : (
                          <PaymentInformationContent
                            info={paymentInfo}
                            infoText={getPaymentInfoString(paymentInfo, selectedBankAccount)}
                          />
                        )}

                        <SanctionHint />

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
                          <StyledButton
                            width={StyledButtonWidth.FULL}
                            label={translate(
                              'screens/sell',
                              wallet || canSendTransaction()
                                ? 'Complete transaction in your wallet'
                                : 'Click here once you have issued the transaction',
                            )}
                            onClick={() => onSubmit()}
                            disabled={!isQuoteFinal || walletAmountBlocked}
                            caps={false}
                            className="mt-4 dfx-wallet-primary-action"
                            isLoading={isProcessing || isHandingOff}
                            color={walletDesign ? StyledButtonColor.BLUE : undefined}
                          />
                        </div>
                      </>
                    ))}
                </>
              )}
            </StyledVerticalStack>
          )}
        </TradeForm>
      )}
    </>
  );
}
