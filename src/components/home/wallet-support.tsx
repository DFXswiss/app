import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { Component, lazy, Suspense, type JSX, type LazyExoticComponent, type ReactNode } from 'react';
import { useSettingsContext } from '../../contexts/settings.context';
import { SUPPORT_BUTTON_SECOND, SUPPORT_DANGER, SupportFrame } from '../wallet-support/support-parts';
import type { SupportPage, WalletSupportActions } from './wallet/passkey-desk';

// The support pages of the passkey wallet (/wallet/support and below). They run on the DFX API (the support exception of
// the wallet client rule, CONTRIBUTING.md), so they live outside the wallet folder, like the buy and sell forms
// (wallet-trade.tsx): connect-wrapper.tsx hands this slot to the wallet, which only frames it with its own page, header
// and Back.

type SupportScreenModule = typeof import('../wallet-support/wallet-support');
type SupportScreen = LazyExoticComponent<SupportScreenModule['default']>;

let supportCode: Promise<SupportScreenModule> | undefined;

// Requests the code of the support pages once; every later call answers the same request. The wallet starts it as soon
// as a support page is shown (walletSupportCode of connect-wrapper.tsx), beside the page's DFX sign-in, so the code is
// requested beside the page's data and not after it (docs/100-ms-rule.md): the slot below renders only once that
// sign-in is done. A failed request is forgotten here, so the next call requests the code again.
export function preloadWalletSupport(): Promise<SupportScreenModule> {
  supportCode ??= import('../wallet-support/wallet-support').catch((error: unknown) => {
    supportCode = undefined;
    throw error;
  });
  return supportCode;
}

// The load of the code failed, told apart from an error of a support page itself.
class SupportCodeFailed extends Error {
  constructor() {
    super('The code of the support pages could not be loaded.');
    this.name = 'SupportCodeFailed';
  }
}

function supportScreen(): SupportScreen {
  return lazy(() =>
    preloadWalletSupport().catch(() => {
      throw new SupportCodeFailed();
    }),
  );
}

// React keeps a failed load of a lazy component for good: rendered again, it fails again without a new request. So a
// failed load replaces it by a new lazy component (SupportCodeBoundary), which requests the code again through
// preloadWalletSupport when it renders: on the slot's Try again, and on the next support page the wallet shows.
let WalletSupportScreen = supportScreen();

// Catches a failed load of the code inside the wallet's page (its header and Back stay) and shows its failure with Try
// again. Every other error goes on to the app's error screen, as without this boundary.
class SupportCodeBoundary extends Component<
  { children: ReactNode; failure: (retry: () => void) => ReactNode },
  { error: unknown; failed: boolean }
> {
  state = { error: undefined as unknown, failed: false };

  static getDerivedStateFromError(error: unknown): { error: unknown; failed: boolean } {
    return { error, failed: true };
  }

  // React calls it only once this boundary showed the error, which render below does only for a failed load.
  componentDidCatch(): void {
    WalletSupportScreen = supportScreen();
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (!(this.state.error instanceof SupportCodeFailed)) throw this.state.error;
    return this.props.failure(() => this.setState({ error: undefined, failed: false }));
  }
}

function SupportCodeFailure({ retry }: { retry: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <SupportFrame>
      <div role="alert" className={SUPPORT_DANGER}>
        {translate('screens/home', 'The support could not be loaded.')}
      </div>
      <button type="button" className={`${SUPPORT_BUTTON_SECOND} mt-4`} onClick={retry}>
        {translate('screens/home', 'Try again')}
      </button>
    </SupportFrame>
  );
}

// Reads the lazy component when it renders, so the support page after a failed load gets its replacement.
function SupportScreenSlot({ page, actions }: { page: SupportPage; actions: WalletSupportActions }): JSX.Element {
  const Screen = WalletSupportScreen;
  return <Screen page={page} actions={actions} />;
}

export function WalletSupport({ page, actions }: { page: SupportPage; actions: WalletSupportActions }): JSX.Element {
  return (
    <SupportCodeBoundary failure={(retry) => <SupportCodeFailure retry={retry} />}>
      <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
        <SupportScreenSlot page={page} actions={actions} />
      </Suspense>
    </SupportCodeBoundary>
  );
}
