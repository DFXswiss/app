import type { JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';

export const ONCHAIN = 'On-chain';

// A small chain link beside an address or a transaction on the blockchain itself, so that it can be told apart from
// other layers such as Lightning (Spark) later. About the cap height of the text beside it, in its muted colour, with
// the name as tooltip and accessible name. Switch walletOnchainIcon (src/config/features/): off, nothing is shown.
export default function PasskeyOnchainIcon({ className = '' }: { className?: string }): JSX.Element | null {
  const { translate } = useSettingsContext();
  if (!FeatureFlags.walletOnchainIcon) return null;
  const label = translate('screens/home', ONCHAIN);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid="passkey-onchain-icon"
      className={`inline-flex shrink-0 align-[-0.05em] text-dfxGray-800 ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        className="h-[0.75em] w-[0.75em]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M10 13a5 5 0 007.07 0l3-3a5 5 0 00-7.07-7.07l-1.5 1.5" />
        <path d="M14 11a5 5 0 00-7.07 0l-3 3a5 5 0 007.07 7.07l1.5-1.5" />
      </svg>
    </span>
  );
}
