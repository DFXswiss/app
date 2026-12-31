import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { lazy, Suspense, type JSX } from 'react';
import { appOrigin } from '../../util/app-origin';
import { useSendPageStep } from './wallet/passkey-wallet-page';
import { walletKycPath, type WalletPage } from './wallet/passkey-wallet-routes';

// The app's KYC flow on the passkey wallet's own page /wallet/kyc (switch walletKyc). It runs on the DFX API (the KYC
// exception of the wallet client rule, CONTRIBUTING.md), so it lives outside the wallet folder: connect-wrapper.tsx
// hands this slot to the wallet, which only frames it with its own page, header and Back, as it does the buy and sell
// forms (wallet-trade.tsx) and the support pages (wallet-support.tsx). It is the same flow as /kyc, not a second one.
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

type KycScreenModule = typeof import('../../screens/kyc.screen');

let kycCode: Promise<KycScreenModule> | undefined;

// Requests the code of the KYC flow once; every later call answers the same request. The wallet starts it as soon as its
// KYC page is shown (walletKycCode of connect-wrapper.tsx), beside the page's DFX sign-in, so the flow does not wait for
// its code after the sign-in (docs/response-time-rule.md). A failed request is forgotten, so the next call requests it
// again.
export function preloadWalletKyc(): Promise<KycScreenModule> {
  kycCode ??= import('../../screens/kyc.screen').catch((error: unknown) => {
    kycCode = undefined;
    throw error;
  });
  return kycCode;
}

const KycScreen = lazy(() => preloadWalletKyc());

// The flow's inner way back goes to the Back of the wallet page that frames it (SendPageStep.setBack, as the support
// pages do); outside such a page it has none.
const noBack = (): void => undefined;

export function WalletKyc({ returnTo, onDone }: { returnTo: WalletPage; onDone: () => void }): JSX.Element {
  const setBack = useSendPageStep()?.setBack ?? noBack;
  const wallet: WalletKycMode = { redirectUri: `${appOrigin()}${walletKycPath(returnTo)}`, onDone, setBack };
  return (
    // The glass design finds the flow by this class (wallet-glass.css); without it the class changes nothing.
    <div className="passkey-kyc">
      <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
        <KycScreen wallet={wallet} />
      </Suspense>
    </div>
  );
}
