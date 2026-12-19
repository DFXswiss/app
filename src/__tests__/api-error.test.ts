jest.mock('@dfx.swiss/react', () => ({
  TransactionError: {
    KYC_REQUIRED: 'KycRequired',
    IBAN_CURRENCY_MISMATCH: 'IbanCurrencyMismatch',
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
  },
}));

import { TransactionError } from '@dfx.swiss/react';
import { getKycErrorFromMessage } from '../util/api-error';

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
