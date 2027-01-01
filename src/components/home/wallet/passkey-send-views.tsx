import {
  Component,
  lazy,
  Suspense,
  useState,
  type ComponentProps,
  type JSX,
  type LazyExoticComponent,
  type ReactNode,
} from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';

// The pages of a Bitcoin send in the glass design (switch walletGlassDesign), as PasskeySendPanel (passkey-transfer.tsx)
// shows them. Their code (passkey-send-glass.tsx) comes with wallet-trade-kit and its style sheet, so it is requested
// only with the switch on, as the wallet's own purchase and sale (wallet-trade.tsx). This module imports neither.
type SendGlassCode = typeof import('./passkey-send-glass');

export const OVER_BALANCE = "You don't have that much available";

// The loader of the code, one for the pages and their preload (webpack loads the chunk once).
export const sendGlassCode = { load: (): Promise<SendGlassCode> => import('./passkey-send-glass') };

// The code once it was loaded: a page that opens after the preload shows at once, without an empty frame before it.
let ready: SendGlassCode | undefined;

// The load of the code failed, told apart from an error of the pages themselves (as TradeCodeFailed of
// wallet-trade.tsx).
class SendCodeFailed extends Error {
  constructor() {
    super('The code of the send pages could not be loaded.');
    this.name = 'SendCodeFailed';
  }
}

async function loadSendGlass(): Promise<SendGlassCode> {
  try {
    ready = await sendGlassCode.load();
    return ready;
  } catch {
    throw new SendCodeFailed();
  }
}

// Requested by the desk beside its own requests (passkey-desk.tsx). A failed request is not reported here: the page
// requests the code again when it renders.
export async function preloadSendGlass(): Promise<void> {
  await loadSendGlass().catch(() => undefined);
}

type SendViewName = 'PasskeySendForm' | 'SendReviewScreen' | 'SendReviewCards' | 'SendFacts' | 'SendDoneScreen';

function sendView<Name extends SendViewName>(name: Name): LazyExoticComponent<SendGlassCode[Name]> {
  return lazy(async () => ({ default: (await loadSendGlass())[name] }));
}

function sendViews() {
  return {
    PasskeySendForm: sendView('PasskeySendForm'),
    SendReviewScreen: sendView('SendReviewScreen'),
    SendReviewCards: sendView('SendReviewCards'),
    SendFacts: sendView('SendFacts'),
    SendDoneScreen: sendView('SendDoneScreen'),
  };
}

// React keeps a failed load of a lazy component for good, so a failed load replaces them by new ones (SendCodeBoundary).
let views = sendViews();

// Chosen once per mounted page, so a page never mounts again when the code arrives while it shows.
function useSendView<Name extends SendViewName>(name: Name): (typeof views)[Name] | SendGlassCode[Name] {
  const [View] = useState<(typeof views)[Name] | SendGlassCode[Name]>(() => (ready ? ready[name] : views[name]));
  return View;
}

// Catches a failed load of the code inside the send page, below PasskeySendPanel: what was typed, a check that still
// runs and the payment stay with the panel. Every other error goes on to the app's error screen.
class SendCodeBoundary extends Component<{ children: ReactNode }, { error: unknown; failed: boolean }> {
  state = { error: undefined as unknown, failed: false };

  static getDerivedStateFromError(error: unknown): { error: unknown; failed: boolean } {
    return { error, failed: true };
  }

  // React calls it only once this boundary showed the error, which render below does only for a failed load.
  componentDidCatch(): void {
    views = sendViews();
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (!(this.state.error instanceof SendCodeFailed)) throw this.state.error;
    return <SendCodeFailure retry={() => this.setState({ error: undefined, failed: false })} />;
  }
}

// The notice of a purchase or sale whose code did not load (TradeCodeFailure of wallet-trade.tsx).
function SendCodeFailure({ retry }: { retry: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <div className="grid gap-4 px-4 pt-4" data-testid="passkey-send-code-failed">
      <div role="alert" className="rounded-[16px] bg-[#f7ecef] p-3 text-left text-[#ae445f]">
        <strong className="mb-1 block text-base font-semibold leading-[24px]">
          {translate('screens/home', 'DFX could not be reached')}
        </strong>
        <p className="text-sm font-normal leading-[20px] text-dfxBlue-800">
          {translate('screens/home', 'Your wallet is fine. Try again in a moment.')}
        </p>
      </div>
      <button
        type="button"
        className="min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={retry}
      >
        {translate('screens/home', 'Try again')}
      </button>
    </div>
  );
}

// Until the code is there the page shows nothing in the form's place, and nothing moves when it arrives; a screen reader
// hears that it loads, and a load that takes longer says so on the page too (as TradeCodePending of wallet-trade.tsx).
function SendCodePending(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <p role="status" className="passkey-code-pending" data-testid="passkey-send-code-pending">
      {translate('screens/home', 'Loading…')}
    </p>
  );
}

function SendCodeSlot({ children }: { children: ReactNode }): JSX.Element {
  return (
    <SendCodeBoundary>
      <Suspense fallback={<SendCodePending />}>{children}</Suspense>
    </SendCodeBoundary>
  );
}

function FormView(props: ComponentProps<SendGlassCode['PasskeySendForm']>): JSX.Element {
  const View = useSendView('PasskeySendForm');
  return <View {...props} />;
}

export function PasskeySendForm(props: ComponentProps<SendGlassCode['PasskeySendForm']>): JSX.Element {
  return (
    <SendCodeSlot>
      <FormView {...props} />
    </SendCodeSlot>
  );
}

function ReviewView(props: ComponentProps<SendGlassCode['SendReviewScreen']>): JSX.Element {
  const View = useSendView('SendReviewScreen');
  return <View {...props} />;
}

export function SendReviewScreen(props: ComponentProps<SendGlassCode['SendReviewScreen']>): JSX.Element {
  return (
    <SendCodeSlot>
      <ReviewView {...props} />
    </SendCodeSlot>
  );
}

function DoneView(props: ComponentProps<SendGlassCode['SendDoneScreen']>): JSX.Element {
  const View = useSendView('SendDoneScreen');
  return <View {...props} />;
}

export function SendDoneScreen(props: ComponentProps<SendGlassCode['SendDoneScreen']>): JSX.Element {
  return (
    <SendCodeSlot>
      <DoneView {...props} />
    </SendCodeSlot>
  );
}

// Parts of the review screen above, inside its slot.
export function SendReviewCards(props: ComponentProps<SendGlassCode['SendReviewCards']>): JSX.Element {
  const View = useSendView('SendReviewCards');
  return <View {...props} />;
}

export function SendFacts(props: ComponentProps<SendGlassCode['SendFacts']>): JSX.Element {
  const View = useSendView('SendFacts');
  return <View {...props} />;
}
