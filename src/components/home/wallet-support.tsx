import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { lazy, Suspense, type JSX } from 'react';
import type { SupportPage, WalletSupportActions } from './wallet/passkey-desk';

// The support pages of the passkey wallet (/wallet/support and below). They run on the DFX API (the support exception of
// the wallet client rule, CONTRIBUTING.md), so they live outside the wallet folder, like the buy and sell forms
// (wallet-trade.tsx): connect-wrapper.tsx hands this slot to the wallet, which only frames it with its own page, header
// and Back.
const WalletSupportScreen = lazy(() => import('../wallet-support/wallet-support'));

export function WalletSupport({ page, actions }: { page: SupportPage; actions: WalletSupportActions }): JSX.Element {
  return (
    <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
      <WalletSupportScreen page={page} actions={actions} />
    </Suspense>
  );
}
