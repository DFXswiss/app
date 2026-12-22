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
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
  },
}));

import { TransactionError } from '@dfx.swiss/react';
import { ApiErrorCode, getApiErrorCode, getKycErrorFromMessage, hasApiErrorCode } from '../util/api-error';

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

  describe('TaxResidenceRequired (sent only while the API switch kycTaxResidence is on)', () => {
    it('maps TaxResidenceRequired to TAX_RESIDENCE_REQUIRED whenever the API sends it', () => {
      expect(getKycErrorFromMessage('TaxResidenceRequired')).toBe(TransactionError.TAX_RESIDENCE_REQUIRED);
    });

    it('maps nothing to TAX_RESIDENCE_REQUIRED when the API does not send it', () => {
      expect(getKycErrorFromMessage('KycRequired')).toBe(TransactionError.KYC_REQUIRED);
      expect(getKycErrorFromMessage('Some other error')).toBeUndefined();
    });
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
