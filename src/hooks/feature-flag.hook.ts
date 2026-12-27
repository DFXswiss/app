import { useMemo } from 'react';
import { FEATURE_ENVIRONMENT, FeatureFlags } from '../config/feature-flags';
import { useAppHandlingContext } from '../contexts/app-handling.context';

/**
 * The passkey entry points: the passkey login tile, the home Wallet tile, the menu entry Wallet and the DFX
 * Wallet tile of the wallet selection (which DEV/STG/localhost show anyway). The switch `walletEntryPoints`
 * (src/config/features/) shows them to every visitor of the standalone app; the login's wallet selection offers no DFX
 * Wallet tile in either position (home.screen.tsx). With it off, they show only with the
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
  }
}

export function walletEntryPointsOn(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  environment: string = FEATURE_ENVIRONMENT,
): boolean {
  if (!FeatureFlags.walletEntryPoints) return false;
  const overridable = nodeEnv !== 'production' || environment === 'test';
  return !(overridable && window.__dfxWalletEntryPointsOff === true);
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
