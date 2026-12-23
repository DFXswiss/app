// Use the actual enums re-exported by the SDK. The literals below are emitted by the API's
// QuoteError enum (api/src/.../quote-error.enum.ts) and intentionally form a cross-contract check.

jest.mock('@dfx.swiss/react', () => ({
  FiatPaymentMethod: {
    BANK: 'Bank',
    INSTANT: 'Instant',
    CARD: 'Card',
  },
  PersonalIbanProvider: { FRICK: 'Frick', YAPEAL: 'Yapeal' },
  VirtualIbanStatus: {
    RESERVED: 'Reserved',
    ACTIVE: 'Active',
    EXPIRED: 'Expired',
    DEACTIVATED: 'Deactivated',
  },
  TransactionError: {
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
    KYC_REQUIRED: 'KycRequired',
  },
}));

import { FiatPaymentMethod, PersonalIbanProvider, TransactionError, VirtualIbanStatus } from '@dfx.swiss/react';
import { readFileSync } from 'fs';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';
import {
  FRICK_ACCOUNT_HOLDER_NAME,
  FRICK_BANK_NAME,
  YAPEAL_BANK_NAME,
  canRequestPersonalIban,
  deriveEffectivePersonalIbanProvider,
  getOfferableCollectionAccount,
  getPersonalIbanErrorMessage,
  getPersonalIbanKycMessage,
  getStoredPaymentDetailErrorMessage,
  getYapealAlternative,
  isExplicitPersonalIbanRequest,
  isKycRequiredMessage,
  isPersonalIbanApplicable,
  isPersonalIbanDeclined,
  isUnrecognizedPersonalIbanSelector,
  isVerifiedFrickPersonalIbanResponse,
  isVerifiedYapealPersonalIbanResponse,
  normalizePersonalIban,
  parsePersonalIbanProvider,
  personalIbanCurrencies,
  personalIbanMismatchSentence,
  personalIbanOnlyParams,
  toPersonalIbanProviderRequest,
} from '../util/personal-iban';

describe('personal IBAN selector mapping', () => {
  it.each(['frick', 'FRICK', 'Frick'])('maps the public %s value to the API enum', (value) => {
    expect(parsePersonalIbanProvider(value)).toBe(PersonalIbanProvider.FRICK);
    expect(normalizePersonalIban(value)).toBe(PersonalIbanProvider.FRICK);
    expect(toPersonalIbanProviderRequest(value)).toEqual({ personalIbanProvider: PersonalIbanProvider.FRICK });
    expect(isUnrecognizedPersonalIbanSelector(value)).toBe(false);
  });

  it.each(['yapeal', 'YAPEAL', 'Yapeal'])('maps the public %s value to the API enum', (value) => {
    expect(normalizePersonalIban(value)).toBe(PersonalIbanProvider.YAPEAL);
    expect(toPersonalIbanProviderRequest(value)).toEqual({ personalIbanProvider: PersonalIbanProvider.YAPEAL });
    expect(isUnrecognizedPersonalIbanSelector(value)).toBe(false);
    expect(isExplicitPersonalIbanRequest(value)).toBe(true);
  });

  it.each(['', 'unknown'])(
    'omits an unrecognized value from the request (fail-closed now happens locally, not via the API round trip)',
    (value) => {
      expect(parsePersonalIbanProvider(value)).toBeUndefined();
      expect(normalizePersonalIban(value)).toBe(value);
      expect(toPersonalIbanProviderRequest(value)).toEqual({});
      expect(isUnrecognizedPersonalIbanSelector(value)).toBe(true);
    },
  );

  it('omits an absent selector and does not flag it as unrecognized', () => {
    expect(normalizePersonalIban(undefined)).toBeUndefined();
    expect(toPersonalIbanProviderRequest(undefined)).toEqual({});
    expect(isUnrecognizedPersonalIbanSelector(undefined)).toBe(false);
  });
});

describe('deriveEffectivePersonalIbanProvider', () => {
  const autoFrickParams = {
    providerOverride: undefined,
    hasRequestedPersonalIbanSelector: false,
    personalIban: undefined,
    hasYapealAlternative: true,
    isUserLoading: false,
    personalIbanAllowed: true,
    automaticFrickSuppressed: false,
  };

  it('prefers an explicit provider override', () => {
    expect(
      deriveEffectivePersonalIbanProvider({
        ...autoFrickParams,
        providerOverride: PersonalIbanProvider.YAPEAL,
        hasRequestedPersonalIbanSelector: true,
        personalIban: 'Frick',
      }),
    ).toBe(PersonalIbanProvider.YAPEAL);
  });

  it('uses a recognized explicit selector before the automatic default', () => {
    expect(
      deriveEffectivePersonalIbanProvider({
        ...autoFrickParams,
        hasRequestedPersonalIbanSelector: true,
        personalIban: 'yapeal',
      }),
    ).toBe(PersonalIbanProvider.YAPEAL);
  });

  it('does not fall through when an explicit selector has no active provider', () => {
    expect(
      deriveEffectivePersonalIbanProvider({
        ...autoFrickParams,
        hasRequestedPersonalIbanSelector: true,
      }),
    ).toBeUndefined();
  });

  it('selects Frick for an eligible loaded Yapeal holder', () => {
    expect(deriveEffectivePersonalIbanProvider(autoFrickParams)).toBe(PersonalIbanProvider.FRICK);
  });

  it.each([
    ['no Yapeal alternative', { hasYapealAlternative: false }],
    ['user still loading', { isUserLoading: true }],
    ['the API does not allow a personal IBAN', { personalIbanAllowed: false }],
    ['automatic Frick default suppressed', { automaticFrickSuppressed: true }],
  ])('omits the automatic provider when %s', (_case, override) => {
    expect(deriveEffectivePersonalIbanProvider({ ...autoFrickParams, ...override })).toBeUndefined();
  });
});

// The currencies come from GET /fiat (personalIbanAvailable); the app keeps no list of its own.
describe('personalIbanCurrencies', () => {
  it('names the currencies the API offers a personal IBAN for, in the order of the list', () => {
    expect(
      personalIbanCurrencies([
        { name: 'CHF', personalIbanAvailable: true },
        { name: 'GBP', personalIbanAvailable: false },
        { name: 'USD', personalIbanAvailable: true },
        { name: 'EUR', personalIbanAvailable: true },
      ]),
    ).toEqual(['CHF', 'USD', 'EUR']);
  });

  it.each([
    ['an older API without the flag', [{ name: 'EUR' }, { name: 'CHF' }]],
    ['a flag that is no boolean', [{ name: 'EUR', personalIbanAvailable: 'true' }]],
    ['an entry without a name', [{ personalIbanAvailable: true }]],
    ['an empty list', []],
  ])('offers none for %s', (_, fiats) => {
    expect(personalIbanCurrencies(fiats)).toEqual([]);
  });

  it.each([undefined, null])('is unknown while the list has not loaded (%s)', (fiats) => {
    expect(personalIbanCurrencies(fiats)).toBeUndefined();
  });
});

describe('isPersonalIbanDeclined', () => {
  it('is true only for a currency the API flags without a personal IBAN', () => {
    expect(isPersonalIbanDeclined({ name: 'GBP', personalIbanAvailable: false })).toBe(true);
    expect(isPersonalIbanDeclined({ name: 'EUR', personalIbanAvailable: true })).toBe(false);
  });

  it.each([
    ['an older API without the flag', { name: 'GBP' }],
    ['a flag that is no boolean', { name: 'GBP', personalIbanAvailable: 'false' }],
    ['no currency', undefined],
  ])('is false for %s', (_, fiat) => {
    expect(isPersonalIbanDeclined(fiat)).toBe(false);
  });
});

// The KYC part comes from /v2/user (capability canRequestPersonalIban); the app compares no KYC level.
describe('canRequestPersonalIban', () => {
  it('follows the capability of the API', () => {
    expect(canRequestPersonalIban({ kyc: { level: 0 }, capabilities: { canRequestPersonalIban: true } })).toBe(true);
    expect(canRequestPersonalIban({ kyc: { level: 50 }, capabilities: { canRequestPersonalIban: false } })).toBe(false);
  });

  it.each([
    ['no user', undefined],
    ['an older API without capabilities', { kyc: { level: 50 } }],
    ['a capability that is no boolean', { capabilities: { canRequestPersonalIban: 'true' } }],
  ])('denies it for %s', (_, user) => {
    expect(canRequestPersonalIban(user)).toBe(false);
  });
});

describe('isPersonalIbanApplicable', () => {
  const offered = ['EUR', 'CHF'];

  it.each(['EUR', 'CHF'])('returns true for %s with bank payment when the API offers it', (currency) => {
    expect(isPersonalIbanApplicable(currency, FiatPaymentMethod.BANK, offered)).toBe(true);
  });

  it('returns true for USD once the API offers it', () => {
    expect(isPersonalIbanApplicable('USD', FiatPaymentMethod.BANK, ['EUR', 'CHF', 'USD'])).toBe(true);
  });

  it('returns false for a currency the API does not offer', () => {
    expect(isPersonalIbanApplicable('USD', FiatPaymentMethod.BANK, offered)).toBe(false);
    expect(isPersonalIbanApplicable('EUR', FiatPaymentMethod.BANK, [])).toBe(false);
  });

  it('returns false while the offered currencies are unknown', () => {
    expect(isPersonalIbanApplicable('EUR', FiatPaymentMethod.BANK, undefined)).toBe(false);
  });

  it.each([FiatPaymentMethod.CARD, FiatPaymentMethod.INSTANT, undefined])(
    'returns false for the payment method %s',
    (method) => {
      expect(isPersonalIbanApplicable('EUR', method, offered)).toBe(false);
    },
  );

  it('returns false for undefined currency', () => {
    expect(isPersonalIbanApplicable(undefined, FiatPaymentMethod.BANK, offered)).toBe(false);
  });
});

describe('getOfferableCollectionAccount', () => {
  const account = { iban: 'LI00000000000000K000X', bic: 'COLLBIC22', bank: 'Collection Bank', sepaInstant: true };
  const quote = {
    isPersonalIban: true,
    remittanceInfo: 'DFX-BUY-1',
    iban: 'LI21088110102979K002E',
    collectionAccount: account,
    collectionPaymentRequest: 'COLLECTION-PAYLOAD',
  };

  it('offers the account and payload the API names', () => {
    expect(getOfferableCollectionAccount(quote)).toEqual({ ...account, paymentRequest: 'COLLECTION-PAYLOAD' });
  });

  it('offers the account without a payload when the API sends none', () => {
    expect(getOfferableCollectionAccount({ ...quote, collectionPaymentRequest: undefined })).toEqual({
      ...account,
      paymentRequest: undefined,
    });
  });

  it('reads a missing bank as unknown and a missing SEPA instant flag as false', () => {
    expect(
      getOfferableCollectionAccount({ ...quote, collectionAccount: { iban: account.iban, bic: account.bic } }),
    ).toEqual({
      iban: account.iban,
      bic: account.bic,
      bank: undefined,
      sepaInstant: false,
      paymentRequest: 'COLLECTION-PAYLOAD',
    });
  });

  it.each([
    ['an older API sends no account', { collectionAccount: undefined }],
    ['the quote carries no personal IBAN', { isPersonalIban: false }],
    ['the quote has no remittance reference', { remittanceInfo: undefined }],
    ['the remittance reference is blank', { remittanceInfo: '  ' }],
    ['the quote has no IBAN', { iban: undefined }],
    ['the named IBAN is the personal IBAN', { collectionAccount: { ...account, iban: 'li21 0881 1010 2979 k002 e' } }],
    ['the named IBAN is blank', { collectionAccount: { ...account, iban: ' ' } }],
    ['the named BIC is blank', { collectionAccount: { ...account, bic: ' ' } }],
    ['the named IBAN is no text', { collectionAccount: { ...account, iban: 7 } }],
    ['the account is null', { collectionAccount: null }],
    ['the account is no object', { collectionAccount: 'LI00000000000000K000X' }],
  ])('offers nothing when %s', (_, overrides) => {
    expect(getOfferableCollectionAccount({ ...quote, ...overrides })).toBeUndefined();
  });
});

// Tokens must match QuoteError string values for the buy/purchase path
// (resolveBankInfo / getOrCreateFrickForUser / DTO validation).
describe('getPersonalIbanErrorMessage', () => {
  const apiQuoteError = {
    paymentMethodNotAllowed: 'PaymentMethodNotAllowed',
    kycRequired: 'KycRequired',
  } as const;

  function publishedSdkToken(member: string): string | undefined {
    const source = readFileSync(require.resolve('@dfx.swiss/core/dist/definitions/transaction.js'), 'utf8');
    return new RegExp(`TransactionError\\["${member}"\\] = "([^"]+)"`).exec(source)?.[1];
  }

  it('matches the real SDK members to the tokens emitted by the API', () => {
    const sdkPaymentMethodNotAllowed = publishedSdkToken('PAYMENT_METHOD_NOT_ALLOWED');
    const sdkKycRequired = publishedSdkToken('KYC_REQUIRED');

    expect(sdkPaymentMethodNotAllowed).toBe(apiQuoteError.paymentMethodNotAllowed);
    expect(sdkKycRequired).toBe(apiQuoteError.kycRequired);
    expect(TransactionError.PAYMENT_METHOD_NOT_ALLOWED).toBe(sdkPaymentMethodNotAllowed);
    expect(TransactionError.KYC_REQUIRED).toBe(sdkKycRequired);
  });

  it('maps PaymentMethodNotAllowed to the bank-transfer requirement message', () => {
    expect(getPersonalIbanErrorMessage(apiQuoteError.paymentMethodNotAllowed)).toBe(
      'Personal IBANs require the bank transfer payment method.',
    );
  });

  it('maps PersonalIbanIssuanceFailed to a retry-or-support message', () => {
    expect(getPersonalIbanErrorMessage('PersonalIbanIssuanceFailed')).toBe(
      'We could not issue your personal IBAN. Please try again later or contact support if the problem persists.',
    );
  });

  it('maps the PersonalIbanProviderUnsupported token to the unrecognized-provider message', () => {
    expect(getPersonalIbanErrorMessage('PersonalIbanProviderUnsupported')).toBe(
      'The requested personal IBAN provider is not recognized.',
    );
  });

  it('maps the PersonalIbanProviderNotAvailable token to the switch-back-or-support message', () => {
    expect(getPersonalIbanErrorMessage('PersonalIbanProviderNotAvailable')).toBe(
      'The requested personal IBAN is not available for your account. Please switch back or contact support.',
    );
  });

  it('does not map KycRequired (routed through QuoteErrorHint with a separate feature message)', () => {
    expect(getPersonalIbanErrorMessage(apiQuoteError.kycRequired)).toBeUndefined();
    expect(isKycRequiredMessage(apiQuoteError.kycRequired)).toBe(true);
    expect(getPersonalIbanKycMessage()).toBe('Personal IBANs require KYC level 50.');
  });

  it('qualifies the currency rejection as Bank Frick-specific and names both supported currencies', () => {
    expect(getPersonalIbanErrorMessage('PersonalIbanCurrencyNotSupported')).toBe(
      'Bank Frick personal IBANs are currently only available for EUR and CHF.',
    );
  });

  it('uses the uninterpolated template when the API offers more than EUR and CHF', () => {
    expect(getPersonalIbanErrorMessage('PersonalIbanCurrencyNotSupported', ['EUR', 'CHF', 'USD'])).toBe(
      'Bank Frick personal IBANs are currently only available for {{currencies}}.',
    );
  });

  it('keeps the legacy sentence when the API offers exactly EUR and CHF, in any order', () => {
    expect(getPersonalIbanErrorMessage('PersonalIbanCurrencyNotSupported', ['CHF', 'EUR'])).toBe(
      'Bank Frick personal IBANs are currently only available for EUR and CHF.',
    );
  });

  it.each([
    ['de', de['screens/payment'], /Bank Frick/i],
    ['fr', fr['screens/payment'], /Bank Frick/i],
    ['it', italian['screens/payment'], /Bank Frick/i],
  ])('qualifies the %s currency rejection as Bank Frick-specific', (_locale, translations, bankFrick) => {
    const message = translations['Bank Frick personal IBANs are currently only available for EUR and CHF.'];
    const template = translations['Bank Frick personal IBANs are currently only available for {{currencies}}.'];
    const mismatchTemplate =
      translations[
        'Your requested personal IBAN is only available for {{currencies}} bank transfers, so it was not used for this offer.'
      ];

    expect(message).toMatch(bankFrick);
    expect(message).toMatch(/EUR/i);
    expect(message).toMatch(/CHF/i);
    expect(template).toContain('{{currencies}}');
    expect(mismatchTemplate).toContain('{{currencies}}');
    expect(
      translations[
        'Your requested personal IBAN is only available for EUR and CHF bank transfers, so it was not used for this offer.'
      ],
    ).toBeTruthy();
  });

  it('keeps the legacy de/fr/it currency-rejection copy unchanged', () => {
    expect(de['screens/payment']['Bank Frick personal IBANs are currently only available for EUR and CHF.']).toBe(
      'Persönliche IBANs von Bank Frick sind derzeit nur für EUR und CHF verfügbar.',
    );
    expect(fr['screens/payment']['Bank Frick personal IBANs are currently only available for EUR and CHF.']).toBe(
      "Les IBAN personnels de Bank Frick ne sont actuellement disponibles qu'en EUR et en CHF.",
    );
    expect(italian['screens/payment']['Bank Frick personal IBANs are currently only available for EUR and CHF.']).toBe(
      'Gli IBAN personali di Bank Frick sono attualmente disponibili solo per EUR e CHF.',
    );
  });

  it('maps CurrencyUnsupported to the currency-unavailable message', () => {
    expect(getPersonalIbanErrorMessage('CurrencyUnsupported')).toBe(
      'The selected currency is not available. Please try a different currency or contact support.',
    );
  });

  it('maps NoBankAvailableForThisCurrency to the no-bank message', () => {
    expect(getPersonalIbanErrorMessage('NoBankAvailableForThisCurrency')).toBe(
      'No bank is available for this currency. Please try a different currency or contact support.',
    );
  });

  it('does not match raw untokenized backend texts', () => {
    // Intentionally unmapped BadRequestException free-text (not a QuoteError token).
    expect(getPersonalIbanErrorMessage('Asset not found')).toBeUndefined();
  });

  it('returns undefined for undefined message', () => {
    expect(getPersonalIbanErrorMessage(undefined)).toBeUndefined();
  });

  it('returns undefined for unrelated messages', () => {
    expect(getPersonalIbanErrorMessage('some unrelated message')).toBeUndefined();
  });
});

describe('personalIbanMismatchSentence', () => {
  const legacy =
    'Your requested personal IBAN is only available for EUR and CHF bank transfers, so it was not used for this offer.';
  const template =
    'Your requested personal IBAN is only available for {{currencies}} bank transfers, so it was not used for this offer.';

  it('returns the legacy sentence while the offered currencies are unknown', () => {
    expect(personalIbanMismatchSentence()).toBe(legacy);
  });

  it('returns the legacy sentence when the API offers exactly EUR and CHF', () => {
    expect(personalIbanMismatchSentence(['EUR', 'CHF'])).toBe(legacy);
    expect(personalIbanMismatchSentence(['CHF', 'EUR'])).toBe(legacy);
  });

  it('returns the uninterpolated template for every other set the API offers', () => {
    expect(personalIbanMismatchSentence(['EUR', 'CHF', 'USD'])).toBe(template);
    expect(personalIbanMismatchSentence(['EUR', 'CHF', 'GBP'])).toBe(template);
    expect(personalIbanMismatchSentence(['EUR', 'GBP'])).toBe(template);
    expect(personalIbanMismatchSentence(['EUR'])).toBe(template);
  });

  it('names no currency when the API offers a personal IBAN for none', () => {
    expect(personalIbanMismatchSentence([])).toBe(
      'Your requested personal IBAN is currently not available, so it was not used for this offer.',
    );
    expect(getPersonalIbanErrorMessage('PersonalIbanCurrencyNotSupported', [])).toBe(
      'Bank Frick personal IBANs are currently not available.',
    );
  });

  it.each([
    ['de', de['screens/payment']],
    ['fr', fr['screens/payment']],
    ['it', italian['screens/payment']],
  ])('translates the sentences without a currency in %s', (_locale, translations) => {
    expect(translations['Bank Frick personal IBANs are currently not available.']).toBeTruthy();
    expect(
      translations['Your requested personal IBAN is currently not available, so it was not used for this offer.'],
    ).toBeTruthy();
  });
});

// Tokens must match QuoteError string values for getBankInfoForRequest (stored-detail reconstruction).
describe('getStoredPaymentDetailErrorMessage', () => {
  it.each([
    [
      'StoredTransactionRequestBankSelectionIncomplete',
      'This stored payment detail is incomplete. Please start a new purchase.',
    ],
    [
      'StoredTransactionRequestBankNoLongerExists',
      'The bank for this payment is no longer available. Please start a new purchase.',
    ],
    [
      'StoredPersonalIbanUserMismatch',
      'This stored personal IBAN is no longer valid for your account. Please start a new purchase.',
    ],
    [
      'StoredPersonalIbanTransactionRequestMismatch',
      'This stored personal IBAN does not match this transaction. Please start a new purchase.',
    ],
    ['StoredPersonalIbanIsNoLongerActive', 'This personal IBAN is no longer active. Please start a new purchase.'],
    ['StoredBankNoLongerAcceptsPayments', 'This bank no longer accepts payments. Please start a new purchase.'],
    [
      'CollectionAccountInvoicePersonalIbanMissing',
      'The invoice for the collection account cannot be created right now. Please use the payment details shown on this screen.',
    ],
    [
      'CollectionAccountInvoiceCurrencyNotSupported',
      'The invoice for the collection account cannot be created right now. Please use the payment details shown on this screen.',
    ],
  ] as const)('maps %s to customer-facing copy', (token, text) => {
    expect(getStoredPaymentDetailErrorMessage(token)).toBe(text);
    expect(getStoredPaymentDetailErrorMessage(token)).toBeTruthy();
  });

  it.each([
    'StoredPersonalIbanDoesNotBelongToThisUser',
    'StoredPersonalIbanDoesNotMatchThisTransactionRequest',
    'CurrencyNotFound',
    'CollectionAccountInvoiceSomethingElse',
  ] as const)('does not match obsolete/wrong token %s', (token) => {
    expect(getStoredPaymentDetailErrorMessage(token)).toBeUndefined();
  });

  it('does not map NoBankAvailableForThisCurrency (buy-path token only)', () => {
    expect(getStoredPaymentDetailErrorMessage('NoBankAvailableForThisCurrency')).toBeUndefined();
  });

  it('returns undefined for undefined message', () => {
    expect(getStoredPaymentDetailErrorMessage(undefined)).toBeUndefined();
  });
});

describe('isVerifiedFrickPersonalIbanResponse', () => {
  it('accepts a Bank Frick response held by DFX AG', () => {
    expect(
      isVerifiedFrickPersonalIbanResponse({
        isPersonalIban: true,
        bank: FRICK_BANK_NAME,
        name: FRICK_ACCOUNT_HOLDER_NAME,
      }),
    ).toBe(true);
  });

  it('rejects ordinary bank details (rollback / stripped selector)', () => {
    expect(
      isVerifiedFrickPersonalIbanResponse({
        isPersonalIban: false,
        bank: undefined,
        name: 'DFX AG',
      }),
    ).toBe(false);
  });

  it('rejects legacy Frick-style responses that name the customer as holder', () => {
    expect(
      isVerifiedFrickPersonalIbanResponse({
        isPersonalIban: true,
        bank: FRICK_BANK_NAME,
        name: 'Alice Example',
      }),
    ).toBe(false);
  });

  it('rejects Yapeal-style personal IBAN without Bank Frick', () => {
    expect(
      isVerifiedFrickPersonalIbanResponse({
        isPersonalIban: true,
        bank: 'Yapeal',
        name: 'Alice Example',
      }),
    ).toBe(false);
  });
});

describe('isExplicitPersonalIbanRequest', () => {
  it('is true for any recognized provider selector', () => {
    expect(isExplicitPersonalIbanRequest('Frick')).toBe(true);
    expect(isExplicitPersonalIbanRequest('frick')).toBe(true);
    expect(isExplicitPersonalIbanRequest('Yapeal')).toBe(true);
    expect(isExplicitPersonalIbanRequest('yapeal')).toBe(true);
  });

  it('is false for an unrecognized selector or an absent one', () => {
    expect(isExplicitPersonalIbanRequest('unknown')).toBe(false);
    expect(isExplicitPersonalIbanRequest(undefined)).toBe(false);
  });
});

describe('isVerifiedYapealPersonalIbanResponse', () => {
  it('accepts a Yapeal response with isPersonalIban true', () => {
    expect(isVerifiedYapealPersonalIbanResponse({ isPersonalIban: true, bank: YAPEAL_BANK_NAME })).toBe(true);
  });

  it('rejects a response with the wrong bank', () => {
    expect(isVerifiedYapealPersonalIbanResponse({ isPersonalIban: true, bank: FRICK_BANK_NAME })).toBe(false);
  });

  it('rejects a response with isPersonalIban false', () => {
    expect(isVerifiedYapealPersonalIbanResponse({ isPersonalIban: false, bank: YAPEAL_BANK_NAME })).toBe(false);
  });
});

describe('getYapealAlternative', () => {
  const activeChfYapealRow = {
    id: 7,
    iban: 'CH9300762011623852957',
    currency: 'CHF',
    bank: YAPEAL_BANK_NAME,
    active: true,
    acceptsPayments: true,
    status: VirtualIbanStatus.ACTIVE,
  };

  it('finds the matching active, payable Yapeal row for the given currency', () => {
    expect(getYapealAlternative([activeChfYapealRow], 'CHF')).toEqual(activeChfYapealRow);
  });

  it('ignores a row with a different currency', () => {
    expect(getYapealAlternative([activeChfYapealRow], 'EUR')).toBeUndefined();
  });

  it('ignores a matching row from a bank other than Yapeal', () => {
    expect(getYapealAlternative([{ ...activeChfYapealRow, bank: FRICK_BANK_NAME }], 'CHF')).toBeUndefined();
  });

  it('ignores an inactive row', () => {
    expect(getYapealAlternative([{ ...activeChfYapealRow, active: false }], 'CHF')).toBeUndefined();
  });

  it('ignores a row that no longer accepts payments', () => {
    expect(getYapealAlternative([{ ...activeChfYapealRow, acceptsPayments: false }], 'CHF')).toBeUndefined();
  });

  it('ignores an expired row', () => {
    expect(getYapealAlternative([{ ...activeChfYapealRow, status: VirtualIbanStatus.EXPIRED }], 'CHF')).toBeUndefined();
  });

  it('accepts a row with no status set', () => {
    const { status: _status, ...rowWithoutStatus } = activeChfYapealRow;
    expect(getYapealAlternative([rowWithoutStatus as typeof activeChfYapealRow], 'CHF')).toEqual(
      expect.objectContaining({ iban: activeChfYapealRow.iban }),
    );
  });

  it('returns undefined for an undefined list', () => {
    expect(getYapealAlternative(undefined, 'CHF')).toBeUndefined();
  });

  it('returns undefined for an undefined currency', () => {
    expect(getYapealAlternative([activeChfYapealRow], undefined)).toBeUndefined();
  });
});

describe('personalIbanOnlyParams', () => {
  it('copies only personal-iban when present', () => {
    const params = personalIbanOnlyParams('?user=alice@example.com&personal-iban=frick&arbitrary=value');
    expect(params.get('personal-iban')).toBe('frick');
    expect(params.get('user')).toBeNull();
    expect(params.get('arbitrary')).toBeNull();
    expect([...params.keys()]).toEqual(['personal-iban']);
  });

  it('returns an empty set when personal-iban is absent', () => {
    const params = personalIbanOnlyParams('?user=alice@example.com&arbitrary=value');
    expect([...params.keys()]).toEqual([]);
  });
});
