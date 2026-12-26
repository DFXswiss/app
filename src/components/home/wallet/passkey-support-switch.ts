import { FEATURE_ENVIRONMENT, FeatureFlags } from '../../../config/feature-flags';

declare global {
  interface Window {
    __dfxWalletSupportOff?: boolean;
  }
}

// Whether the settings offer Contact support (switch `walletSupport`). `window.__dfxWalletSupportOff` takes the entry away
// at runtime, never adds it: it is read only in a development build and in a build of the test switch set (test.json),
// which no deploy builds, so the visual gate shows the settings as a build with the switch off has them (the FAQ row of
// the group Support with walletSettingsGroups on, e2e/passkey-wallet-support.spec.ts). It changes nothing else: the
// routes of the support pages follow the switch alone (App.tsx).
export function walletSupportEntryOn(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  environment: string = FEATURE_ENVIRONMENT,
): boolean {
  if (!FeatureFlags.walletSupport) return false;
  const overridable = nodeEnv !== 'production' || environment === 'test';
  return !(overridable && window.__dfxWalletSupportOff === true);
}
