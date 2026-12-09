import { useMemo } from 'react';
import { useAppHandlingContext } from '../contexts/app-handling.context';

/**
 * URL feature flags: `?feature=Passkey` (case-insensitive, comma-separated list) shows the passkey entry
 * points on app.dfx.swiss: the passkey login tile, the home Wallet tile, the menu entry Wallet and the
 * DFX Wallet tile of the wallet selection (which DEV/STG/localhost show without it). The flag gates only
 * these entry points: /wallet and its subpages open the passkey wallet on every host without it.
 *
 * The widget and the React library ignore the flag: their address bar is the embedding page's, whose query
 * belongs to whoever wrote the link to that page, not to the embedder.
 */
const PASSKEY_FEATURE = 'passkey';

export function useFeatureFlags(): { isEnabled: (feature: string) => boolean } {
  // undefined outside the provider (hooks rendered on their own): read as the standalone app
  const isWidget = useAppHandlingContext()?.isWidget ?? false;
  const enabled = useMemo(() => (isWidget ? [] : parseFeatures(window.location.search)), [isWidget]);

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
