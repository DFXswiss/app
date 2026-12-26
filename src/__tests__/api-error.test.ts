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
import { ApiErrorCode, getApiErrorCode, getBuyQuoteErrorFromCode, hasApiErrorCode } from '../util/api-error';

describe('getBuyQuoteErrorFromCode', () => {
  it.each([
    ['EmailRequired', TransactionError.EMAIL_REQUIRED],
    ['RecommendationRequired', TransactionError.RECOMMENDATION_REQUIRED],
    ['KycRequired', TransactionError.KYC_REQUIRED],
    ['PaymentMethodNotAllowed', TransactionError.PAYMENT_METHOD_NOT_ALLOWED],
  ])('maps the code %s of a buy quote rejection to %s', (code, transactionError) => {
    expect(getBuyQuoteErrorFromCode({ statusCode: 400, message: code, code })).toBe(transactionError);
  });

  it('reads no error from a rejection that carries the message without a code', () => {
    expect(getBuyQuoteErrorFromCode({ statusCode: 400, message: 'KycRequired' })).toBeUndefined();
  });

  it.each(['PersonalIbanCurrencyNotSupported', 'TRANSACTION_REQUEST_ALREADY_CONFIRMED', 'constructor', 'toString'])(
    'reads no error from the code %s',
    (code) => {
      expect(getBuyQuoteErrorFromCode({ statusCode: 400, message: code, code })).toBeUndefined();
    },
  );

  it.each([undefined, null, 'KycRequired'])('reads no error from %p', (error) => {
    expect(getBuyQuoteErrorFromCode(error)).toBeUndefined();
  });
});

describe('getApiErrorCode', () => {
  it('reads the code of an API error', () => {
    expect(getApiErrorCode({ statusCode: 409, message: 'x', code: 'TRANSACTION_REQUEST_ALREADY_CONFIRMED' })).toBe(
      'TRANSACTION_REQUEST_ALREADY_CONFIRMED',
    );
  });

  it.each([
    undefined,
    null,
    'PAYMENT_LINK_NOT_ASSIGNED',
    42,
    {},
    { code: 7 },
    { message: 'PAYMENT_LINK_NOT_ASSIGNED' },
  ])('reads no code from %p', (error) => {
    expect(getApiErrorCode(error)).toBeUndefined();
  });
});

describe('hasApiErrorCode', () => {
  it('is true only for the code itself', () => {
    expect(hasApiErrorCode({ code: 'PAYMENT_LINK_NOT_ASSIGNED' }, ApiErrorCode.PAYMENT_LINK_NOT_ASSIGNED)).toBe(true);
    expect(
      hasApiErrorCode({ code: 'PAYMENT_LINK_NOT_ASSIGNED' }, ApiErrorCode.TRANSACTION_REQUEST_ALREADY_CONFIRMED),
    ).toBe(false);
  });

  it('is false for an error that only carries the old message', () => {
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

  it('names the codes the app acts on', () => {
    expect(Object.values(ApiErrorCode)).toEqual(['TRANSACTION_REQUEST_ALREADY_CONFIRMED', 'PAYMENT_LINK_NOT_ASSIGNED']);
  });
});
