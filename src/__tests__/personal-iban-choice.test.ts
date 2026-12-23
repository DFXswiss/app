import { FiatPaymentMethod, PersonalIbanProvider } from '@dfx.swiss/react';
import {
  planPersonalIbanRequest,
  readPersonalIbanAnswer,
  type PersonalIbanRequestInput,
} from '../util/personal-iban-choice';

const YAPEAL_CHF = { bank: 'Yapeal', currency: 'CHF', active: true, acceptsPayments: true };

function input(overrides: Partial<PersonalIbanRequestInput> = {}): PersonalIbanRequestInput {
  return {
    currencyName: 'CHF',
    paymentMethod: FiatPaymentMethod.BANK,
    activeFiatNames: ['CHF', 'EUR'],
    activePersonalIbans: [],
    providerOverride: undefined,
    requestedPersonalIban: undefined,
    personalIbanSelector: undefined,
    effectivePersonalIban: undefined,
    automaticFrickSuppressed: false,
    isUserLoading: false,
    userLoadTimedOut: false,
    kycAllowsFrick: false,
    personalIbanRowsSettled: true,
    hasAuthenticatedCustomer: true,
    isWalletInitialized: true,
    ...overrides,
  };
}

describe('planPersonalIbanRequest', () => {
  it('asks for no provider by default', () => {
    expect(planPersonalIbanRequest(input())).toEqual({
      effectiveProvider: undefined,
      eligible: true,
      requestProvider: undefined,
      hasYapealAlternative: false,
      unsupportedSelector: false,
      waitForExplicitCustomer: false,
      waitForRows: false,
      personalIbanErrorApplies: false,
    });
  });

  it('gives an existing Yapeal holder with KYC 50 Bank Frick by default, unless that failed once', () => {
    const plan = planPersonalIbanRequest(input({ activePersonalIbans: [YAPEAL_CHF as never], kycAllowsFrick: true }));
    expect(plan).toMatchObject({
      effectiveProvider: PersonalIbanProvider.FRICK,
      requestProvider: PersonalIbanProvider.FRICK,
      hasYapealAlternative: true,
      personalIbanErrorApplies: true,
    });
    expect(
      planPersonalIbanRequest(
        input({ activePersonalIbans: [YAPEAL_CHF as never], kycAllowsFrick: true, automaticFrickSuppressed: true }),
      ).requestProvider,
    ).toBeUndefined();
  });

  it('takes the switch choice first, and sends nothing for a currency or method without personal IBAN', () => {
    expect(planPersonalIbanRequest(input({ providerOverride: PersonalIbanProvider.YAPEAL })).requestProvider).toBe(
      PersonalIbanProvider.YAPEAL,
    );
    const gbp = planPersonalIbanRequest(input({ currencyName: 'GBP', providerOverride: PersonalIbanProvider.FRICK }));
    expect(gbp).toMatchObject({
      effectiveProvider: PersonalIbanProvider.FRICK,
      eligible: false,
      requestProvider: undefined,
    });
    expect(
      planPersonalIbanRequest(input({ paymentMethod: undefined, providerOverride: PersonalIbanProvider.FRICK }))
        .requestProvider,
    ).toBeUndefined();
  });

  // The wallet's own buy checks no currency (currencyCheck false, REVIEW.md "The app holds no authority"): the provider
  // goes out in any currency of a bank transfer, and the API decides; the app's buy page keeps its check (absent).
  it('asks for the provider in any currency of a bank transfer without the currency check', () => {
    const gbp = planPersonalIbanRequest(
      input({ currencyName: 'GBP', providerOverride: PersonalIbanProvider.FRICK, currencyCheck: false }),
    );
    expect(gbp).toMatchObject({ eligible: true, requestProvider: PersonalIbanProvider.FRICK });
    // Unknown active currencies do not hold it back either.
    expect(
      planPersonalIbanRequest(
        input({
          currencyName: 'GBP',
          activeFiatNames: undefined,
          providerOverride: PersonalIbanProvider.FRICK,
          currencyCheck: false,
        }),
      ).requestProvider,
    ).toBe(PersonalIbanProvider.FRICK);
    // Still no provider without a currency or for another payment method.
    expect(
      planPersonalIbanRequest(
        input({ currencyName: undefined, providerOverride: PersonalIbanProvider.FRICK, currencyCheck: false }),
      ).requestProvider,
    ).toBeUndefined();
    expect(
      planPersonalIbanRequest(
        input({ paymentMethod: undefined, providerOverride: PersonalIbanProvider.FRICK, currencyCheck: false }),
      ).requestProvider,
    ).toBeUndefined();
    // An answer in such a currency is no mismatch to acknowledge; with the check (the app's buy page) it is.
    const options = {
      sentProvider: undefined,
      personalIbanSelector: 'Frick',
      paymentMethod: FiatPaymentMethod.BANK,
      activeFiatNames: ['CHF', 'EUR'],
      continueWithout: false,
      hasYapealAlternative: false,
      kycAllowsFrick: true,
    };
    const gbpAnswer = { id: 1, iban: 'GB00', currency: { name: 'GBP' } } as never;
    expect(readPersonalIbanAnswer(gbpAnswer, { ...options, currencyCheck: false }).needsAcknowledgement).toBe(false);
    expect(readPersonalIbanAnswer(gbpAnswer, options).needsAcknowledgement).toBe(true);
  });

  it('waits for the customer of an explicit selector and refuses an unknown one', () => {
    const explicit = { requestedPersonalIban: 'Frick', personalIbanSelector: 'Frick', effectivePersonalIban: 'Frick' };
    expect(planPersonalIbanRequest(input({ ...explicit, isWalletInitialized: false })).waitForExplicitCustomer).toBe(
      true,
    );
    expect(
      planPersonalIbanRequest(input({ ...explicit, hasAuthenticatedCustomer: false })).waitForExplicitCustomer,
    ).toBe(true);
    expect(planPersonalIbanRequest(input(explicit)).waitForExplicitCustomer).toBe(false);
    expect(
      planPersonalIbanRequest(input({ ...explicit, currencyName: 'GBP', isWalletInitialized: false }))
        .waitForExplicitCustomer,
    ).toBe(false);

    const unknown = planPersonalIbanRequest(
      input({ requestedPersonalIban: 'Revolut', personalIbanSelector: 'Revolut', effectivePersonalIban: 'Revolut' }),
    );
    expect(unknown.unsupportedSelector).toBe(true);
    expect(unknown.personalIbanErrorApplies).toBe(true);
  });

  it('waits for the rows only where they decide the automatic default', () => {
    expect(planPersonalIbanRequest(input({ isUserLoading: true })).waitForRows).toBe(true);
    expect(planPersonalIbanRequest(input({ isUserLoading: true, userLoadTimedOut: true })).waitForRows).toBe(false);
    expect(planPersonalIbanRequest(input({ kycAllowsFrick: true, personalIbanRowsSettled: false })).waitForRows).toBe(
      true,
    );
    expect(planPersonalIbanRequest(input({ personalIbanRowsSettled: false })).waitForRows).toBe(false);
    expect(
      planPersonalIbanRequest(
        input({ kycAllowsFrick: true, personalIbanRowsSettled: false, hasAuthenticatedCustomer: false }),
      ).waitForRows,
    ).toBe(false);
    expect(
      planPersonalIbanRequest(
        input({ kycAllowsFrick: true, personalIbanRowsSettled: false, providerOverride: PersonalIbanProvider.FRICK }),
      ).waitForRows,
    ).toBe(false);
    expect(
      planPersonalIbanRequest(
        input({ kycAllowsFrick: true, personalIbanRowsSettled: false, requestedPersonalIban: 'x' }),
      ).waitForRows,
    ).toBe(false);
    expect(
      planPersonalIbanRequest(
        input({ kycAllowsFrick: true, personalIbanRowsSettled: false, automaticFrickSuppressed: true }),
      ).waitForRows,
    ).toBe(false);
    expect(
      planPersonalIbanRequest(input({ kycAllowsFrick: true, personalIbanRowsSettled: false, currencyName: 'GBP' }))
        .waitForRows,
    ).toBe(false);
  });
});

describe('readPersonalIbanAnswer', () => {
  const base = {
    sentProvider: undefined,
    personalIbanSelector: undefined,
    paymentMethod: FiatPaymentMethod.BANK,
    activeFiatNames: ['CHF', 'EUR'],
    continueWithout: false,
    hasYapealAlternative: false,
    kycAllowsFrick: false,
  };
  const frick = { currency: { name: 'CHF' }, isPersonalIban: true, bank: 'Bank Frick', name: 'DFX AG' } as never;
  const yapeal = { currency: { name: 'CHF' }, isPersonalIban: true, bank: 'Yapeal' } as never;
  const plain = { currency: { name: 'CHF' } } as never;

  it('reads nothing without an answer', () => {
    expect(readPersonalIbanAnswer(undefined, { ...base, sentProvider: PersonalIbanProvider.FRICK })).toEqual({
      verifiedFrick: false,
      verifiedYapeal: false,
      verificationFailed: false,
      needsAcknowledgement: false,
      switchTarget: undefined,
    });
  });

  it('verifies the answer of the provider asked for and offers the other one', () => {
    expect(
      readPersonalIbanAnswer(frick, { ...base, sentProvider: PersonalIbanProvider.FRICK, hasYapealAlternative: true }),
    ).toMatchObject({ verifiedFrick: true, verificationFailed: false, switchTarget: PersonalIbanProvider.YAPEAL });
    expect(readPersonalIbanAnswer(frick, { ...base, sentProvider: PersonalIbanProvider.FRICK }).switchTarget).toBe(
      undefined,
    );
    expect(
      readPersonalIbanAnswer(yapeal, { ...base, sentProvider: PersonalIbanProvider.YAPEAL, kycAllowsFrick: true }),
    ).toMatchObject({ verifiedYapeal: true, switchTarget: PersonalIbanProvider.FRICK });
    expect(readPersonalIbanAnswer(yapeal, { ...base, kycAllowsFrick: true }).switchTarget).toBe(
      PersonalIbanProvider.FRICK,
    );
    expect(readPersonalIbanAnswer(yapeal, base).switchTarget).toBeUndefined();
    expect(
      readPersonalIbanAnswer(yapeal, { ...base, sentProvider: PersonalIbanProvider.FRICK, kycAllowsFrick: true }),
    ).toMatchObject({ verificationFailed: true, needsAcknowledgement: true, switchTarget: undefined });
  });

  it('needs an acknowledgement for a failed verification or a selector the currency does not apply to', () => {
    expect(readPersonalIbanAnswer(plain, { ...base, sentProvider: PersonalIbanProvider.YAPEAL })).toMatchObject({
      verificationFailed: true,
      needsAcknowledgement: true,
    });
    expect(
      readPersonalIbanAnswer(plain, { ...base, sentProvider: PersonalIbanProvider.YAPEAL, continueWithout: true })
        .needsAcknowledgement,
    ).toBe(false);
    const gbp = { currency: { name: 'GBP' } } as never;
    expect(readPersonalIbanAnswer(gbp, { ...base, personalIbanSelector: 'Frick' }).needsAcknowledgement).toBe(true);
    expect(
      readPersonalIbanAnswer(gbp, { ...base, personalIbanSelector: 'Frick', paymentMethod: undefined })
        .needsAcknowledgement,
    ).toBe(false);
    expect(readPersonalIbanAnswer(plain, { ...base, personalIbanSelector: 'Frick' }).needsAcknowledgement).toBe(false);
    expect(readPersonalIbanAnswer(gbp, base).needsAcknowledgement).toBe(false);
  });
});
