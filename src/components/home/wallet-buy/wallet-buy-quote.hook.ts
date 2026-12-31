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
  useAsset,
  useAssetContext,
  useBuy,
  useFiat,
  useFiatContext,
  useUserContext,
} from '@dfx.swiss/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSessionUser } from '../../../contexts/session-user.context';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useWalletContext } from '../../../contexts/wallet.context';
import { BuyEstimate, isEstimateQuoteError, useBuyEstimate } from '../../../hooks/buy-estimate.hook';
import useDebounce from '../../../hooks/debounce.hook';
import { usePersonalIbanRows } from '../../../hooks/personal-iban-rows.hook';
import { usePersonalIbanSelection } from '../../../hooks/personal-iban.hook';
import { personalIbanCurrencies } from '../../../util/personal-iban';
import { planPersonalIbanRequest, readPersonalIbanAnswer } from '../../../util/personal-iban-choice';
import { isProvisionalApproval } from '../../../util/provisional-approval';
import { EvmLoginError, type EvmTrade } from '../wallet-trade-kit/evm-orders.hook';
import { EVM_CONFIRM_FAILED, isEvmAsset, type EvmLoginFault } from '../wallet-trade-kit/evm-trade';
import { hasCapability } from './wallet-buy-capabilities';

// The amount the wallet's buy starts with.
export const DEFAULT_BUY_AMOUNT = '100';
// How long the typing settles before a quote is asked for (as the app's buy form).
export const QUOTE_DEBOUNCE_MS = 500;
// How long the currencies and assets of the DFX API may take before the page says it could not load them.
export const CATALOG_TIMEOUT_MS = 10_000;
// How long a confirmation may take before the page says its result is unknown.
export const CONFIRM_TIMEOUT_MS = 20_000;
// How long each quote request (the first answer, the exact price, the quote of a switched provider) may take before
// the page says DFX could not be reached and offers to try again.
export const QUOTE_TIMEOUT_MS = 30_000;
// How long the buy waits for the user of the current session (its capabilities) before it counts the session as one
// without them: the limit of the wait for the SDK's user (usePersonalIbanRows, 10 s).
export const SESSION_USER_TIMEOUT_MS = 10_000;

// The quote errors the API answers in the quote that verification, data, a limit or a restriction stand behind.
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
  // sent in the quote only while the API's switch kycTaxResidence is on
  TransactionError.TAX_RESIDENCE_REQUIRED,
  TransactionError.EMAIL_REQUIRED,
];

// A typed amount as the buy takes it: digits with at most one decimal separator (a point, or a comma) and at most two
// decimals, as CHF and EUR are paid. Anything else (a sign, a thousands separator, a third decimal, letters) is
// refused, never read another way. Empty is no amount yet.
export type ParsedAmount = { kind: 'empty' } | { kind: 'invalid' } | { kind: 'amount'; value: number; text: string };

export function parseBuyAmount(typed: string): ParsedAmount {
  const text = typed.trim();
  if (text === '') return { kind: 'empty' };
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text);
  if (!match) return { kind: 'invalid' };
  // Leading zeros count for nothing ("0000000100.00" is 100). The limit of a buy is the API's (REVIEW.md, "The app
  // holds no authority"), so an amount over it is asked for and the API's answer shows. Only the number itself has a
  // bound: at most 13 digits before the separator, with at most two decimals 15 significant digits, which a JavaScript
  // number carries exactly there and back. A longer amount would be rounded (9007199254740993 reads as
  // 9007199254740992), so it is refused, never sent as another amount.
  const integer = match[1].replace(/^0+(?=\d)/, '');
  if (integer.length > 13) return { kind: 'invalid' };
  const normalized = match[2] === undefined ? integer : `${integer}.${match[2]}`;
  return { kind: 'amount', value: Number(normalized), text: normalized };
}

// What the buy's first step shows.
export type WalletBuyQuoteState =
  // No amount to quote (empty or zero).
  | { kind: 'idle' }
  // The typed amount is not one the buy takes.
  | { kind: 'invalid' }
  // A quote is asked for (or the typing has not settled).
  | { kind: 'loading' }
  // The account's quote, checked; `final` once the exact price came back valid (only a final quote is confirmed).
  // `requested`: the amount the quote was asked with. The DFX API builds the payment request (the QR code) from it,
  // while the answer's `amount` is rounded down (floorReadable of the API, a floating-point floor that may lose a cent:
  // 64.07 answers 64.06). The transfer shows, copies and encodes `requested`, never the answer's `amount`.
  | { kind: 'quote'; buy: Buy; final: boolean; provider?: PersonalIbanProvider; key: string; requested: number }
  // The amount is below the minimum or above the maximum.
  | { kind: 'amount'; buy: Buy; error: TransactionError.AMOUNT_TOO_LOW | TransactionError.AMOUNT_TOO_HIGH }
  // Verification, data, a limit or a restriction stands before the buy.
  // `estimate`: the standard estimate (switch buyPriceEstimate on). `received`: with that switch off, the amount an answer
  // with such an error names itself (never one of a refusal), shown without rate and fees.
  | { kind: 'kyc'; error: TransactionError; estimate?: BuyEstimate; received?: number }
  // DFX refused (its message, shown, never read) or could not be reached (`unreachable`: no answer, status 0, or a
  // server fault).
  | { kind: 'error'; message: string; unreachable: boolean }
  // The DFX login was refused: the wallet signs in again.
  | { kind: 'expired' }
  // The wallet's EVM address could not be used for the order.
  | { kind: 'evmLogin'; fault: EvmLoginFault }
  // The personal IBAN selector of the link is not recognized.
  | { kind: 'unrecognized' };

// The currencies and assets of the DFX API the buy needs: loading, could not be loaded (the page offers to try again),
// or there.
export type CatalogState = 'loading' | 'failed' | 'ready';

// The account-scoped choices around the personal IBAN, valid only for the account, selector and currency they were
// made for.
interface PersonalIbanChoices {
  scope: string;
  providerOverride?: PersonalIbanProvider;
  automaticFrickSuppressed?: boolean;
  // The API refused a quote with a personal IBAN; the buy asked again without one (the general hint shows).
  personalIbanFallbackHint?: boolean;
  suppressSelector?: boolean;
  continueWithout?: boolean;
}

// What a confirmation proved (readConfirmation below). The wallet reads the status and the typed `code` of the API's
// answer, never its message text (CONTRIBUTING.md, "The app holds no authority"):
// - `confirmed`: the API answered 200, the order now waits for the payment;
// - `earlier`: 409 with the code TRANSACTION_REQUEST_ALREADY_CONFIRMED, the API does not say how far the order is;
// - `dead`: the API no longer takes the quote (any 400, or 404), it is never confirmed again;
// - `unknown`: whether the quote is confirmed is not known - no answer within CONFIRM_TIMEOUT_MS, none reached the
//   browser at all (no status, status 0), a gateway answered (502, 503, 504 without the code of a paused buy), or any
//   other 409 (among them the API's conditional update that changed no row, which has no code); the same quote may be
//   confirmed again;
// - `failed`: any other refusal, among them a paused buy (503 TRANSACTIONS_PAUSED), shown with the API's message;
// - `busy`: a confirmation of the same quote runs already.
export type ConfirmResult = 'confirmed' | 'earlier' | 'dead' | 'failed' | 'busy' | 'unknown';

// The code of the DFX API's 409 for a quote confirmed already, its status Completed or WaitingForPayment (confirmBuy of
// buy.controller.ts and error-code.ts of DFXswiss/backend).
export const TRANSACTION_REQUEST_ALREADY_CONFIRMED = 'TRANSACTION_REQUEST_ALREADY_CONFIRMED';
// The code of the DFX API's refusal while buying is switched off (CheckTransactionsAvailable of
// src/shared/services/transaction-availability.ts in DFXswiss/api, 503): a refusal before any confirmation, no gateway.
export const TRANSACTIONS_PAUSED = 'TRANSACTIONS_PAUSED';
// The answers of a gateway in front of the API, after which the API may still have stored a confirmation.
const GATEWAY_STATUSES: readonly number[] = [502, 503, 504];

// The typed code of a refusal, where the API sends one.
function errorCode(error: ApiError): unknown {
  return (error as { code?: unknown }).code;
}

// The codes PUT /v1/buy/paymentInfos sends with a refused quote (field `code`; QuoteErrorCodes of
// src/shared/exceptions/error-code.ts in DFXswiss/backend), and the reason each one stands for. A refusal without one
// of these codes shows the API's message; the message itself is never read.
const QUOTE_REFUSAL_CODES: Readonly<Record<string, TransactionError>> = {
  KycRequired: TransactionError.KYC_REQUIRED,
  EmailRequired: TransactionError.EMAIL_REQUIRED,
  RecommendationRequired: TransactionError.RECOMMENDATION_REQUIRED,
  PaymentMethodNotAllowed: TransactionError.PAYMENT_METHOD_NOT_ALLOWED,
};

// The reason of a refused quote, by its code.
function refusalReason(error: ApiError): TransactionError | undefined {
  const code = errorCode(error);
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(QUOTE_REFUSAL_CODES, code)
    ? QUOTE_REFUSAL_CODES[code]
    : undefined;
}

export interface WalletBuyQuote {
  catalog: CatalogState;
  retryCatalog: () => void;
  assets: Asset[];
  currencies: Fiat[];
  amount: string;
  currency?: Fiat;
  asset?: Asset;
  state: WalletBuyQuoteState;
  setAmount: (amount: string) => void;
  setCurrency: (name: string) => void;
  setAsset: (uniqueName: string) => void;
  retry: () => void;
  // Personal IBAN. The customer acknowledges before anything is payable: an answer that could not be verified, or the
  // link's selector for a currency the API's list does not allow (the latter already before the offer, whatever its
  // answer).
  needsPersonalIbanAcknowledgement: boolean;
  personalIbanVerificationFailed: boolean;
  // The currencies GET /v1/fiat marks personalIbanAvailable (undefined until the list loaded): the only ones Bank Frick
  // is asked for, and the ones the sentence of an inapplicable selector names.
  personalIbanCurrencies: string[] | undefined;
  // The notice of the name screening, as the API asks for it (screeningNoticeRequired of the session's user, none after
  // the wait for it ran out).
  screeningNotice: boolean;
  // The buy asks without a personal IBAN although one was chosen: the API refused the quote with it, or Bank Frick was
  // chosen without the API's capability for it.
  personalIbanFallbackHint: boolean;
  // How many times the buy fell back from a refused personal IBAN.
  personalIbanFallbacks: number;
  // The automatic Bank Frick default may still apply (the account's user or rows have not answered): no quote may open
  // the transfer yet.
  providerPending: boolean;
  showBank: boolean;
  providerSwitchTarget?: PersonalIbanProvider;
  continueWithoutPersonalIban: () => void;
  showAvailableIban: () => void;
  switchProvider: (provider: PersonalIbanProvider) => void;
  // Confirms the final quote the customer saw (PUT /buy/paymentInfos/:id/confirm), once per quote at a time; a quote
  // the API called dead is never confirmed again.
  // `onLate` gets the definite answer of this attempt when it comes after CONFIRM_TIMEOUT_MS (the result was unknown).
  confirm: (buy: Buy, onLate?: (result: 'confirmed' | 'earlier' | 'dead') => void) => Promise<ConfirmResult>;
  confirmError?: string;
  // The quote id the confirmation error came for: the page shows the error only with exactly that quote.
  confirmErrorQuoteId?: number;
  deadQuotes: number[];
}

// A quote answer as the buy reads it: an offer, a limit of the amount, a reason that stands before the buy, or no valid
// offer at all. The same for the first answer and the exact price.
type Classified =
  | { kind: 'offer' }
  | { kind: 'amount'; error: TransactionError.AMOUNT_TOO_LOW | TransactionError.AMOUNT_TOO_HIGH }
  | { kind: 'kyc'; error: TransactionError }
  | { kind: 'invalid' };

export function classifyBuy(buy: Buy): Classified {
  // A provisional approval shows its deposit details although the quote itself stays invalid.
  if (isProvisionalApproval(buy)) return { kind: 'offer' };
  if (buy.error === TransactionError.AMOUNT_TOO_LOW || buy.error === TransactionError.AMOUNT_TOO_HIGH) {
    return { kind: 'amount', error: buy.error };
  }
  if (buy.error !== undefined && KYC_QUOTE_ERRORS.includes(buy.error)) return { kind: 'kyc', error: buy.error };
  // Only an answer the API marks valid (exactly true) is an offer; a missing or another value is none.
  if (buy.error !== undefined || buy.isValid !== true) return { kind: 'invalid' };
  return { kind: 'offer' };
}

// The answer of a refused request: no answer reaches the browser (status 0 or none) or the server failed.
function unreachable(error: ApiError): boolean {
  return error.statusCode === undefined || error.statusCode === 0 || error.statusCode >= 500;
}

// `evm`: the wallet's EVM side (evm-orders.hook.ts). Its networks add their assets to the wallet's Bitcoin, and an order
// of such an asset is asked for and confirmed with the wallet's EVM address, to which DFX then delivers.
export function useWalletBuyQuote(blockchain: Blockchain, evm?: EvmTrade): WalletBuyQuote {
  const { currency: prefCurrency } = useSettingsContext();
  const { currencies: buyCurrencies, receiveFor, confirmFor } = useBuy();
  const { receiveEstimate } = useBuyEstimate();
  const { currencies: fiatCurrencies } = useFiatContext();
  const { getCurrency, getDefaultCurrency, getCurrencies } = useFiat();
  const { assets: assetMap, assetsLoading, getAssets } = useAssetContext();
  const { getAssets: fetchAssets } = useAsset();
  const { user, isUserLoading } = useUserContext();
  // The capabilities come from the user of the current session only (session-user.context.tsx): none while it is not
  // loaded, none of a session left behind.
  const { user: sessionUser, isSettled: sessionUserSettled, session: sessionKey } = useSessionUser();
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
  // How many times the buy fell back from a refused personal IBAN (the flow binds the end of its provider switch to it).
  const [fallbacks, setFallbacks] = useState(0);
  // The customer changed the amount, currency or asset: from then on the quote waits for the typing to settle.
  const [touched, setTouched] = useState(false);
  // The session whose wait for its user ran out (its identity).
  const [sessionUserTimeout, setSessionUserTimeout] = useState<string>();
  const [stored, setState] = useState<WalletBuyQuoteState>({ kind: 'idle' });
  const [choicesState, setChoices] = useState<PersonalIbanChoices>({ scope: '' });
  const [confirmFailure, setConfirmFailure] = useState<{ quoteId: number; message: string }>();
  const [deadQuotes, setDeadQuotes] = useState<number[]>([]);
  const [ownCurrencies, setOwnCurrencies] = useState<Fiat[]>();
  const [ownAssets, setOwnAssets] = useState<Asset[]>();
  const [catalogTimedOut, setCatalogTimedOut] = useState(false);
  const [catalogToken, setCatalogToken] = useState(0);
  const catalogAttempt = useRef(0);
  const generation = useRef(0);
  const confirming = useRef<number | undefined>(undefined);

  // The assets the buy offers: the public, buyable assets of the wallet's chain and then of its EVM networks, from the
  // DFX API's list (the app's list, or the one fetched again after a failure).
  const evmNetworks = evm?.networks;
  const assets = useMemo(() => {
    const listed = (chains: Blockchain[]) =>
      ownAssets?.filter((asset) => chains.includes(asset.blockchain)) ??
      getAssets(chains, { buyable: true, comingSoon: false });
    return [...listed([blockchain]), ...(evmNetworks?.length ? listed(evmNetworks) : [])].filter(
      (asset) => asset.category === AssetCategory.PUBLIC,
    );
  }, [getAssets, blockchain, evmNetworks, assetMap, ownAssets]);
  const asset = assets.find((item) => item.uniqueName === assetName) ?? assets[0];

  // The currencies a buy is paid in, from the DFX API (the app's list, or the one fetched again after a failure); the
  // first choice the one of the settings.
  const currencyList = ownCurrencies ?? buyCurrencies;
  const currencies = useMemo(() => (currencyList ?? []).filter((item) => item.sellable), [currencyList]);
  const currency =
    getCurrency(currencies, currencyName) ??
    getCurrency(currencies, prefCurrency?.name) ??
    getDefaultCurrency(currencies);

  const assetsLoaded = ownAssets !== undefined || (!assetsLoading && assetMap.size > 0);
  const catalogLoaded = currencyList !== undefined && assetsLoaded;
  const catalog: CatalogState = catalogLoaded ? 'ready' : catalogTimedOut ? 'failed' : 'loading';

  // Neither list may keep the page loading for ever: after CATALOG_TIMEOUT_MS it says so and offers to try again.
  useEffect(() => {
    if (catalogLoaded) return;
    const timer = setTimeout(() => setCatalogTimedOut(true), CATALOG_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [catalogLoaded, catalogToken]);

  // Try again asks for both lists that are still missing; a refusal of either fails again. Each try has its number
  // (`catalogAttempt`): the lists, the refusal and the deadline of an older try change nothing once a newer one runs
  // (the deadline is bound to the try by `catalogToken`, see above).
  const retryCatalog = () => {
    const own = ++catalogAttempt.current;
    const current = () => own === catalogAttempt.current;
    setCatalogTimedOut(false);
    setCatalogToken((token) => token + 1);
    const fail = () => {
      if (current()) setCatalogTimedOut(true);
    };
    if (currencyList === undefined) {
      getCurrencies()
        .then((list) => {
          if (current()) setOwnCurrencies(list.filter((item) => item.buyable || item.sellable));
        })
        .catch(fail);
    }
    if (!assetsLoaded) {
      fetchAssets([blockchain, ...(evmNetworks ?? [])])
        .then((list) => {
          if (current()) setOwnAssets(list.filter((item) => item.buyable && !item.comingSoon));
        })
        .catch(fail);
    }
  };

  // The currencies GET /v1/fiat marks personalIbanAvailable, as on the app's buy page: Bank Frick is asked only for
  // these; undefined until the list loaded. The list Try again fetched itself (ownCurrencies) counts the same way.
  const personalIbanCurrencyNames = personalIbanCurrencies(ownCurrencies ?? fiatCurrencies);
  const scope = `${customerIdentity}|${requestedPersonalIban}|${currency?.name}`;
  const choices: PersonalIbanChoices = choicesState.scope === scope ? choicesState : { scope };
  const updateChoices = (change: Omit<PersonalIbanChoices, 'scope'>) =>
    setChoices((previous) => ({ ...(previous.scope === scope ? previous : {}), ...change, scope }));

  const effectivePersonalIban = choices.suppressSelector ? undefined : personalIban;
  const personalIbanSelector = choices.suppressSelector ? undefined : requestedPersonalIban;
  // The user of the current session is not known yet. Its wait has the same limit as the wait for the SDK's user
  // (SESSION_USER_TIMEOUT_MS): after it, the session counts as one without capabilities (no Bank Frick, no notice of the
  // name screening), and the choice of the provider is decided.
  // The limit is bound to the running session (its identity), not to the account: once it ran out for this session,
  // neither capability counts for it, also when its user answers later; another session waits anew.
  const sessionUserTimedOut = sessionKey !== undefined && sessionUserTimeout === sessionKey;
  const sessionUserOpen = hasAuthenticatedCustomer && sessionUserSettled !== true && !sessionUserTimedOut;
  useEffect(() => {
    if (!hasAuthenticatedCustomer || sessionUserSettled === true || sessionKey === undefined) return;
    const waiting = sessionKey;
    const timer = setTimeout(() => setSessionUserTimeout(waiting), SESSION_USER_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [hasAuthenticatedCustomer, sessionUserSettled, sessionKey]);
  // Whether the account may hold a Bank Frick personal IBAN, as the API says (capabilities.canRequestPersonalIban of
  // the current session's user); without that answer, and after its wait ran out, no Bank Frick choice.
  const personalIbanAllowed = !sessionUserTimedOut && hasCapability(sessionUser, 'canRequestPersonalIban');
  // The notice of the name screening, decided the same way (capabilities.screeningNoticeRequired): the transfer reads
  // only this.
  const screeningNotice = !sessionUserTimedOut && hasCapability(sessionUser, 'screeningNoticeRequired');
  // The choice of the personal IBAN, shared with the app's buy page (src/util/personal-iban-choice.ts).
  const plan = planPersonalIbanRequest({
    currencyName: currency?.name,
    paymentMethod: FiatPaymentMethod.BANK,
    personalIbanCurrencies: personalIbanCurrencyNames,
    activePersonalIbans,
    providerOverride: choices.providerOverride,
    requestedPersonalIban,
    personalIbanSelector,
    effectivePersonalIban,
    automaticFrickSuppressed: choices.automaticFrickSuppressed === true,
    isUserLoading: isActiveUserLoading,
    userLoadTimedOut,
    personalIbanAllowed,
    personalIbanRowsSettled,
    hasAuthenticatedCustomer,
    isWalletInitialized,
  });
  // Bank Frick only with the API's capability, on every way it is chosen (the account's default, the link's selector, a
  // switch): without it (also while it loads or is missing) the quote asks for no personal IBAN and the page says so,
  // as after a refusal. The shared plan stays as the app's buy page uses it.
  const frickWithoutCapability = plan.requestProvider === PersonalIbanProvider.FRICK && !personalIbanAllowed;
  const requestProvider = frickWithoutCapability ? undefined : plan.requestProvider;
  // Whether the automatic Bank Frick default may still apply: the account's user, its capability or its personal IBAN
  // rows have not answered yet (and the wait for the user has not run out). The quote does not wait for them (REVIEW.md,
  // "Every page and every API call within its maximum response time"): it asks with the provider the plan gives so far,
  // and asks again once they make it Bank Frick. Meanwhile no quote may open the transfer (`providerPending`), so
  // nobody pays to an IBAN that is about to be replaced.
  const automaticFrickOpen =
    hasAuthenticatedCustomer &&
    plan.eligible &&
    choices.providerOverride === undefined &&
    requestedPersonalIban === undefined &&
    choices.automaticFrickSuppressed !== true;
  // A link's selector or a switch to Bank Frick waits for the user of the current session as well: before its answer
  // the quote goes without a personal IBAN, which is not payable until it is known whether Bank Frick applies.
  const providerPending =
    (automaticFrickOpen &&
      !userLoadTimedOut &&
      (isActiveUserLoading || sessionUserOpen || (personalIbanAllowed && !personalIbanRowsSettled))) ||
    (plan.requestProvider === PersonalIbanProvider.FRICK && sessionUserOpen);

  const parsed = parseBuyAmount(amount);
  // What the customer typed or chose: the amount, currency and asset, and the account. Only these settle
  // (QUOTE_DEBOUNCE_MS); a provider the page learns later asks at once.
  const typed =
    parsed.kind === 'amount' && parsed.value > 0 && currency && asset
      ? JSON.stringify({
          amount: parsed.value,
          currency: currency.name,
          asset: asset.uniqueName,
          account: customerIdentity ?? null,
        })
      : undefined;
  const settledTyped = useDebounce(typed, QUOTE_DEBOUNCE_MS);
  // The first quote goes at once (REVIEW.md, response times: the prefilled amount waits for nothing); once the customer
  // changed the amount, currency or asset, a quote waits for the typing to settle.
  const typedReady = !touched || settledTyped === typed;
  // Everything a quote answers for: amount, currency, asset, provider and the account. A quote of another key is not
  // shown (QuoteState binds it).
  const live =
    parsed.kind === 'amount' && parsed.value > 0 && currency && asset
      ? JSON.stringify({
          amount: parsed.value,
          currency: currency.name,
          asset: asset.uniqueName,
          provider: requestProvider ?? null,
          account: customerIdentity ?? null,
        })
      : undefined;

  useEffect(() => {
    generation.current += 1;
    const run = generation.current;
    // A request of an earlier key, or of a page that is gone, changes nothing and asks for nothing more.
    let active = true;
    const current = () => active && run === generation.current;
    const cleanup = () => {
      active = false;
    };

    if (parsed.kind === 'invalid') {
      setState({ kind: 'invalid' });
      return cleanup;
    }
    if (!live || !currency || !asset || parsed.kind !== 'amount') {
      setState({ kind: 'idle' });
      return cleanup;
    }
    // No wait for the account's user and personal IBAN rows (REVIEW.md, response times): the quote goes out with them.
    // The first quote goes at once; only what the customer types or chooses settles first.
    if (!typedReady || plan.waitForExplicitCustomer) {
      setState({ kind: 'loading' });
      return cleanup;
    }
    if (plan.unsupportedSelector) {
      setState({ kind: 'unrecognized' });
      return cleanup;
    }

    const data: BuyPaymentInfo = {
      amount: parsed.value,
      currency,
      asset,
      paymentMethod: FiatPaymentMethod.BANK,
      ...(requestProvider !== undefined ? { personalIbanProvider: requestProvider } : {}),
    };

    // A quote refused until verification still shows its price (switch buyPriceEstimate): display only. The estimate is
    // asked for together with the account's quote (REVIEW.md: no request waits for another one), once per run, and shows
    // only when the account's answer is the verification error that asks for it; otherwise it is dropped. It has
    // QUOTE_TIMEOUT_MS like every quote request: a later answer changes nothing, and the notice stays without a price.
    // With buyPriceEstimate off (CONTRIBUTING.md, buyPriceEstimate), an answer with such an error shows its own amount in
    // "You get about", without rate and fees; a refusal (`answer` undefined) shows none.
    let estimateTimer: ReturnType<typeof setTimeout> | undefined;
    let estimate: Awaited<ReturnType<typeof receiveEstimate>> | undefined;
    // The notice of verification that waits for the estimate: its error and the state it is (`writes`).
    let estimateNotice: { error: TransactionError; at: number } | undefined;
    // Every state this run puts counts (`writes`): the estimate completes only the notice of verification it was asked
    // for, and lapses once any other state replaced it.
    let writes = 0;
    const put = (next: WalletBuyQuoteState) => {
      writes += 1;
      setState(next);
    };
    const kycState = (error: TransactionError, answer?: Buy) => {
      const received =
        !FeatureFlags.buyPriceEstimate && answer !== undefined && Number.isFinite(answer.estimatedAmount)
          ? answer.estimatedAmount
          : undefined;
      const wantsEstimate = FeatureFlags.buyPriceEstimate && isEstimateQuoteError(error);
      put({
        kind: 'kyc',
        error,
        ...(received !== undefined ? { received } : {}),
        ...(wantsEstimate && estimate !== undefined ? { estimate } : {}),
      });
      if (wantsEstimate && estimate === undefined) estimateNotice = { error, at: writes };
    };

    const receive = evm && isEvmAsset(asset) ? evm.receiveBuy : receiveFor;
    // An answer for another asset or network than the one asked for is no offer, whatever else it says.
    const classify = (buy: Buy): Classified =>
      isEvmAsset(asset) && (buy.asset?.id !== asset.id || buy.asset.blockchain !== asset.blockchain)
        ? { kind: 'invalid' }
        : classifyBuy(buy);

    // Shows an answer as the buy reads it; true when it is an offer.
    const show = (buy: Buy, final: boolean): boolean => {
      const read = classify(buy);
      if (read.kind === 'amount') put({ kind: 'amount', buy, error: read.error });
      else if (read.kind === 'kyc') kycState(read.error, buy);
      else if (read.kind === 'invalid') {
        // An error code the buy does not know, or an answer marked invalid: no offer, never shown as one.
        put({ kind: 'error', message: INVALID_OFFER, unreachable: false });
      } else {
        put({
          kind: 'quote',
          buy,
          final,
          provider: data.personalIbanProvider,
          key: live,
          requested: parsed.value,
        });
      }
      return read.kind === 'offer';
    };

    // The quote and its exact price are asked for at once (REVIEW.md: no request waits for another one). The run is
    // decided only once both answered, or once one of them ended it (no offer, or a refusal), all within
    // QUOTE_TIMEOUT_MS: without that by then the page says DFX could not be reached (Try again). Until it is decided no
    // offer is final, so nothing is payable; the exact price may show already. A late refusal of the first request after
    // a valid exact price therefore still counts (with its fallback), and once the run is decided no answer changes the
    // page any more.
    let ended = false;
    let firstOffer = false;
    let exactOffer: Buy | undefined;
    const deadline = setTimeout(() => {
      active = false;
      put({ kind: 'error', message: QUOTE_TIMED_OUT, unreachable: true });
    }, QUOTE_TIMEOUT_MS);
    const end = () => {
      ended = true;
      clearTimeout(deadline);
    };
    const open = () => current() && !ended;
    const cleanupWithDeadline = () => {
      clearTimeout(deadline);
      clearTimeout(estimateTimer);
      cleanup();
    };

    const refused = (error: ApiError) => {
      if (!open()) return;
      end();
      if (error instanceof EvmLoginError) {
        put({ kind: 'evmLogin', fault: error.fault });
        return;
      }
      // The login was refused: a retry would resend the same request.
      if (error.statusCode === 401) {
        put({ kind: 'expired' });
        return;
      }
      // The API refused a quote that asked for a personal IBAN (the provider the request sent, by the account's default,
      // a switch or the link's selector), with any code or none (owner decision of 2026-12-23): ask once again without
      // a personal IBAN and say so. That request sends no provider, so a refusal of it reads below; no second fallback.
      const status = error.statusCode;
      if (data.personalIbanProvider !== undefined && status !== undefined && status >= 400 && status < 500) {
        updateChoices({
          suppressSelector: true,
          automaticFrickSuppressed: true,
          providerOverride: undefined,
          continueWithout: undefined,
          personalIbanFallbackHint: true,
        });
        setFallbacks((count) => count + 1);
        return;
      }
      // A reason by the API's code (verification, an e-mail, a recommendation, the payment method).
      const reason = refusalReason(error);
      if (reason !== undefined) {
        kycState(reason);
        return;
      }
      // Any other refusal shows the API's message as it came; it is never compared.
      put({ kind: 'error', message: error.message ?? 'Unknown error', unreachable: unreachable(error) });
    };

    setState({ kind: 'loading' });
    if (FeatureFlags.buyPriceEstimate) {
      let inTime = true;
      estimateTimer = setTimeout(() => (inTime = false), QUOTE_TIMEOUT_MS);
      receiveEstimate({ currency, asset, amount: parsed.value, paymentMethod: FiatPaymentMethod.BANK })
        .then((answer) => {
          if (!inTime || !current()) return;
          estimate = answer;
          if (estimateNotice !== undefined && writes === estimateNotice.at) {
            put({ kind: 'kyc', error: estimateNotice.error, estimate });
          }
          estimateNotice = undefined;
        })
        .catch(() => undefined)
        .finally(() => clearTimeout(estimateTimer));
    }
    // The first answer shows as it is (not final), unless the exact price came first; when it is no offer, the run ends
    // with it. When the exact price is there already, it decides the run: the exact price becomes final.
    receive(data)
      .then((buy) => {
        if (!open()) return;
        if (classify(buy).kind !== 'offer') {
          show(buy, false);
          end();
          return;
        }
        firstOffer = true;
        if (exactOffer !== undefined) {
          end();
          show(exactOffer, true);
        } else {
          show(buy, false);
        }
      })
      .catch(refused);
    // The exact price is read like the first answer; only a valid exact price (or a provisional approval) is final, and
    // only once the first answer is an offer too.
    receive({ ...data, exactPrice: true })
      .then((exact) => {
        if (!open()) return;
        if (classify(exact).kind !== 'offer') {
          show(exact, true);
          end();
          return;
        }
        if (exact.exactPrice !== true && !isProvisionalApproval(exact)) {
          end();
          put({ kind: 'error', message: INVALID_OFFER, unreachable: false });
          return;
        }
        if (firstOffer) {
          end();
          show(exact, true);
        } else {
          exactOffer = exact;
          show(exact, false);
        }
      })
      .catch(refused);
    return cleanupWithDeadline;
    // The request is keyed by what it sends; the callbacks of the SDK are stable.
  }, [live, typedReady, parsed.kind, plan.waitForExplicitCustomer, plan.unsupportedSelector, retryToken]);

  // A quote shows only for the key it was asked for; until the request of the new key starts, the page loads.
  const state: WalletBuyQuoteState = stored.kind === 'quote' && stored.key !== live ? { kind: 'loading' } : stored;
  const buy = state.kind === 'quote' ? state.buy : undefined;
  const answer = readPersonalIbanAnswer(buy, {
    sentProvider: state.kind === 'quote' ? state.provider : undefined,
    personalIbanSelector,
    paymentMethod: FiatPaymentMethod.BANK,
    personalIbanCurrencies: personalIbanCurrencyNames,
    continueWithout: choices.continueWithout === true,
    hasYapealAlternative: plan.hasYapealAlternative,
    personalIbanAllowed,
  });
  // Bank Frick is offered as the other provider only for a currency the API's list allows by bank transfer, the check
  // the request makes (plan.eligible): for another one the request would ask for no provider, its key would not change
  // and the switch would never end. The shared answer stays as the app's buy page reads it.
  const providerSwitchTarget =
    answer.switchTarget === PersonalIbanProvider.FRICK && !plan.eligible ? undefined : answer.switchTarget;
  // A selector of the link for a currency the API's list does not allow: the notice and its acknowledgement come before
  // the offer, whatever the API answers it (the real API refuses a bank transfer in such a currency, also without a
  // provider). An unrecognized selector has its own notice; without the list nothing is known yet.
  const selectorMismatch =
    personalIbanSelector !== undefined &&
    !plan.unsupportedSelector &&
    personalIbanCurrencyNames !== undefined &&
    !plan.eligible;

  // How an answer of the API to a confirmation reads, in time or late.
  const readConfirmation = (quote: Buy, outcome: { ok: true } | { ok: false; error: ApiError | undefined }) => {
    if (outcome.ok) return 'confirmed' as const;
    const { error } = outcome;
    // The wallet's EVM address could not sign in for this confirmation, or DFX refused it: this attempt confirmed nothing.
    if (error instanceof EvmLoginError) return 'failed' as const;
    // No answer reached the browser (a network error: no status, or status 0): the request may have reached the server
    // and confirmed the quote, so its result is unknown, never a plain failure.
    if (error?.statusCode === undefined || error.statusCode === 0) return 'unknown' as const;
    // Buying is paused (TRANSACTIONS_PAUSED, 503): the API refused before any confirmation, so it is a failure with the
    // API's message, not a gateway; an unknown result of an earlier attempt stays. Only with the status 503 the API sends
    // it with: the code on another status reads by that status.
    if (error.statusCode === 503 && errorCode(error) === TRANSACTIONS_PAUSED) return 'failed' as const;
    // A gateway answered instead of the API (502, 503, 504): the API may have stored the confirmation behind it, so the
    // result is unknown too; Check again confirms the same quote id.
    if (GATEWAY_STATUSES.includes(error.statusCode)) return 'unknown' as const;
    if (error.statusCode === 409) {
      // The quote was confirmed already (a lost first answer); the API does not say whether the order still waits for
      // the payment or is complete.
      if (errorCode(error) === TRANSACTION_REQUEST_ALREADY_CONFIRMED) return 'earlier' as const;
      // Any other 409, among them the conditional update that changed no row (another confirmation of the quote ran at
      // the same time, or the quote was deactivated; no code): whether it is confirmed is not known.
      return 'unknown' as const;
    }
    // A quote the API no longer takes and one that is gone: no further confirmation of it. confirmBuy of
    // buy.controller.ts in DFXswiss/backend answers 400 only for a quote that is not valid or expired (older than its
    // waiting days), so every 400 ends the quote.
    if (error.statusCode === 404 || error.statusCode === 400) {
      setDeadQuotes((list) => (list.includes(quote.id) ? list : [...list, quote.id]));
      return 'dead' as const;
    }
    return 'failed' as const;
  };

  const confirm = useCallback(
    async (quote: Buy, onLate?: (result: 'confirmed' | 'earlier' | 'dead') => void): Promise<ConfirmResult> => {
      // One confirmation per quote at a time, never one of a quote the API called dead.
      if (confirming.current === quote.id) return 'busy';
      if (deadQuotes.includes(quote.id)) return 'dead';
      confirming.current = quote.id;
      setConfirmFailure(undefined);
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Without an answer within CONFIRM_TIMEOUT_MS the page stops waiting and the result is unknown; the request is still
      // watched. Its late answer, when it is definite (confirmed, confirmed before, dead), goes to `onLate` of exactly
      // this attempt for exactly this quote; the page decides what it settles.
      const send = evm && isEvmAsset(quote.asset) ? evm.confirmBuy : confirmFor;
      const request = send(quote.id).then(
        () => ({ ok: true }) as const,
        (error: ApiError | undefined) => ({ ok: false, error }) as const,
      );
      const outcome = await Promise.race([
        request,
        new Promise<'timeout'>((resolve) => (timer = setTimeout(() => resolve('timeout'), CONFIRM_TIMEOUT_MS))),
      ]);
      clearTimeout(timer);
      confirming.current = undefined;
      if (outcome === 'timeout') {
        void request.then((late) => {
          const result = readConfirmation(quote, late);
          if (result === 'confirmed' || result === 'earlier' || result === 'dead') onLate?.(result);
        });
        return 'unknown';
      }
      const result = readConfirmation(quote, outcome);
      if (result === 'failed') {
        const error = (outcome as { ok: false; error: ApiError | undefined }).error;
        const message = error instanceof EvmLoginError ? EVM_CONFIRM_FAILED : (error?.message ?? 'Unknown error');
        setConfirmFailure({ quoteId: quote.id, message });
      }
      return result;
    },
    [confirmFor, evm, deadQuotes],
  );

  return {
    catalog,
    retryCatalog,
    assets,
    currencies,
    amount,
    currency,
    asset,
    state,
    setAmount: (value) => {
      setTouched(true);
      setAmount(value);
    },
    setCurrency: (name) => {
      setTouched(true);
      setCurrencyName(name);
    },
    setAsset: (uniqueName) => {
      setTouched(true);
      setAssetName(uniqueName);
    },
    retry: () => setRetryToken((token) => token + 1),
    needsPersonalIbanAcknowledgement: answer.needsAcknowledgement || selectorMismatch,
    personalIbanVerificationFailed: answer.verificationFailed,
    personalIbanCurrencies: personalIbanCurrencyNames,
    screeningNotice,
    // The note of Bank Frick without the capability only once that is decided (not while the session's user loads).
    personalIbanFallbackHint: choices.personalIbanFallbackHint === true || (frickWithoutCapability && !providerPending),
    personalIbanFallbacks: fallbacks,
    providerPending,
    showBank: answer.verifiedFrick,
    providerSwitchTarget,
    // An unverifiable provider answer is dropped completely (the acknowledgement asks for nothing else without a check
    // of the currency).
    continueWithoutPersonalIban: () =>
      updateChoices({
        suppressSelector: true,
        providerOverride: undefined,
        automaticFrickSuppressed: true,
        continueWithout: undefined,
      }),
    showAvailableIban: () =>
      updateChoices({
        suppressSelector: true,
        automaticFrickSuppressed: true,
        providerOverride: undefined,
        continueWithout: undefined,
      }),
    switchProvider: (provider) =>
      updateChoices({
        providerOverride: provider,
        automaticFrickSuppressed: undefined,
        personalIbanFallbackHint: undefined,
      }),
    confirm,
    confirmError: confirmFailure?.message,
    confirmErrorQuoteId: confirmFailure?.quoteId,
    deadQuotes,
  };
}

// The sentence of an answer that is no valid offer (screens/buy).
export const INVALID_OFFER = 'This offer is not available. Please try again.';
// The message of a quote request without an answer within QUOTE_TIMEOUT_MS (shown as "DFX could not be reached").
export const QUOTE_TIMED_OUT = 'DFX did not answer in time.';
