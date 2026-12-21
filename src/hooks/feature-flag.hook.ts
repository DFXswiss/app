import { useMemo } from 'react';
import { FEATURE_ENVIRONMENT, FeatureFlags } from '../config/feature-flags';
import { useAppHandlingContext } from '../contexts/app-handling.context';

/**
 * The passkey entry points: the passkey login tile, the home Wallet tile, the menu entry Wallet and the DFX
 * Wallet tile of the wallet selection (which DEV/STG/localhost show anyway). The switch `walletEntryPoints`
 * (src/config/features/) shows them to every visitor of the standalone app, except the DFX Wallet tile in the login's
 * wallet selection while the switch `loginWalletChoiceWithoutPasskey` hides it there. With it off, they show only with the
 * URL flag `?feature=Passkey` (case-insensitive, comma-separated list). Neither gates /wallet: /wallet and its
 * subpages open the passkey wallet on every host without them.
 *
 * The widget and the React library show no entry point: their address bar is the embedding page's, whose query
 * belongs to whoever wrote the link to that page, not to the embedder, and the wallet is not offered there.
 *
 * `window.__dfxWalletEntryPointsOff` switches `walletEntryPoints` off at runtime, never on: it is read only in a
 * development build and in a build of the test switch set (test.json), which no deploy builds, so the visual gate,
 * the handbook and the full-stack harness can show the entry points as they are with the switch off.
 */
const PASSKEY_FEATURE = 'passkey';

declare global {
  interface Window {
    __dfxWalletEntryPointsOff?: boolean;
    __dfxLoginWalletChoiceWithoutPasskeyOff?: boolean;
  }
}

// A runtime override is read only in a development build and in a build of the test switch set (test.json).
function overridable(nodeEnv: string | undefined, environment: string): boolean {
  return nodeEnv !== 'production' || environment === 'test';
}

export function walletEntryPointsOn(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  environment: string = FEATURE_ENVIRONMENT,
): boolean {
  if (!FeatureFlags.walletEntryPoints) return false;
  return !(overridable(nodeEnv, environment) && window.__dfxWalletEntryPointsOff === true);
}

/**
 * The switch `loginWalletChoiceWithoutPasskey`: the wallet selection of the login offers no DFX Bitcoin Wallet tile.
 * `window.__dfxLoginWalletChoiceWithoutPasskeyOff` switches it off at runtime, never on, under the same condition as
 * `window.__dfxWalletEntryPointsOff`, so the visual gate and the full-stack harness can show the login's selection as a
 * build with the switch off has it.
 */
export function loginWalletChoiceWithoutPasskeyOn(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  environment: string = FEATURE_ENVIRONMENT,
): boolean {
  if (!FeatureFlags.loginWalletChoiceWithoutPasskey) return false;
  return !(overridable(nodeEnv, environment) && window.__dfxLoginWalletChoiceWithoutPasskeyOff === true);
}

export function useFeatureFlags(): { isEnabled: (feature: string) => boolean } {
  // undefined outside the provider (hooks rendered on their own): read as the standalone app
  const isWidget = useAppHandlingContext()?.isWidget ?? false;
  const enabled = useMemo(() => {
    if (isWidget) return [];
    const features = parseFeatures(window.location.search);
    return walletEntryPointsOn() ? [...features, PASSKEY_FEATURE] : features;
  }, [isWidget]);

  return {
    isEnabled: (feature: string) => enabled.includes(feature.toLowerCase()),
  };
}

export function parseFeatures(search: string | undefined): string[] {
  if (!search) return [];

  const params = new URLSearchParams(search);
  return (params.get('feature') ?? '')
    .split(',')
    .map((feature) => feature.trim().toLowerCase())
    .filter(Boolean);
}

export const PASSKEY_FLAG = PASSKEY_FEATURE;
