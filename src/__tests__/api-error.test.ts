jest.mock('@dfx.swiss/react', () => ({
  TransactionError: {
    KYC_REQUIRED: 'KycRequired',
    IBAN_CURRENCY_MISMATCH: 'IbanCurrencyMismatch',
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
  },
}));

import { TransactionError } from '@dfx.swiss/react';
import { FeatureFlags } from '../config/feature-flags';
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

  describe('TaxResidenceRequired (switch kycTaxResidence)', () => {
    const initial = FeatureFlags.kycTaxResidence;
    afterEach(() => {
      FeatureFlags.kycTaxResidence = initial;
    });

    it('maps TaxResidenceRequired to TAX_RESIDENCE_REQUIRED while the switch is on', () => {
      FeatureFlags.kycTaxResidence = true;
      expect(getKycErrorFromMessage('TaxResidenceRequired')).toBe(TransactionError.TAX_RESIDENCE_REQUIRED);
    });

    it('leaves TaxResidenceRequired unmapped while the switch is off, so the screen shows the message as before', () => {
      FeatureFlags.kycTaxResidence = false;
      expect(getKycErrorFromMessage('TaxResidenceRequired')).toBeUndefined();
      expect(getKycErrorFromMessage('KycRequired')).toBe(TransactionError.KYC_REQUIRED);
    });
  });

  it('returns undefined for undefined message', () => {
    expect(getKycErrorFromMessage(undefined)).toBeUndefined();
  });
});
