import {
  isUnrecognizedPersonalIbanSelector,
  normalizePersonalIban,
  toPersonalIbanProvider,
  toPersonalIbanProviderRequest,
} from '@dfx.swiss/core';

/**
 * The SDK's own personal IBAN selector helpers, for a suite that replaces `@dfx.swiss/react` with a hand-written
 * object: spread this into the object, so the code under test works with the real helpers.
 */
export const personalIbanSdkMock = {
  isUnrecognizedPersonalIbanSelector,
  normalizePersonalIban,
  toPersonalIbanProvider,
  toPersonalIbanProviderRequest,
};
