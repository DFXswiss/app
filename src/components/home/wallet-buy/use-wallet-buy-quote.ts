import {
  ApiError,
  Asset,
  AssetCategory,
  Blockchain,
  Buy,
  BuyPaymentInfo,
  Fiat,
  FiatPaymentMethod,
  PersonalIbanProvider,
  TransactionError,
  useAssetContext,
  useBuy,
  useFiat,
  useFiatContext,
  useUserContext,
} from '@dfx.swiss/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useWalletContext } from '../../../contexts/wallet.context';
import { BuyEstimate, isEstimateQuoteError, useBuyEstimate } from '../../../hooks/buy-estimate.hook';
import useDebounce from '../../../hooks/debounce.hook';
import { usePersonalIbanRows } from '../../../hooks/personal-iban-rows.hook';
import { usePersonalIbanSelection } from '../../../hooks/personal-iban.hook';
import { getKycErrorFromMessage } from '../../../util/api-error';
import {
  deriveEffectivePersonalIbanProvider,
  displayedFrickCurrencies,
  getPersonalIbanErrorMessage,
  getPersonalIbanKycMessage,
  getYapealAlternative,
  isExplicitPersonalIbanRequest,
  isKycRequiredMessage,
  isPersonalIbanApplicable,
  isUnrecognizedPersonalIbanSelector,
  isVerifiedFrickPersonalIbanResponse,
  isVerifiedYapealPersonalIbanResponse,
} from '../../../util/personal-iban';
import { isProvisionalApproval } from '../../../util/provisional-approval';

// The amount the wallet's buy starts with.
export const DEFAULT_BUY_AMOUNT = '100';
// How long the typing settles before a quote is asked for (as the app's buy form).
export const QUOTE_DEBOUNCE_MS = 500;

// The quote errors the API answers in the quote that verification, data or a limit can lift (the KYC path).
const KYC_QUOTE_ERRORS: readonly TransactionError[] = [
  TransactionError.LIMIT_EXCEEDED,
  TransactionError.KYC_REQUIRED,
  TransactionError.KYC_DATA_REQUIRED,
  TransactionError.KYC_REQUIRED_INSTANT,
  TransactionError.BANK_TRANSACTION_MISSING,
  TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING,
  TransactionError.VIDEO_IDENT_REQUIRED,
  TransactionError.NATIONALITY_NOT_ALLOWED,
  TransactionError.IBAN_CURRENCY_MISMATCH,
  TransactionError.PAYMENT_METHOD_NOT_ALLOWED,
  TransactionError.TRADING_NOT_ALLOWED,
  TransactionError.RECOMMENDATION_REQUIRED,
  TransactionError.EMAIL_REQUIRED,
];

// What the buy's first step shows.
export type WalletBuyQuoteState =
  // No amount to quote yet.
  | { kind: 'idle' }
  // A quote is asked for (or the typing has not settled).
  | { kind: 'loading' }
  // The account's quote; `final` once the exact price came back (only a final quote is confirmed).
  | { kind: 'quote'; buy: Buy; final: boolean; provider?: PersonalIbanProvider }
  // The amount is below the minimum or above the maximum.
  | { kind: 'amount'; buy: Buy; error: TransactionError.AMOUNT_TOO_LOW | TransactionError.AMOUNT_TOO_HIGH }
  // Verification, data, a limit or a restriction stands before the buy; `message` replaces the standard hint.
  | { kind: 'kyc'; error: TransactionError; message?: string; estimate?: BuyEstimate }
  // DFX refused (its message) or could not be reached (`unreachable`: no answer or a server fault);
  // `providerUnavailable` when the personal IBAN provider is not available.
  | { kind: 'error'; message: string; providerUnavailable: boolean; unreachable: boolean }
  // The DFX login was refused: the wallet signs in again.
  | { kind: 'expired' }
  // The personal IBAN selector of the link is not recognized.
  | { kind: 'unrecognized' };

// The account-scoped choices around the personal IBAN, valid only for the account, selector and currency they were
// made for.
interface PersonalIbanChoices {
  scope: string;
  providerOverride?: PersonalIbanProvider;
  automaticFrickSuppressed?: boolean;
  frickFallbackHint?: boolean;
  suppressSelector?: boolean;
  continueWithout?: boolean;
}

export type ConfirmResult = 'confirmed' | 'failed' | 'stale';

export interface WalletBuyQuote {
  assets: Asset[];
  assetsLoaded: boolean;
  currencies: Fiat[];
  amount: string;
  currency?: Fiat;
  asset?: Asset;
  state: WalletBuyQuoteState;
  setAmount: (amount: string) => void;
  setCurrency: (name: string) => void;
  setAsset: (uniqueName: string) => void;
  retry: () => void;
  // Personal IBAN.
  needsPersonalIbanAcknowledgement: boolean;
  personalIbanVerificationFailed: boolean;
  personalIbanMismatch: boolean;
  frickFallbackHint: boolean;
  showBank: boolean;
  providerSwitchTarget?: PersonalIbanProvider;
  frickCurrencies: string[];
  activeFiatNames?: string[];
  continueWithoutPersonalIban: () => void;
  showAvailableIban: () => void;
  switchProvider: (provider: PersonalIbanProvider) => void;
  // Confirms the final quote the customer saw (PUT /buy/paymentInfos/:id/confirm): the order then waits for the
  // payment. An already confirmed quote counts as confirmed.
  confirm: (buy: Buy) => Promise<ConfirmResult>;
  confirmError?: string;
}

export function useWalletBuyQuote(blockchain: Blockchain): WalletBuyQuote {
  const { currency: prefCurrency } = useSettingsContext();
  const { currencies: buyCurrencies, receiveFor, confirmFor } = useBuy();
  const { receiveEstimate } = useBuyEstimate();
  const { currencies: fiatCurrencies } = useFiatContext();
  const { getCurrency, getDefaultCurrency } = useFiat();
  const { assets: assetMap, assetsLoading, getAssets } = useAssetContext();
  const { user, isUserLoading } = useUserContext();
  const { isInitialized: isWalletInitialized } = useWalletContext();
  const { requestedPersonalIban, personalIban, customerIdentity, hasAuthenticatedCustomer } =
    usePersonalIbanSelection();
  const activeUser = user !== undefined && user.accountId === customerIdentity ? user : undefined;
  const isActiveUserLoading = isUserLoading || (hasAuthenticatedCustomer && activeUser === undefined);
  const { activePersonalIbans, personalIbanRowsSettled, userLoadTimedOut } = usePersonalIbanRows(
    customerIdentity,
    hasAuthenticatedCustomer,
    isActiveUserLoading,
  );

  const [amount, setAmount] = useState(DEFAULT_BUY_AMOUNT);
  const [currencyName, setCurrencyName] = useState<string>();
  const [assetName, setAssetName] = useState<string>();
  const [retryToken, setRetryToken] = useState(0);
  const [state, setState] = useState<WalletBuyQuoteState>({ kind: 'idle' });
  const [choicesState, setChoices] = useState<PersonalIbanChoices>({ scope: '' });
  const [confirmError, setConfirmError] = useState<string>();
  const generation = useRef(0);

  // The assets the buy offers: the public, buyable assets of the wallet's chain, from the DFX API's list.
  const assets = useMemo(
    () =>
      getAssets([blockchain], { buyable: true, comingSoon: false }).filter(
        (asset) => asset.category === AssetCategory.PUBLIC,
      ),
    [getAssets, blockchain, assetMap],
  );
  const assetsLoaded = !assetsLoading && assetMap.size > 0;
  const asset = assets.find((item) => item.uniqueName === assetName) ?? assets[0];

  // The currencies a buy is paid in, from the DFX API; the first choice the one of the settings.
  const currencies = useMemo(() => (buyCurrencies ?? []).filter((item) => item.sellable), [buyCurrencies]);
  const currency =
    getCurrency(currencies, currencyName) ??
    getCurrency(currencies, prefCurrency?.name) ??
    getDefaultCurrency(currencies);

  const activeFiatNames = fiatCurrencies == null ? undefined : fiatCurrencies.map((item) => item.name);
  const scope = `${customerIdentity}|${requestedPersonalIban}|${currency?.name}`;
  const choices: PersonalIbanChoices = choicesState.scope === scope ? choicesState : { scope };
  const updateChoices = (change: Omit<PersonalIbanChoices, 'scope'>) =>
    setChoices((previous) => ({ ...(previous.scope === scope ? previous : {}), ...change, scope }));

  const effectivePersonalIban = choices.suppressSelector ? undefined : personalIban;
  const personalIbanSelector = choices.suppressSelector ? undefined : requestedPersonalIban;
  const hasRequestedSelector = requestedPersonalIban !== undefined;
  const kycAllowsFrick = activeUser !== undefined && activeUser.kyc.level >= 50;
  const yapealAlternative = getYapealAlternative(activePersonalIbans, currency?.name);
  const effectiveProvider = deriveEffectivePersonalIbanProvider({
    providerOverride: choices.providerOverride,
    hasRequestedPersonalIbanSelector: hasRequestedSelector,
    personalIban: effectivePersonalIban,
    hasYapealAlternative: yapealAlternative !== undefined,
    isUserLoading: isActiveUserLoading,
    kycAllowsFrick,
    automaticFrickSuppressed: choices.automaticFrickSuppressed === true,
  });
  const eligible = isPersonalIbanApplicable(currency?.name, FiatPaymentMethod.BANK, activeFiatNames);
  const requestProvider = eligible ? effectiveProvider : undefined;
  const unsupportedSelector = isUnrecognizedPersonalIbanSelector(personalIbanSelector);
  const waitForExplicitCustomer =
    eligible &&
    isExplicitPersonalIbanRequest(personalIbanSelector) &&
    (!isWalletInitialized || !hasAuthenticatedCustomer);
  // The row list decides the default provider, so the first quote must not race it.
  const waitForRows =
    hasAuthenticatedCustomer &&
    eligible &&
    choices.providerOverride === undefined &&
    !hasRequestedSelector &&
    choices.automaticFrickSuppressed !== true &&
    ((isActiveUserLoading && !userLoadTimedOut) ||
      (!isActiveUserLoading && kycAllowsFrick && !personalIbanRowsSettled));
  const personalIbanErrorApplies = (eligible && requestProvider !== undefined) || unsupportedSelector;

  const amountValue = Number(amount);
  const live =
    currency && asset && amountValue > 0
      ? JSON.stringify({ amount: amountValue, currency: currency.name, asset: asset.uniqueName })
      : undefined;
  const settled = useDebounce(live, QUOTE_DEBOUNCE_MS);

  useEffect(() => {
    generation.current += 1;
    const run = generation.current;
    const current = () => run === generation.current;

    if (!live || !currency || !asset) {
      setState({ kind: 'idle' });
      return;
    }
    if (settled !== live || waitForExplicitCustomer || waitForRows) {
      setState({ kind: 'loading' });
      return;
    }
    if (unsupportedSelector) {
      setState({ kind: 'unrecognized' });
      return;
    }

    const data: BuyPaymentInfo = {
      amount: amountValue,
      currency,
      asset,
      paymentMethod: FiatPaymentMethod.BANK,
      ...(requestProvider !== undefined ? { personalIbanProvider: requestProvider } : {}),
    };

    // A quote refused until verification still shows its price (switch buyPriceEstimate): display only.
    const kycState = (error: TransactionError, message?: string) => {
      setState({ kind: 'kyc', error, message });
      if (!FeatureFlags.buyPriceEstimate || !isEstimateQuoteError(error)) return;
      receiveEstimate({ currency, asset, amount: amountValue, paymentMethod: FiatPaymentMethod.BANK })
        .then((estimate) => {
          if (current()) setState({ kind: 'kyc', error, message, estimate });
        })
        .catch(() => undefined);
    };

    setState({ kind: 'loading' });
    receiveFor(data)
      .then(async (buy) => {
        if (!current()) return;
        if (!isProvisionalApproval(buy)) {
          if (buy.error === TransactionError.AMOUNT_TOO_LOW || buy.error === TransactionError.AMOUNT_TOO_HIGH) {
            setState({ kind: 'amount', buy, error: buy.error });
            return;
          }
          if (buy.error !== undefined && KYC_QUOTE_ERRORS.includes(buy.error)) {
            kycState(buy.error);
            return;
          }
        }
        setState({ kind: 'quote', buy, final: false, provider: data.personalIbanProvider });
        const exact = await receiveFor({ ...data, exactPrice: true });
        if (current()) setState({ kind: 'quote', buy: exact, final: true, provider: data.personalIbanProvider });
      })
      .catch((error: ApiError) => {
        if (!current()) return;
        // The login was refused: a retry would resend the same request.
        if (error.statusCode === 401) {
          setState({ kind: 'expired' });
          return;
        }
        // The automatic Bank Frick default was refused by the server's KYC check: ask again without a selector and
        // say why the existing IBAN shows.
        const automaticFrick =
          requestProvider === PersonalIbanProvider.FRICK &&
          choices.automaticFrickSuppressed !== true &&
          choices.providerOverride === undefined &&
          !hasRequestedSelector;
        if (automaticFrick && isKycRequiredMessage(error.message)) {
          updateChoices({ automaticFrickSuppressed: true, frickFallbackHint: true });
          return;
        }
        if (personalIbanErrorApplies && isKycRequiredMessage(error.message)) {
          kycState(TransactionError.KYC_REQUIRED, getPersonalIbanKycMessage());
          return;
        }
        const personalIbanError = personalIbanErrorApplies
          ? getPersonalIbanErrorMessage(error.message, activeFiatNames)
          : undefined;
        if (personalIbanError) {
          setState({
            kind: 'error',
            message: personalIbanError,
            providerUnavailable: error.message?.includes('PersonalIbanProviderNotAvailable') === true,
            unreachable: false,
          });
          return;
        }
        const kycError = getKycErrorFromMessage(error.message);
        if (kycError) {
          kycState(kycError);
          return;
        }
        setState({
          kind: 'error',
          message: error.message ?? 'Unknown error',
          providerUnavailable: false,
          unreachable: error.statusCode === undefined || error.statusCode >= 500,
        });
      });
    // The request is keyed by what it sends; the callbacks of the SDK are stable.
  }, [live, settled, requestProvider, waitForExplicitCustomer, waitForRows, unsupportedSelector, retryToken, scope]);

  const buy = state.kind === 'quote' ? state.buy : undefined;
  const sentProvider = state.kind === 'quote' ? state.provider : undefined;
  const verifiedFrick =
    buy !== undefined && sentProvider === PersonalIbanProvider.FRICK && isVerifiedFrickPersonalIbanResponse(buy);
  const verifiedYapeal =
    buy !== undefined && sentProvider === PersonalIbanProvider.YAPEAL && isVerifiedYapealPersonalIbanResponse(buy);
  const personalIbanVerificationFailed =
    buy !== undefined &&
    ((sentProvider === PersonalIbanProvider.FRICK && !verifiedFrick) ||
      (sentProvider === PersonalIbanProvider.YAPEAL && !verifiedYapeal));
  const selectorInapplicable =
    buy !== undefined &&
    personalIbanSelector !== undefined &&
    !isPersonalIbanApplicable(buy.currency.name, FiatPaymentMethod.BANK, activeFiatNames);
  const needsPersonalIbanAcknowledgement =
    !choices.continueWithout && (selectorInapplicable || personalIbanVerificationFailed);
  const providerSwitchTarget =
    verifiedFrick && yapealAlternative !== undefined
      ? PersonalIbanProvider.YAPEAL
      : buy !== undefined &&
          isVerifiedYapealPersonalIbanResponse(buy) &&
          sentProvider !== PersonalIbanProvider.FRICK &&
          kycAllowsFrick
        ? PersonalIbanProvider.FRICK
        : undefined;

  const confirm = useCallback(
    async (quote: Buy): Promise<ConfirmResult> => {
      const run = generation.current;
      setConfirmError(undefined);
      try {
        await confirmFor(quote.id);
      } catch (e) {
        const error = e as ApiError;
        // The API answers 409 when the quote was confirmed already (a lost first answer); the same status for a
        // deactivated quote is no success.
        if (error.statusCode === 409 && error.message === 'Transaction request is already confirmed')
          return 'confirmed';
        if (run !== generation.current) return 'stale';
        setConfirmError(error.message ?? 'Unknown error');
        return 'failed';
      }
      return 'confirmed';
    },
    [confirmFor],
  );

  return {
    assets,
    assetsLoaded,
    currencies,
    amount,
    currency,
    asset,
    state,
    setAmount,
    setCurrency: setCurrencyName,
    setAsset: setAssetName,
    retry: () => setRetryToken((token) => token + 1),
    needsPersonalIbanAcknowledgement,
    personalIbanVerificationFailed,
    personalIbanMismatch:
      buy !== undefined &&
      effectivePersonalIban !== undefined &&
      !isPersonalIbanApplicable(buy.currency.name, FiatPaymentMethod.BANK, activeFiatNames),
    frickFallbackHint: choices.frickFallbackHint === true,
    showBank: verifiedFrick,
    providerSwitchTarget,
    frickCurrencies: displayedFrickCurrencies(activeFiatNames),
    activeFiatNames,
    continueWithoutPersonalIban: () => {
      // An unverifiable provider answer is dropped completely; an inapplicable selector only needs the acknowledgement.
      if (personalIbanVerificationFailed) {
        updateChoices({
          suppressSelector: true,
          providerOverride: undefined,
          automaticFrickSuppressed: true,
          continueWithout: undefined,
        });
      } else {
        updateChoices({ continueWithout: true });
      }
    },
    showAvailableIban: () =>
      updateChoices({
        suppressSelector: true,
        automaticFrickSuppressed: true,
        providerOverride: undefined,
        continueWithout: undefined,
      }),
    switchProvider: (provider) =>
      updateChoices({ providerOverride: provider, automaticFrickSuppressed: undefined, frickFallbackHint: undefined }),
    confirm,
    confirmError,
  };
}
