import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { lazy, Suspense, type JSX } from 'react';
import { appOrigin } from '../../util/app-origin';
import { walletKycPath, type WalletPage } from './wallet/passkey-wallet-routes';

// The app's KYC flow on the passkey wallet's own page /wallet/kyc (switch walletKyc). It runs on the DFX API (the KYC
// exception of the wallet client rule, CONTRIBUTING.md), so it lives outside the wallet folder: connect-wrapper.tsx
// hands this slot to the wallet, which only frames it with its own page, header and Back, as it does the buy and sell
// forms (wallet-trade.tsx). It is the same flow as /kyc, not a second one.
export interface WalletKycMode {
  // The address of this page with its return target (absolute): the contact step sends it to the DFX API as the return
  // page of the confirmation mail, so the mail's link leads back into the wallet.
  redirectUri: string;
  // The verification is complete: back to the wallet page that opened this one.
  onDone: () => void;
  // The way back of the flow's inner view (a step, the mail hint, the consent) for the wallet page's Back, which takes
  // it before it leaves the page; undefined on the overview. The app's /kyc gives this way back to its own header.
  setBack: (handler: (() => void) | undefined) => void;
}

const KycScreen = lazy(() => import('../../screens/kyc.screen'));

export function WalletKyc({
  returnTo,
  onDone,
  setBack,
}: {
  returnTo: WalletPage;
  onDone: () => void;
  setBack: (handler: (() => void) | undefined) => void;
}): JSX.Element {
  const wallet: WalletKycMode = { redirectUri: `${appOrigin()}${walletKycPath(returnTo)}`, onDone, setBack };
  return (
    <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
      <KycScreen wallet={wallet} />
    </Suspense>
  );
}
