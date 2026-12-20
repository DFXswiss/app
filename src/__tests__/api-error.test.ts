jest.mock('@dfx.swiss/react', () => ({
  TransactionError: {
    EMAIL_REQUIRED: 'EmailRequired',
    RECOMMENDATION_REQUIRED: 'RecommendationRequired',
    KYC_REQUIRED: 'KycRequired',
    TRADING_NOT_ALLOWED: 'TradingNotAllowed',
    KYC_DATA_REQUIRED: 'KycDataRequired',
    KYC_REQUIRED_INSTANT: 'KycRequiredInstant',
    LIMIT_EXCEEDED: 'LimitExceeded',
    BANK_TRANSACTION_MISSING: 'BankTransactionMissing',
    BANK_TRANSACTION_OR_VIDEO_MISSING: 'BankTransactionOrVideoMissing',
    VIDEO_IDENT_REQUIRED: 'VideoIdentRequired',
    NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
    IBAN_CURRENCY_MISMATCH: 'IbanCurrencyMismatch',
    AMOUNT_TOO_LOW: 'AmountTooLow',
  },
}));

import { TransactionError } from '@dfx.swiss/react';
import {
  ApiErrorCode,
  getApiErrorCode,
  getKycErrorFromApiError,
  getKycErrorFromMessage,
  hasApiErrorCode,
} from '../util/api-error';

describe('getKycErrorFromMessage', () => {
  it('does not map PersonalIbanCurrencyNotSupported (handled by getPersonalIbanErrorMessage)', () => {
    expect(getKycErrorFromMessage('PersonalIbanCurrencyNotSupported')).toBeUndefined();
  });

  it('maps KycRequired to KYC_REQUIRED', () => {
    expect(getKycErrorFromMessage('KycRequired')).toBe(TransactionError.KYC_REQUIRED);
  });

  it('maps KYC required to KYC_REQUIRED', () => {
    expect(getKycErrorFromMessage('KYC required')).toBe(TransactionError.KYC_REQUIRED);
  });

  it('returns undefined for undefined message', () => {
    expect(getKycErrorFromMessage(undefined)).toBeUndefined();
  });
});

describe('getApiErrorCode', () => {
  it('reads the code of an API error', () => {
    expect(getApiErrorCode({ statusCode: 409, message: 'x', code: 'TRANSACTION_REQUEST_ALREADY_CONFIRMED' })).toBe(
      'TRANSACTION_REQUEST_ALREADY_CONFIRMED',
    );
  });

  it.each([undefined, null, 'IDENT_DATA_INCOMPLETE', 42, {}, { code: 7 }, { message: 'IDENT_DATA_INCOMPLETE' }])(
    'reads no code from %p',
    (error) => {
      expect(getApiErrorCode(error)).toBeUndefined();
    },
  );
});

describe('hasApiErrorCode', () => {
  it('is true only for the code itself', () => {
    expect(hasApiErrorCode({ code: 'IDENT_DATA_INCOMPLETE' }, ApiErrorCode.IDENT_DATA_INCOMPLETE)).toBe(true);
    expect(hasApiErrorCode({ code: 'PAYMENT_LINK_NOT_ASSIGNED' }, ApiErrorCode.IDENT_DATA_INCOMPLETE)).toBe(false);
  });

  it('is false for an error that only carries the old message', () => {
    expect(
      hasApiErrorCode({ statusCode: 400, message: 'Ident data incomplete' }, ApiErrorCode.IDENT_DATA_INCOMPLETE),
    ).toBe(false);
    expect(
      hasApiErrorCode(
        { statusCode: 409, message: 'Transaction request is already confirmed' },
        ApiErrorCode.TRANSACTION_REQUEST_ALREADY_CONFIRMED,
      ),
    ).toBe(false);
    expect(
      hasApiErrorCode(
        { statusCode: 400, message: 'Payment link not assigned' },
        ApiErrorCode.PAYMENT_LINK_NOT_ASSIGNED,
      ),
    ).toBe(false);
  });

  it('names the codes the API sends', () => {
    expect(Object.values(ApiErrorCode)).toEqual([
      'IDENT_DATA_INCOMPLETE',
      'TRANSACTION_REQUEST_ALREADY_CONFIRMED',
      'PAYMENT_LINK_NOT_ASSIGNED',
    ]);
  });
});

describe('getKycErrorFromApiError', () => {
  it.each(['EmailRequired', 'RecommendationRequired', 'KycRequired', 'PaymentMethodNotAllowed'])(
    'maps the code %s to the TransactionError of the same value',
    (code) => {
      expect(getKycErrorFromApiError({ statusCode: 400, message: 'any text', code })).toBe(code);
    },
  );

  it.each([
    [{ statusCode: 400, message: 'KycRequired' }],
    // TransactionError values the API never sends as the code of an HTTP error
    [{ statusCode: 400, message: 'x', code: 'TradingNotAllowed' }],
    [{ statusCode: 400, message: 'x', code: 'KycDataRequired' }],
    [{ statusCode: 400, message: 'x', code: 'KycRequiredInstant' }],
    [{ statusCode: 400, message: 'x', code: 'LimitExceeded' }],
    [{ statusCode: 400, message: 'x', code: 'BankTransactionMissing' }],
    [{ statusCode: 400, message: 'x', code: 'BankTransactionOrVideoMissing' }],
    [{ statusCode: 400, message: 'x', code: 'VideoIdentRequired' }],
    [{ statusCode: 400, message: 'x', code: 'NationalityNotAllowed' }],
    [{ statusCode: 400, message: 'KycRequired', code: 'IDENT_DATA_INCOMPLETE' }],
    [{ statusCode: 400, message: 'x', code: 'IbanCurrencyMismatch' }],
    [{ statusCode: 400, message: 'x', code: 'AmountTooLow' }],
    [{ statusCode: 400, message: 'x', code: 'PersonalIbanCurrencyNotSupported' }],
    [{ statusCode: 500 }],
    [undefined],
  ])('maps no KYC error for %p', (error) => {
    expect(getKycErrorFromApiError(error)).toBeUndefined();
  });

  // Parity with the message mapping it replaces: every KYC or trade rejection the API sends as an HTTP error, with
  // the message and the code it sends, maps to the same TransactionError as before.
  it.each([
    ['EmailRequired', 'EmailRequired'],
    ['RecommendationRequired', 'RecommendationRequired'],
    ['KycRequired', 'KycRequired'],
    ['KYC required', 'KycRequired'],
    ['PaymentMethodNotAllowed', 'PaymentMethodNotAllowed'],
  ])('maps the API rejection "%s" (code %s) as the message mapping did', (message, code) => {
    expect(getKycErrorFromApiError({ statusCode: 400, message, code })).toBe(getKycErrorFromMessage(message));
  });
});
