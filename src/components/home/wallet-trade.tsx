import { Blockchain } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { Component, lazy, Suspense, useContext, useEffect, type JSX, type ReactNode } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { walletBuyFlowOn } from '../../config/feature-flags';
import { useSettingsContext } from '../../contexts/settings.context';
import { heldSwapPayment } from './wallet-swap/wallet-swap-guard';
import type { WalletSwapActions, WalletTradeEvm, WalletTradeFrame } from './wallet/passkey-desk';
import { GlassDesignContext } from './wallet/passkey-glass/context';
import { walletSellFlowOn } from './wallet/passkey-sell-switch';
import type { OpenPasskey } from './wallet/passkey-session';
import { walletPage } from './wallet/passkey-wallet-routes';

// The DFX buy and sell forms on the passkey wallet's own pages /wallet/buy and /wallet/sell. They run on the DFX API
// (the buy and sell exception of the wallet client rule, CONTRIBUTING.md), so they live outside the wallet folder:
// connect-wrapper.tsx hands this slot to the wallet, which only frames it with its own page, header and Back.
export interface WalletTradeMode {
  // The wallet's chain (Bitcoin, BitcoinTestnet4 or BitcoinRegtest, from the wallet's network): the form offers only
  // its assets, and buys pay out to the address of the wallet's own DFX session on it (its DFX login address).
  blockchain: Blockchain;
  // Close of the completion: back into the wallet.
  onDone: () => void;
  // The form runs a payment from the wallet (from the click on): the wallet page holds its Back meanwhile.
  onBusy?: (busy: boolean) => void;
}

export type WalletTradeKind = 'buy' | 'sell';

const BuyScreen = lazy(() => import('../../screens/buy.screen'));
const SellScreen = lazy(() => import('../../screens/sell.screen'));
// The wallet's own two-step bank purchase (switch walletBuyFlow).
// The loader of its code, one for the page and its preload (webpack loads the chunk once).
export const walletBuyFlowCode = { load: () => import('./wallet-buy/wallet-buy-flow') };
// The wallet's own two-step bank sale (switch walletSellFlow), with the loader of its code for the page and its
// preload, as the purchase.
export const walletSellFlowCode = { load: () => import('./wallet-sell/wallet-sell-flow') };
// The swap of /wallet/swap, with the loader of its code for the page and its preload, as the purchase.
export const walletSwapPageCode = { load: () => import('./wallet-swap/wallet-swap-page') };

// The load of a flow's code failed, told apart from an error of the flow itself (as SupportCodeFailed of
// wallet-support.tsx).
class TradeCodeFailed extends Error {
  constructor() {
    super('The code of the trade page could not be loaded.');
    this.name = 'TradeCodeFailed';
  }
}

function tradeCode<Code>(code: { load: () => Promise<Code> }): Promise<Code> {
  return code.load().catch(() => {
    throw new TradeCodeFailed();
  });
}

// The lazy components of the two flows. The frame of a flow's sign-in states (walletTradeFrame below) comes from the
// flow's own module and so with the same request: the wallet asks for neither the frame's code nor its style sheet
// (wallet-trade-kit) while the flow is off.
function flowParts() {
  return {
    BuyFlow: lazy(() => tradeCode(walletBuyFlowCode)),
    BuyFrame: lazy(() => tradeCode(walletBuyFlowCode).then((code) => ({ default: code.TradeSignInFrame }))),
    SellFlow: lazy(() => tradeCode(walletSellFlowCode)),
    SellFrame: lazy(() => tradeCode(walletSellFlowCode).then((code) => ({ default: code.TradeSignInFrame }))),
    SwapPage: lazy(() => tradeCode(walletSwapPageCode)),
    SwapFrame: lazy(() => tradeCode(walletSwapPageCode).then((code) => ({ default: code.TradeSignInFrame }))),
  };
}

// React keeps a failed load of a lazy component for good: rendered again, it fails again without a new request. So a
// failed load replaces the lazy components by new ones (TradeCodeBoundary), which request the code again when they
// render: on Try again, and on the next trade page the wallet shows.
let flows = flowParts();

// Catches a failed load of a flow's code inside the wallet's page (its header and Back stay) and shows what `failure`
// gives, with a way to try again. Every other error goes on to the app's error screen, as without this boundary.
class TradeCodeBoundary extends Component<
  { children: ReactNode; failure: (retry: () => void) => ReactNode },
  { error: unknown; failed: boolean }
> {
  state = { error: undefined as unknown, failed: false };

  static getDerivedStateFromError(error: unknown): { error: unknown; failed: boolean } {
    return { error, failed: true };
  }

  // React calls it only once this boundary showed the error, which render below does only for a failed load.
  componentDidCatch(): void {
    flows = flowParts();
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (!(this.state.error instanceof TradeCodeFailed)) throw this.state.error;
    return this.props.failure(() => this.setState({ error: undefined, failed: false }));
  }
}

// The main button of a wallet page outside the fitted screen, as the desk has it (passkey-desk.tsx): the style sheet of
// wallet-trade-kit is not there when the flow's code did not load.
const PLAIN_BUTTON =
  'min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:bg-dfxGray-500 disabled:text-dfxGray-800';

// Loads the code of the wallet's own bank purchase as soon as /wallet/buy with it is the page, alongside the desk's
// requests instead of after them (REVIEW.md, "Every page and every API call within its maximum response time": no page
// requests its code after its data). The page itself takes the same module when it renders.
// Rendered next to the passkey wallet (connect-wrapper.tsx); outside a router (no page to follow) it does nothing.
export function WalletBuyPreload(): JSX.Element | null {
  return useInRouterContext() ? <WalletBuyPreloadOnPage /> : null;
}

function WalletBuyPreloadOnPage(): null {
  const { pathname } = useLocation();
  // The wallet's own reading of the path (case-insensitive, trailing slash), the same the desk opens its page with.
  const buyPage = walletPage(pathname) === 'buy' && walletTradeFits('buy');
  useEffect(() => {
    if (buyPage) void walletBuyFlowCode.load().catch(() => undefined);
  }, [buyPage]);
  // The wallet's own bank sale the same way, as soon as /wallet/sell with it is the page.
  const sellPage = walletPage(pathname) === 'sell' && walletTradeFits('sell');
  useEffect(() => {
    if (sellPage) void walletSellFlowCode.load().catch(() => undefined);
  }, [sellPage]);
  return null;
}

// The one predicate of the fitted bank purchase: /wallet/buy while it is the wallet's own two steps (walletBuyFlowOn:
// switches walletTradePages and walletBuyFlow). The desk's fitted page (WalletTradeFitSlot of passkey-desk.tsx, handed
// in by connect-wrapper.tsx) and the frame of its sign-in states below both follow it.
// The fitted bank sale follows the same way: /wallet/sell while it is the wallet's own two steps (walletSellFlowOn:
// switch walletSellFlow; the page itself exists only with walletTradePages). The swap page has only this one form.
export function walletTradeFits(page: string): boolean {
  return page === 'swap' || (page === 'buy' && walletBuyFlowOn()) || (page === 'sell' && walletSellFlowOn());
}

// Whether the session has a signed payment of a swap whose end is not known yet, also one a reload of the tab left
// behind (WalletHeldSwapSlot of passkey-desk.tsx, handed in by connect-wrapper.tsx). The guard names that payment in the
// tab's storage, outside the wallet folder, so the desk asks here and imports nothing from the page of the swap. Only
// the small guard is loaded for it, not the code of the page or of its payment.
export function walletSwapHeld(session: OpenPasskey | undefined): boolean {
  return heldSwapPayment(session) !== undefined;
}

// The frame of the sign-in states of a trade page (waiting, failed, locked; WalletTradeFrameSlot of passkey-desk.tsx).
// The fitted bank purchase (walletTradeFits) fills the screen and never scrolls (passkey-fit-main), so its sign-in
// states stand in the FitScreen of the buy: the content on top as before, Try again pinned as the main button at the
// bottom. Any other page keeps the states as the wallet shows them (undefined).
// The frame is part of the code of the page's own flow (flowParts above), which
// WalletBuyPreload requests as soon as /wallet/buy or /wallet/sell is the page, so it is there before a state shows as
// a rule. Until it is, the page shows nothing in the frame's place (the fitted page keeps its size by itself,
// main.passkey-fit-main of wallet-transfer.css): a state never shows without its frame first, and nothing moves when
// the frame arrives.
// When the flow's code cannot be loaded, the state shows without the frame, as on a page that is not fitted: its
// content and its button stay (a failed sign-in keeps "DFX could not be reached" and Try again), and the button also
// asks for the code again.
export function walletTradeFrame(
  page: WalletTradeKind | 'referral' | 'swap',
  frame: WalletTradeFrame,
): JSX.Element | undefined {
  if (!walletTradeFits(page)) return undefined;
  return (
    <TradeCodeBoundary failure={(retry) => <UnframedState frame={frame} retry={retry} />}>
      <Suspense fallback={null}>
        <SignInFrameSlot page={page} frame={frame} />
      </Suspense>
    </TradeCodeBoundary>
  );
}

// Reads the lazy component when it renders, so the frame after a failed load gets its replacement.
function SignInFrameSlot({ page, frame }: { page: string; frame: WalletTradeFrame }): JSX.Element {
  const SignInFrame = page === 'sell' ? flows.SellFrame : page === 'swap' ? flows.SwapFrame : flows.BuyFrame;
  return <SignInFrame {...frame} />;
}

// A sign-in state whose frame could not be loaded, as the desk shows it on a page without a frame.
function UnframedState({ frame, retry }: { frame: WalletTradeFrame; retry: () => void }): JSX.Element {
  const { content, action, testId } = frame;
  return (
    <div className="grid gap-4 px-4 pt-4" data-testid={testId}>
      {content}
      {action ? (
        <button
          type="button"
          className={PLAIN_BUTTON}
          disabled={action.disabled}
          onClick={() => {
            retry();
            action.onClick();
          }}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

// The code of the wallet's own purchase or sale could not be loaded: the notice of the desk's failed DFX sign-in, and
// Try again asks for the code again.
function TradeCodeFailure({ retry }: { retry: () => void }): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  return (
    <div className="grid gap-4 px-4 pt-4" data-testid="wallet-trade-code-failed">
      <div role="alert" className="rounded-[16px] bg-[#f7ecef] p-3 text-left text-[#ae445f]">
        <strong className="mb-1 block text-base font-semibold leading-[24px]">{t('DFX could not be reached')}</strong>
        <p className="text-sm font-normal leading-[20px] text-dfxBlue-800">
          {t('Your wallet is fine. Try again in a moment.')}
        </p>
      </div>
      <button type="button" className={PLAIN_BUTTON} onClick={retry}>
        {t('Try again')}
      </button>
    </div>
  );
}

// Glass design: until the flow's code is there, the page shows nothing in the form's place, as walletTradeFrame does for
// its frame: the form (or its frame with placeholders) then appears in its final place, and nothing moves. A screen
// reader hears that the offer loads, and a load that takes longer says so on the page too. The code is requested as soon
// as the page opens (WalletBuyPreload).
function TradeCodePending(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <p role="status" className="passkey-code-pending" data-testid="wallet-trade-code-pending">
      {translate('screens/buy', 'Loading offer')}
    </p>
  );
}

// Reads the lazy components when it renders, so the page after a failed load gets their replacements.
function WalletFlowSlot({
  sale,
  blockchain,
  onDone,
  onBusy,
  onHolding,
  evm,
}: {
  sale: boolean;
  blockchain: Blockchain;
  onDone: () => void;
  onBusy: (busy: boolean) => void;
  onHolding: (holding: boolean) => void;
  evm?: WalletTradeEvm;
}): JSX.Element {
  const { BuyFlow, SellFlow } = flows;
  return sale ? (
    <SellFlow blockchain={blockchain} onDone={onDone} onBusy={onBusy} evm={evm} />
  ) : (
    <BuyFlow blockchain={blockchain} onDone={onDone} onBusy={onBusy} onHolding={onHolding} evm={evm} />
  );
}

// Reads the lazy component when it renders, as WalletFlowSlot.
function SwapPageSlot(actions: WalletSwapActions): JSX.Element {
  const { SwapPage } = flows;
  return <SwapPage {...actions} />;
}

// The swap page of the wallet: a failed load of its code stays in the wallet's page, with Try again.
export function WalletSwap(actions: WalletSwapActions): JSX.Element {
  const glass = useContext(GlassDesignContext);
  return (
    <TradeCodeBoundary failure={(retry) => <TradeCodeFailure retry={retry} />}>
      <Suspense fallback={glass ? <TradeCodePending /> : <StyledLoadingSpinner size={SpinnerSize.LG} />}>
        <SwapPageSlot {...actions} />
      </Suspense>
    </TradeCodeBoundary>
  );
}

export function WalletTrade({
  kind,
  blockchain,
  onDone,
  onBusy,
  onHolding,
  evm,
}: {
  kind: WalletTradeKind;
  // The DFX chain name the wallet names for its network.
  blockchain: string;
  onDone: () => void;
  onBusy: (busy: boolean) => void;
  // The wallet's own bank purchase holds a transfer (WalletTradeActions of passkey-desk.tsx).
  onHolding: (holding: boolean) => void;
  // The wallet's EVM side. Only the wallet's own flows take it: the app's forms below stay with the wallet's Bitcoin.
  evm?: WalletTradeEvm;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const wallet: WalletTradeMode = { blockchain: blockchain as Blockchain, onDone, onBusy };
  const sale = kind === 'sell';
  // The wallet's own flow: a failed load of its code stays in the wallet's page, with Try again.
  if (sale ? walletSellFlowOn() : walletBuyFlowOn()) {
    return (
      <TradeCodeBoundary failure={(retry) => <TradeCodeFailure retry={retry} />}>
        <Suspense fallback={glass ? <TradeCodePending /> : <StyledLoadingSpinner size={SpinnerSize.LG} />}>
          <WalletFlowSlot
            sale={sale}
            blockchain={wallet.blockchain}
            onDone={onDone}
            onBusy={onBusy}
            onHolding={onHolding}
            evm={evm}
          />
        </Suspense>
      </TradeCodeBoundary>
    );
  }
  return (
    <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
      {sale ? <SellScreen wallet={wallet} /> : <BuyScreen wallet={wallet} />}
    </Suspense>
  );
}
