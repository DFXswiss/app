import { SupportChatContextProvider, useSupportChatContext, useUser } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useState,
  type JSX,
  type LazyExoticComponent,
  type ReactNode,
} from 'react';
import { useSettingsContext } from '../../contexts/settings.context';
import { chosenTicket } from '../wallet-support/support-memory';
import { SUPPORT_BUTTON_SECOND, SUPPORT_DANGER, SupportFrame } from '../wallet-support/support-parts';
import { SupportReads } from '../wallet-support/support-reads';
import type { SupportPage, WalletSupportActions } from './wallet/passkey-desk';

// The support pages of the passkey wallet (/wallet/support and below). They run on the DFX API (the support exception of
// the wallet client rule, CONTRIBUTING.md), so they live outside the wallet folder, like the buy and sell forms
// (wallet-trade.tsx): connect-wrapper.tsx hands this slot to the wallet, which only frames it with its own page, header
// and Back.

type SupportScreenModule = typeof import('../wallet-support/wallet-support');
type SupportScreen = LazyExoticComponent<SupportScreenModule['default']>;

let supportCode: Promise<SupportScreenModule> | undefined;

// Requests the code of the support pages once; every later call answers the same request. The wallet starts it as soon
// as a support page is shown (walletSupportCode of connect-wrapper.tsx), beside the page's DFX sign-in. The slot below
// renders once the wallet's DFX session is there (at once when it exists already: after a reload that kept it, or
// after another page of the wallet on the DFX API) and starts the page's reads itself, outside this code, so the data
// never waits for the code, also on a first support page whose code was not loaded yet (docs/response-time-rule.md). A
// failed request is forgotten here, so the next call requests the code again.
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

interface SlotProps {
  page: SupportPage;
  actions: WalletSupportActions;
}

// Reads the lazy component when it renders, so the support page after a failed load gets its replacement.
function SupportScreenSlot({ page, actions, reads }: SlotProps & { reads: SupportReads }): JSX.Element {
  const Screen = WalletSupportScreen;
  return <Screen page={page} actions={actions} reads={reads} />;
}

// Starts the reads the page shows first, with the SDK the app has loaded already, while the page's code may still be
// on its way: the list's tickets; the account and the tickets of a new ticket; the chosen ticket of the chat (without
// one the chat gives way to the list and reads nothing). The page takes them once it is there (SupportReads).
function SupportSlot({ page, actions }: SlotProps): JSX.Element {
  const { loadTickets, loadSupportIssue } = useSupportChatContext();
  const { getUser } = useUser();
  const [reads] = useState(() => new SupportReads());

  useEffect(() => {
    if (page === 'support' || page === 'support-new') reads.start('tickets', loadTickets);
    if (page === 'support-new') reads.start('account', getUser);
    const chosen = page === 'support-ticket' ? chosenTicket(actions.account) : undefined;
    if (chosen) reads.start('ticket', () => loadSupportIssue(chosen.uid));
  }, []);

  return (
    <SupportCodeBoundary failure={(retry) => <SupportCodeFailure retry={retry} />}>
      <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
        <SupportScreenSlot page={page} actions={actions} reads={reads} />
      </Suspense>
    </SupportCodeBoundary>
  );
}

// The SDK's support state (useSupportChatContext) exists only inside its provider, as App.tsx gives it to the main app's
// support routes. It sits here, outside the pages' code, so the slot starts their reads with it. Each support page gets
// its own provider (keyed by the page; the wallet also mounts each page afresh) and reads what it shows itself; the
// chosen ticket stays in support-memory.ts.
export function WalletSupport({ page, actions }: SlotProps): JSX.Element {
  return (
    <SupportChatContextProvider key={page}>
      <SupportSlot page={page} actions={actions} />
    </SupportChatContextProvider>
  );
}
