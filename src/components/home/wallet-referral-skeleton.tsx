import { type JSX } from 'react';
import { useSettingsContext } from '../../contexts/settings.context';

// The loading state of the passkey wallet's referral page (/wallet/referral): the outline of the page in its order
// (Referral, the button Create Invitation, Your Invitations), like the skeletons of the other wallet pages, so nothing
// jumps when the content arrives. It shows while the page's code and its first answers load.
export function WalletReferralSkeleton(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <div
      role="status"
      aria-label={translate('screens/home', 'Loading…')}
      className="px-4"
      data-testid="wallet-referral-loading"
    >
      <div className="mb-2 mt-3 h-5 w-20 animate-pulse rounded bg-dfxGray-400" />
      <div className="h-[182px] animate-pulse rounded-[16px] bg-dfxGray-300" />
      <div
        className="mt-5 h-[52px] animate-pulse rounded-[12px] bg-dfxGray-300"
        data-testid="wallet-referral-loading-button"
      />
      <div className="mb-2 mt-6 h-5 w-36 animate-pulse rounded bg-dfxGray-400" />
      <div className="h-[182px] animate-pulse rounded-[16px] bg-dfxGray-300" />
    </div>
  );
}
