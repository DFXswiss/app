import { FiatPaymentMethod, PersonalIbanProvider } from '@dfx.swiss/react';
import { personalIbanCurrencies } from '../util/personal-iban';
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
    personalIbanCurrencies: ['CHF', 'EUR'],
    activePersonalIbans: [],
    providerOverride: undefined,
    requestedPersonalIban: undefined,
    personalIbanSelector: undefined,
    effectivePersonalIban: undefined,
    automaticFrickSuppressed: false,
    isUserLoading: false,
    userLoadTimedOut: false,
    personalIbanAllowed: false,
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

  it('gives an existing Yapeal holder the API allows a personal IBAN Bank Frick by default, unless that failed once', () => {
    const plan = planPersonalIbanRequest(
      input({ activePersonalIbans: [YAPEAL_CHF as never], personalIbanAllowed: true }),
    );
    expect(plan).toMatchObject({
      effectiveProvider: PersonalIbanProvider.FRICK,
      requestProvider: PersonalIbanProvider.FRICK,
      hasYapealAlternative: true,
      personalIbanErrorApplies: true,
    });
    expect(
      planPersonalIbanRequest(
        input({
          activePersonalIbans: [YAPEAL_CHF as never],
          personalIbanAllowed: true,
          automaticFrickSuppressed: true,
        }),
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

  // Both buy screens (the app's buy page and the wallet's own buy) ask Bank Frick only for a currency GET /v1/fiat marks
  // personalIbanAvailable: true (personalIbanCurrencies); one marked false, one without the flag and a list that has
  // not loaded ask for no provider.
  it('asks Bank Frick only for a currency of the API list', () => {
    const currencies = personalIbanCurrencies([
      { name: 'CHF', personalIbanAvailable: true },
      { name: 'EUR', personalIbanAvailable: false },
      { name: 'GBP' },
    ]);
    const frick = (currencyName: string, list: string[] | undefined) =>
      planPersonalIbanRequest(
        input({ currencyName, personalIbanCurrencies: list, providerOverride: PersonalIbanProvider.FRICK }),
      );
    expect(currencies).toEqual(['CHF']);
    expect(frick('CHF', currencies)).toMatchObject({ eligible: true, requestProvider: PersonalIbanProvider.FRICK });
    expect(frick('EUR', currencies)).toMatchObject({ eligible: false, requestProvider: undefined });
    expect(frick('GBP', currencies)).toMatchObject({ eligible: false, requestProvider: undefined });
    expect(frick('CHF', undefined)).toMatchObject({ eligible: false, requestProvider: undefined });

    // An answer in a currency outside the list, for a selector of the link, is a mismatch to acknowledge.
    const options = {
      sentProvider: undefined,
      personalIbanSelector: 'Frick',
      paymentMethod: FiatPaymentMethod.BANK,
      personalIbanCurrencies: currencies,
      continueWithout: false,
      hasYapealAlternative: false,
      personalIbanAllowed: true,
    };
    expect(readPersonalIbanAnswer({ currency: { name: 'GBP' } } as never, options).needsAcknowledgement).toBe(true);
    expect(readPersonalIbanAnswer({ currency: { name: 'CHF' } } as never, options).needsAcknowledgement).toBe(false);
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
    expect(
      planPersonalIbanRequest(input({ personalIbanAllowed: true, personalIbanRowsSettled: false })).waitForRows,
    ).toBe(true);
    expect(planPersonalIbanRequest(input({ personalIbanRowsSettled: false })).waitForRows).toBe(false);
    expect(
      planPersonalIbanRequest(
        input({ personalIbanAllowed: true, personalIbanRowsSettled: false, hasAuthenticatedCustomer: false }),
      ).waitForRows,
    ).toBe(false);
    expect(
      planPersonalIbanRequest(
        input({
          personalIbanAllowed: true,
          personalIbanRowsSettled: false,
          providerOverride: PersonalIbanProvider.FRICK,
        }),
      ).waitForRows,
    ).toBe(false);
    expect(
      planPersonalIbanRequest(
        input({ personalIbanAllowed: true, personalIbanRowsSettled: false, requestedPersonalIban: 'x' }),
      ).waitForRows,
    ).toBe(false);
    expect(
      planPersonalIbanRequest(
        input({ personalIbanAllowed: true, personalIbanRowsSettled: false, automaticFrickSuppressed: true }),
      ).waitForRows,
    ).toBe(false);
    expect(
      planPersonalIbanRequest(input({ personalIbanAllowed: true, personalIbanRowsSettled: false, currencyName: 'GBP' }))
        .waitForRows,
    ).toBe(false);
  });
});

describe('readPersonalIbanAnswer', () => {
  const base = {
    sentProvider: undefined,
    personalIbanSelector: undefined,
    paymentMethod: FiatPaymentMethod.BANK,
    personalIbanCurrencies: ['CHF', 'EUR'],
    continueWithout: false,
    hasYapealAlternative: false,
    personalIbanAllowed: false,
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
      readPersonalIbanAnswer(yapeal, { ...base, sentProvider: PersonalIbanProvider.YAPEAL, personalIbanAllowed: true }),
    ).toMatchObject({ verifiedYapeal: true, switchTarget: PersonalIbanProvider.FRICK });
    expect(readPersonalIbanAnswer(yapeal, { ...base, personalIbanAllowed: true }).switchTarget).toBe(
      PersonalIbanProvider.FRICK,
    );
    expect(readPersonalIbanAnswer(yapeal, base).switchTarget).toBeUndefined();
    expect(
      readPersonalIbanAnswer(yapeal, { ...base, sentProvider: PersonalIbanProvider.FRICK, personalIbanAllowed: true }),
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
