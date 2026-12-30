import {
  Buy,
  FiatPaymentMethod,
  PersonalIbanProvider,
  VirtualIban,
  isUnrecognizedPersonalIbanSelector,
} from '@dfx.swiss/react';
import {
  deriveEffectivePersonalIbanProvider,
  getYapealAlternative,
  isExplicitPersonalIbanRequest,
  isPersonalIbanApplicable,
  isVerifiedFrickPersonalIbanResponse,
  isVerifiedYapealPersonalIbanResponse,
} from './personal-iban';

// The choice of the personal IBAN of a bank buy, shared by the app's buy page (buy.screen.tsx) and the passkey
// wallet's own bank purchase (wallet-buy): which provider a quote asks for, when a quote must wait, and what an answer
// allows. Pure functions; each screen keeps its own state and timing, and reads a refusal of the API itself.

export interface PersonalIbanRequestInput {
  // The currency the request is for (the live one, or the debounced one of a request that is about to start).
  currencyName: string | undefined;
  paymentMethod: FiatPaymentMethod | undefined;
  // The currencies GET /v1/fiat marks personalIbanAvailable (personalIbanCurrencies); undefined until the list loaded.
  personalIbanCurrencies: string[] | undefined;
  // The account's personal IBAN rows (for the Yapeal alternative of the currency).
  activePersonalIbans: VirtualIban[] | undefined;
  providerOverride: PersonalIbanProvider | undefined;
  // The selector of the link or widget as it came, and as it applies (undefined once suppressed).
  requestedPersonalIban: string | undefined;
  personalIbanSelector: string | undefined;
  effectivePersonalIban: string | undefined;
  automaticFrickSuppressed: boolean;
  isUserLoading: boolean;
  userLoadTimedOut: boolean;
  // The capability canRequestPersonalIban of /v2/user (canRequestPersonalIban).
  personalIbanAllowed: boolean;
  personalIbanRowsSettled: boolean;
  hasAuthenticatedCustomer: boolean;
  isWalletInitialized: boolean;
}

export interface PersonalIbanRequestPlan {
  // The provider the screen derives for the currency (also when the currency is not eligible).
  effectiveProvider: PersonalIbanProvider | undefined;
  // The currency and method allow a personal IBAN.
  eligible: boolean;
  // The provider the quote request sends.
  requestProvider: PersonalIbanProvider | undefined;
  // The Yapeal row of the currency that the Frick default may fall back to.
  hasYapealAlternative: boolean;
  // The selector is no known provider: refused before any request.
  unsupportedSelector: boolean;
  // An explicit selector waits for the signed-in customer.
  waitForExplicitCustomer: boolean;
  // The automatic Frick default waits for the account's rows (they decide it).
  waitForRows: boolean;
  // A refusal of the API is read as a personal IBAN refusal.
  personalIbanErrorApplies: boolean;
}

// Which provider a quote asks for and whether it must wait. Decision tree: an explicit switch choice wins; an explicit
// selector of the link is used as it is; an existing Yapeal holder the API allows a personal IBAN
// (canRequestPersonalIban) gets Bank Frick by default (unless that default failed once); otherwise no selector, and the
// API uses the existing Yapeal row. Only a currency of the API's list (personalIbanCurrencies) by bank transfer is
// eligible.
export function planPersonalIbanRequest(input: PersonalIbanRequestInput): PersonalIbanRequestPlan {
  const hasRequestedSelector = input.requestedPersonalIban !== undefined;
  const hasYapealAlternative = getYapealAlternative(input.activePersonalIbans, input.currencyName) !== undefined;
  const effectiveProvider = deriveEffectivePersonalIbanProvider({
    providerOverride: input.providerOverride,
    hasRequestedPersonalIbanSelector: hasRequestedSelector,
    personalIban: input.effectivePersonalIban,
    hasYapealAlternative,
    isUserLoading: input.isUserLoading,
    personalIbanAllowed: input.personalIbanAllowed,
    automaticFrickSuppressed: input.automaticFrickSuppressed,
  });
  const eligible = isPersonalIbanApplicable(input.currencyName, input.paymentMethod, input.personalIbanCurrencies);
  const requestProvider = eligible ? effectiveProvider : undefined;
  const unsupportedSelector = isUnrecognizedPersonalIbanSelector(input.personalIbanSelector);
  return {
    effectiveProvider,
    eligible,
    requestProvider,
    hasYapealAlternative,
    unsupportedSelector,
    waitForExplicitCustomer:
      eligible &&
      isExplicitPersonalIbanRequest(input.personalIbanSelector) &&
      (!input.isWalletInitialized || !input.hasAuthenticatedCustomer),
    // The row list only matters for the automatic Frick default; a failed load settles it at once.
    waitForRows:
      input.hasAuthenticatedCustomer &&
      eligible &&
      input.providerOverride === undefined &&
      !hasRequestedSelector &&
      !input.automaticFrickSuppressed &&
      ((input.isUserLoading && !input.userLoadTimedOut) ||
        (!input.isUserLoading && input.personalIbanAllowed && !input.personalIbanRowsSettled)),
    personalIbanErrorApplies: (eligible && requestProvider !== undefined) || unsupportedSelector,
  };
}

export interface PersonalIbanAnswer {
  verifiedFrick: boolean;
  verifiedYapeal: boolean;
  // The answer of a chosen provider is not that provider's: it may not show as such.
  verificationFailed: boolean;
  // The customer acknowledges before the payment details (an inapplicable selector or a failed verification).
  needsAcknowledgement: boolean;
  // The provider the screen offers to switch to next to the answer.
  switchTarget: PersonalIbanProvider | undefined;
}

// What an answer of the API allows for the personal IBAN.
export function readPersonalIbanAnswer(
  info: Buy | undefined,
  {
    sentProvider,
    personalIbanSelector,
    paymentMethod,
    personalIbanCurrencies,
    continueWithout,
    hasYapealAlternative,
    personalIbanAllowed,
  }: {
    sentProvider: PersonalIbanProvider | undefined;
    personalIbanSelector: string | undefined;
    paymentMethod: FiatPaymentMethod | undefined;
    personalIbanCurrencies: string[] | undefined;
    continueWithout: boolean;
    hasYapealAlternative: boolean;
    personalIbanAllowed: boolean;
  },
): PersonalIbanAnswer {
  const verifiedFrick =
    info != null && sentProvider === PersonalIbanProvider.FRICK && isVerifiedFrickPersonalIbanResponse(info);
  const verifiedYapeal =
    info != null && sentProvider === PersonalIbanProvider.YAPEAL && isVerifiedYapealPersonalIbanResponse(info);
  const verificationFailed =
    info != null &&
    ((sentProvider === PersonalIbanProvider.FRICK && !verifiedFrick) ||
      (sentProvider === PersonalIbanProvider.YAPEAL && !verifiedYapeal));
  const needsAcknowledgement =
    info != null &&
    !continueWithout &&
    ((personalIbanSelector !== undefined &&
      paymentMethod !== undefined &&
      !isPersonalIbanApplicable(info.currency.name, paymentMethod, personalIbanCurrencies)) ||
      verificationFailed);
  const switchTarget =
    verifiedFrick && hasYapealAlternative
      ? PersonalIbanProvider.YAPEAL
      : info != null &&
          isVerifiedYapealPersonalIbanResponse(info) &&
          sentProvider !== PersonalIbanProvider.FRICK &&
          personalIbanAllowed
        ? PersonalIbanProvider.FRICK
        : undefined;
  return { verifiedFrick, verifiedYapeal, verificationFailed, needsAcknowledgement, switchTarget };
}
