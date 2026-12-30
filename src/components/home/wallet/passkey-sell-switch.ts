import { FEATURE_ENVIRONMENT, FeatureFlags } from '../../../config/feature-flags';

declare global {
  interface Window {
    __dfxWalletSellFlowOff?: boolean;
  }
}

// Whether /wallet/sell shows the passkey wallet's own two-step sale (switch `walletSellFlow`, src/config/features/)
// instead of the app's sell form in the page. The wallet page itself exists only with walletTradePages, so walletSellFlow
// counts only with it (as walletBuyFlowOn of feature-flags.ts): without the page there is no sale to fit or to load.
// `window.__dfxWalletSellFlowOff` switches walletSellFlow off at runtime, never on: it is read only in a development
// build and in a build of the test switch set (test.json), which no deploy builds, so the visual gate, the handbook and
// the full-stack harness can show and run /wallet/sell as a build with the switch off has it.
export function walletSellFlowOn(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  environment: string = FEATURE_ENVIRONMENT,
): boolean {
  if (!FeatureFlags.walletTradePages || !FeatureFlags.walletSellFlow) return false;
  const overridable = nodeEnv !== 'production' || environment === 'test';
  return !(overridable && window.__dfxWalletSellFlowOff === true);
}
