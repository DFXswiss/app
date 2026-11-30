import { useMemo } from 'react';

/**
 * URL feature flags: `?feature=Passkey` (case-insensitive, comma-separated list) shows the passkey entry
 * points on app.dfx.swiss: the passkey login tile, the home Wallet tile, the menu entry Wallet and the
 * DFX Wallet tile of the wallet selection (which DEV/STG/localhost show without it). The flag gates only
 * these entry points: /wallet and its subpages open the passkey wallet on every host without it.
 */
const PASSKEY_FEATURE = 'passkey';

export function useFeatureFlags(): { isEnabled: (feature: string) => boolean } {
  const enabled = useMemo(() => parseFeatures(window.location.search), []);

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

/** The visibility rule of a gated tile: no feature field = always visible, otherwise the flag must match. */
export function isTileVisible(tile: { feature?: string }, flags: string[]): boolean {
  return !tile.feature || flags.includes(tile.feature);
}

export const PASSKEY_FLAG = PASSKEY_FEATURE;
