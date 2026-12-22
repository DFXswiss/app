import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { lazy, Suspense, type JSX } from 'react';
import type { SupportPage, WalletSupportActions } from './wallet/passkey-desk';

// The support pages of the passkey wallet (/wallet/support and below). They run on the DFX API (the support exception of
// the wallet client rule, CONTRIBUTING.md), so they live outside the wallet folder, like the buy and sell forms
// (wallet-trade.tsx): connect-wrapper.tsx hands this slot to the wallet, which only frames it with its own page, header
// and Back.

type SupportScreenModule = typeof import('../wallet-support/wallet-support');

let supportCode: Promise<SupportScreenModule> | undefined;

// Requests the code of the support pages once; every later call answers the same request. The wallet starts it as soon
// as a support page is shown (walletSupportCode of connect-wrapper.tsx), beside the page's DFX sign-in, so the code is
// requested beside the page's data and not after it (docs/100-ms-rule.md): the slot below renders only once that
// sign-in is done. A failed request is forgotten, so the slot (or the next support page) requests it again.
export function preloadWalletSupport(): Promise<SupportScreenModule> {
  supportCode ??= import('../wallet-support/wallet-support').catch((error: unknown) => {
    supportCode = undefined;
    throw error;
  });
  return supportCode;
}

const WalletSupportScreen = lazy(preloadWalletSupport);

export function WalletSupport({ page, actions }: { page: SupportPage; actions: WalletSupportActions }): JSX.Element {
  return (
    <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
      <WalletSupportScreen page={page} actions={actions} />
    </Suspense>
  );
}
