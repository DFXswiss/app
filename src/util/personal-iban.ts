import {
  FiatPaymentMethod,
  PersonalIbanProvider,
  TransactionError,
  VirtualIban,
  VirtualIbanStatus,
} from '@dfx.swiss/react';

/** Bank Frick personal-IBAN accounts are held by DFX AG (routing sub-account), never the customer. */
export const FRICK_BANK_NAME = 'Bank Frick';
export const FRICK_ACCOUNT_HOLDER_NAME = 'DFX AG';

/**
 * Legacy personal-IBAN provider that predates Bank Frick. Yapeal accounts are held directly by
 * the customer (no fixed DFX-side holder name to pin, unlike Bank Frick).
 */
export const YAPEAL_BANK_NAME = 'Yapeal';

// The API decides which currencies offer a personal IBAN (`personalIbanAvailable` of GET /fiat), whether the account
// may request one (`canRequestPersonalIban` of /v2/user) and which collection account a quote offers next to it
// (`collectionAccount` and `collectionPaymentRequest` of the buy quote). The app keeps no IBAN, currency list or KYC
// level of its own for them; the readers below treat a missing or malformed value as "not offered", so an older API
// never leads to an account the API did not name.

/** The two currencies of the original copy, whose sentences have their own translations. */
const LEGACY_COPY_CURRENCIES: readonly string[] = ['EUR', 'CHF'];
const LEGACY_PERSONAL_IBAN_ERROR = 'Bank Frick personal IBANs are currently only available for EUR and CHF.';
const PERSONAL_IBAN_ERROR_TEMPLATE = 'Bank Frick personal IBANs are currently only available for {{currencies}}.';
const LEGACY_PERSONAL_IBAN_MISMATCH =
  'Your requested personal IBAN is only available for EUR and CHF bank transfers, so it was not used for this offer.';
const PERSONAL_IBAN_MISMATCH_TEMPLATE =
  'Your requested personal IBAN is only available for {{currencies}} bank transfers, so it was not used for this offer.';
// the API offers a personal IBAN for no currency: the sentences name none
const NO_CURRENCY_PERSONAL_IBAN_ERROR = 'Bank Frick personal IBANs are currently not available.';
const NO_CURRENCY_PERSONAL_IBAN_MISMATCH =
  'Your requested personal IBAN is currently not available, so it was not used for this offer.';

/**
 * Names of the currencies of the fiat list (GET /fiat) for which the API offers a personal IBAN, in the order of the
 * list. Undefined while the list has not loaded: nothing is offered until the API has answered. A currency without
 * the flag (an older API) offers none.
 */
export function personalIbanCurrencies(fiats: readonly object[] | null | undefined): string[] | undefined {
  if (fiats == null) return undefined;
  return fiats
    .filter((fiat) => (fiat as { personalIbanAvailable?: unknown }).personalIbanAvailable === true)
    .map((fiat) => (fiat as { name?: unknown }).name)
    .filter((name): name is string => typeof name === 'string');
}

/**
 * True only when the API says explicitly that the currency (an entry of GET /fiat) offers no personal IBAN. A
 * currency without the flag (an older API) is unknown and not declined, so nothing is offered for it either way.
 */
export function isPersonalIbanDeclined(fiat: object | undefined): boolean {
  return (fiat as { personalIbanAvailable?: unknown } | undefined)?.personalIbanAvailable === false;
}

/** Whether the account may request a personal IBAN (capability canRequestPersonalIban of /v2/user). */
export function canRequestPersonalIban(user: object | undefined): boolean {
  const capabilities = (user as { capabilities?: { canRequestPersonalIban?: unknown } } | undefined)?.capabilities;
  return capabilities?.canRequestPersonalIban === true;
}

// The copy only, it decides nothing: the original sentences name EUR and CHF literally and keep their translations,
// so they are shown when the API offers exactly these two, and while its list has not loaded (the template would
// have no currencies to name); every other set uses the template with the API's list.
function usesLegacyCopy(currencies: readonly string[] | undefined): boolean {
  return (
    currencies === undefined ||
    (currencies.length === LEGACY_COPY_CURRENCIES.length &&
      LEGACY_COPY_CURRENCIES.every((name) => currencies.includes(name)))
  );
}

/** Uninterpolated mismatch sentence; callers pass `{{currencies}}` through translate. */
export function personalIbanMismatchSentence(currencies?: readonly string[]): string {
  if (currencies?.length === 0) return NO_CURRENCY_PERSONAL_IBAN_MISMATCH;
  return usesLegacyCopy(currencies) ? LEGACY_PERSONAL_IBAN_MISMATCH : PERSONAL_IBAN_MISMATCH_TEMPLATE;
}

/**
 * Case-insensitive match against every recognized PersonalIbanProvider member (Frick, Yapeal,
 * and any future member added to the SDK enum) - looked up via Object.values, not two hardcoded
 * ifs, so a newly added provider is picked up automatically. Returns the canonical enum value on
 * a match, the original value otherwise (so an unrecognized selector is never silently dropped
 * before the fail-closed check below runs).
 */
export function normalizePersonalIban(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const match = parsePersonalIbanProvider(value);
  return match ?? value;
}

/** Parses a personal-IBAN provider selector case-insensitively. */
export function parsePersonalIbanProvider(value: string): PersonalIbanProvider | undefined {
  return Object.values(PersonalIbanProvider).find((provider) => provider.toLowerCase() === value.toLowerCase());
}

/** True when normalizing the selector yields a recognized PersonalIbanProvider member. */
export function isExplicitPersonalIbanRequest(value: string | undefined): boolean {
  return value !== undefined && parsePersonalIbanProvider(value) !== undefined;
}

/** Builds the personalIbanProvider request fragment for any recognized provider, empty otherwise. */
export function toPersonalIbanProviderRequest(value: string | undefined): {
  personalIbanProvider?: PersonalIbanProvider;
} {
  if (value === undefined) return {};
  const provider = parsePersonalIbanProvider(value);
  return provider === undefined ? {} : { personalIbanProvider: provider };
}

/**
 * True when the customer set a personal-IBAN selector that is not a recognized
 * PersonalIbanProvider member (e.g. a typo, or a provider not (yet) supported). The API used to
 * be the sole source of truth for this (fail-closed @IsEnum validation on the backend DTO); the
 * frontend now has the same authoritative provider set via the SDK enum, so this fails closed
 * locally with the identical PersonalIbanProviderUnsupported copy instead of silently building
 * a request that omits the selector and falls back to an ordinary bank-transfer quote.
 */
export function isUnrecognizedPersonalIbanSelector(value: string | undefined): boolean {
  return value !== undefined && !isExplicitPersonalIbanRequest(value);
}

/**
 * True when the API offers a personal IBAN for the currency (see personalIbanCurrencies) and the method is BANK.
 * False while the currencies are not known yet.
 */
export function isPersonalIbanApplicable(
  currencyName: string | undefined,
  paymentMethod: FiatPaymentMethod | undefined,
  currencies: readonly string[] | undefined,
): boolean {
  return (
    currencyName !== undefined &&
    currencies !== undefined &&
    currencies.includes(currencyName) &&
    paymentMethod === FiatPaymentMethod.BANK
  );
}

interface EffectivePersonalIbanProviderParams {
  providerOverride?: PersonalIbanProvider;
  hasRequestedPersonalIbanSelector: boolean;
  personalIban?: string;
  hasYapealAlternative: boolean;
  isUserLoading: boolean;
  /** The API's capability canRequestPersonalIban of the account. */
  personalIbanAllowed: boolean;
  automaticFrickSuppressed: boolean;
}

/** Applies the shared provider precedence used by both buy quote screens. */
export function deriveEffectivePersonalIbanProvider({
  providerOverride,
  hasRequestedPersonalIbanSelector,
  personalIban,
  hasYapealAlternative,
  isUserLoading,
  personalIbanAllowed,
  automaticFrickSuppressed,
}: EffectivePersonalIbanProviderParams): PersonalIbanProvider | undefined {
  if (providerOverride !== undefined) return providerOverride;
  if (hasRequestedPersonalIbanSelector) {
    return toPersonalIbanProviderRequest(personalIban).personalIbanProvider;
  }
  if (hasYapealAlternative && !isUserLoading && personalIbanAllowed && !automaticFrickSuppressed) {
    return PersonalIbanProvider.FRICK;
  }
  return undefined;
}

/**
 * Compatibility check for an explicit Frick personal-IBAN quote response.
 * Bank Frick does not open accounts in the customer's name — holder stays DFX AG, only the IBAN
 * is customer-unique. Rejects ordinary/legacy responses from rolled-back APIs that strip the
 * selector or label the customer as holder.
 */
export function isVerifiedFrickPersonalIbanResponse(info: {
  isPersonalIban?: boolean;
  bank?: string;
  name?: string;
}): boolean {
  return info.isPersonalIban === true && info.bank === FRICK_BANK_NAME && info.name === FRICK_ACCOUNT_HOLDER_NAME;
}

/**
 * Compatibility check for an explicit Yapeal personal-IBAN quote response. Yapeal accounts are
 * customer-held, so unlike the Frick check above there is no fixed holder name to pin - only the
 * bank label and the isPersonalIban flag identify a genuine Yapeal response.
 */
export function isVerifiedYapealPersonalIbanResponse(info: { isPersonalIban?: boolean; bank?: string }): boolean {
  return info.isPersonalIban === true && info.bank === YAPEAL_BANK_NAME;
}

/**
 * The customer's existing, still-payable Yapeal personal IBAN for a given currency, or undefined
 * if none qualifies. Used to decide whether the Bank Frick default can safely be offered as a
 * switch-back target, and whether the automatic Frick default may apply at all (it must never
 * apply to a customer who has no Yapeal row to fall back to on a KYC rejection).
 */
export function getYapealAlternative(
  personalIbans: VirtualIban[] | undefined,
  currencyName: string | undefined,
): VirtualIban | undefined {
  if (personalIbans === undefined || currencyName === undefined) return undefined;
  return personalIbans.find(
    (iban) =>
      iban.bank === YAPEAL_BANK_NAME &&
      iban.currency === currencyName &&
      iban.active === true &&
      iban.acceptsPayments === true &&
      (iban.status === undefined || iban.status === VirtualIbanStatus.ACTIVE),
  );
}

/** The shared collection account a buy quote offers next to its personal IBAN, as the API names it. */
export interface OfferedCollectionAccount {
  iban: string;
  bic: string;
  bank?: string;
  sepaInstant: boolean;
  /** The API's payment request for this account; absent means no QR code for it. */
  paymentRequest?: string;
}

/**
 * The collection account to offer as a display-only alternative to the quote's personal IBAN, or undefined if none
 * should be offered. Typical reason to offer it: the customer's e-banking cannot accept the personal IBAN (vBAN,
 * contains letters). The API decides whether a quote offers one and which account it is (`collectionAccount`, from the
 * same bank row as `collectionPaymentRequest`); the app holds no IBAN of its own. Its invariants are checked once more
 * here, so a malformed or older answer offers nothing rather than a wrong account: the quote carries a personal IBAN
 * and a non-blank remittance reference (attribution on the shared account runs entirely on it), and the offered IBAN
 * is a non-blank text that differs from the personal IBAN.
 */
export function getOfferableCollectionAccount(info: {
  isPersonalIban?: boolean;
  remittanceInfo?: string;
  iban?: string;
  collectionAccount?: unknown;
  collectionPaymentRequest?: unknown;
}): OfferedCollectionAccount | undefined {
  if (info.isPersonalIban !== true) return undefined;
  if (!info.remittanceInfo || !info.remittanceInfo.trim()) return undefined;

  const account = info.collectionAccount as
    { iban?: unknown; bic?: unknown; bank?: unknown; sepaInstant?: unknown } | null | undefined;
  if (typeof account !== 'object' || account === null) return undefined;
  if (typeof account.iban !== 'string' || typeof account.bic !== 'string') return undefined;

  const normalize = (iban: string) => iban.replace(/\s+/g, '').toUpperCase();
  const collectionIban = normalize(account.iban);
  if (!collectionIban || !account.bic.trim()) return undefined;
  if (!info.iban || collectionIban === normalize(info.iban)) return undefined;

  return {
    iban: account.iban,
    bic: account.bic,
    bank: typeof account.bank === 'string' ? account.bank : undefined,
    sepaInstant: account.sepaInstant === true,
    paymentRequest:
      typeof info.collectionPaymentRequest === 'string' && info.collectionPaymentRequest
        ? info.collectionPaymentRequest
        : undefined,
  };
}

/**
 * Allowlist for external-login callbacks: only forward an explicitly present `personal-iban`.
 * Do not copy the entire live search (would leak `user`, `arbitrary`, etc.).
 */
export function personalIbanOnlyParams(search: string): URLSearchParams {
  const params = new URLSearchParams();
  const personalIban = new URLSearchParams(search).get('personal-iban');
  if (personalIban != null) {
    params.set('personal-iban', personalIban);
  }
  return params;
}

/**
 * Feature-local error copy for Bank Frick personal-IBAN failures during the buy quote flow
 * (buy.screen / buy-info.screen). These must not reuse shared TransactionError members:
 * PaymentMethodNotAllowed would show the generic account-level wording (wrong here),
 * PersonalIbanIssuanceFailed has no fitting shared member, and the
 * invalid-provider validation message is also feature-specific. Returns untranslated
 * English defaults; callers translate via translate('screens/payment', text).
 *
 * Maps QuoteError tokens thrown on the purchase/selection path (resolveBankInfo /
 * getOrCreateFrickForUser / DTO validation): PaymentMethodNotAllowed,
 * PersonalIbanIssuanceFailed, PersonalIbanProviderNotAvailable, PersonalIbanProviderUnsupported,
 * PersonalIbanCurrencyNotSupported, CurrencyUnsupported, NoBankAvailableForThisCurrency.
 * PersonalIbanProviderNotAvailable is the fail-closed response to an explicit selector for a
 * provider the customer does not actually hold (e.g. requesting Yapeal without an active Yapeal
 * row) - it is distinct from PersonalIbanProviderUnsupported (selector not a recognized member).
 * KycRequired is intentionally NOT mapped here — callers route it through QuoteErrorHint
 * with a feature-specific message override so the Complete KYC action stays available.
 * Raw backend BadRequestException texts (e.g. 'Asset not found') are intentionally not matched.
 */
export function getPersonalIbanErrorMessage(
  message: string | undefined,
  currencies?: readonly string[],
): string | undefined {
  if (!message) return undefined;

  if (message.includes(TransactionError.PAYMENT_METHOD_NOT_ALLOWED)) {
    return 'Personal IBANs require the bank transfer payment method.';
  }
  if (message.includes('PersonalIbanIssuanceFailed')) {
    return 'We could not issue your personal IBAN. Please try again later or contact support if the problem persists.';
  }
  if (message.includes('PersonalIbanProviderNotAvailable')) {
    return 'The requested personal IBAN is not available for your account. Please switch back or contact support.';
  }
  if (message.includes('PersonalIbanProviderUnsupported')) {
    return 'The requested personal IBAN provider is not recognized.';
  }
  if (message.includes('PersonalIbanCurrencyNotSupported')) {
    if (currencies?.length === 0) return NO_CURRENCY_PERSONAL_IBAN_ERROR;
    return usesLegacyCopy(currencies) ? LEGACY_PERSONAL_IBAN_ERROR : PERSONAL_IBAN_ERROR_TEMPLATE;
  }
  if (message.includes('CurrencyUnsupported')) {
    return 'The selected currency is not available. Please try a different currency or contact support.';
  }
  if (message.includes('NoBankAvailableForThisCurrency')) {
    return 'No bank is available for this currency. Please try a different currency or contact support.';
  }

  return undefined;
}

/** Feature-specific KYC explanation when a personal-IBAN selector was set and the API returns KycRequired. */
export function getPersonalIbanKycMessage(): string {
  return 'Personal IBANs require KYC level 50.';
}

/** True when the error token is KycRequired (buy-path personal-IBAN or generic). */
export function isKycRequiredMessage(message: string | undefined): boolean {
  return Boolean(message?.includes(TransactionError.KYC_REQUIRED));
}

/**
 * Feature-local error copy for reconstructing stored bank/IBAN payment details when
 * opening an invoice or receipt PDF (transaction.screen TransactionList). These tokens
 * describe missing or obsolete stored selection state, not buy-quote failures. Returns
 * untranslated English defaults; callers translate via translate('screens/payment', text).
 *
 * Maps QuoteError tokens thrown by getBankInfoForRequest only:
 * StoredTransactionRequestBankSelectionIncomplete, StoredTransactionRequestBankNoLongerExists,
 * StoredPersonalIbanUserMismatch, StoredPersonalIbanTransactionRequestMismatch,
 * StoredPersonalIbanIsNoLongerActive, StoredBankNoLongerAcceptsPayments.
 *
 * Also maps collection-account invoice guards from PUT buy/paymentInfos/:id/invoice
 * (?collectionAccount=true): CollectionAccountInvoicePersonalIbanMissing and
 * CollectionAccountInvoiceCurrencyNotSupported — both share one customer-facing message;
 * the tokens stay separate so the logs still say which guard rejected.
 *
 * Buy-flow tokens (e.g. KycRequired, CurrencyUnsupported, NoBankAvailableForThisCurrency)
 * are intentionally not matched so invoice/receipt errors never show purchase-flow wording.
 */
export function getStoredPaymentDetailErrorMessage(message: string | undefined): string | undefined {
  if (!message) return undefined;

  if (message.includes('StoredTransactionRequestBankSelectionIncomplete')) {
    return 'This stored payment detail is incomplete. Please start a new purchase.';
  }
  if (message.includes('StoredTransactionRequestBankNoLongerExists')) {
    return 'The bank for this payment is no longer available. Please start a new purchase.';
  }
  if (message.includes('StoredPersonalIbanUserMismatch')) {
    return 'This stored personal IBAN is no longer valid for your account. Please start a new purchase.';
  }
  if (message.includes('StoredPersonalIbanTransactionRequestMismatch')) {
    return 'This stored personal IBAN does not match this transaction. Please start a new purchase.';
  }
  if (message.includes('StoredPersonalIbanIsNoLongerActive')) {
    return 'This personal IBAN is no longer active. Please start a new purchase.';
  }
  if (message.includes('StoredBankNoLongerAcceptsPayments')) {
    return 'This bank no longer accepts payments. Please start a new purchase.';
  }

  if (
    message.includes('CollectionAccountInvoicePersonalIbanMissing') ||
    message.includes('CollectionAccountInvoiceCurrencyNotSupported')
  ) {
    return 'The invoice for the collection account cannot be created right now. Please use the payment details shown on this screen.';
  }

  return undefined;
}
