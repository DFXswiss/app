import { Blockchain } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { lazy, Suspense, useEffect, type JSX } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { walletBuyFlowOn } from '../../config/feature-flags';
import type { WalletTradeFrame } from './wallet/passkey-desk';
import { walletSellFlowOn } from './wallet/passkey-sell-switch';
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
const WalletBuyFlow = lazy(() => walletBuyFlowCode.load());
// The frame of its sign-in states (walletTradeFrame below), from the same module and so the same request: the wallet
// asks for neither the frame's code nor its style sheet (wallet-trade-kit) while the flow is off.
const BuySignInFrame = lazy(() => walletBuyFlowCode.load().then((code) => ({ default: code.TradeSignInFrame })));
// The wallet's own two-step bank sale (switch walletSellFlow), with the loader of its code for the page and its
// preload, as the purchase.
export const walletSellFlowCode = { load: () => import('./wallet-sell/wallet-sell-flow') };
const WalletSellFlow = lazy(() => walletSellFlowCode.load());
// The frame of its sign-in states, from the sale's own module the same way.
const SellSignInFrame = lazy(() => walletSellFlowCode.load().then((code) => ({ default: code.TradeSignInFrame })));

// Loads the code of the wallet's own bank purchase as soon as /wallet/buy with it is the page, alongside the desk's
// requests instead of after them (REVIEW.md, "Every page and every API call within 100 ms": no page requests its code
// after its data). The page itself takes the same module when it renders.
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
// switch walletSellFlow; the page itself exists only with walletTradePages).
export function walletTradeFits(page: string): boolean {
  return (page === 'buy' && walletBuyFlowOn()) || (page === 'sell' && walletSellFlowOn());
}

// The frame of the sign-in states of a trade page (waiting, failed, locked; WalletTradeFrameSlot of passkey-desk.tsx).
// The fitted bank purchase (walletTradeFits) fills the screen and never scrolls (passkey-fit-main), so its sign-in
// states stand in the FitScreen of the buy: the content on top as before, Try again pinned as the main button at the
// bottom. Any other page keeps the states as the wallet shows them (undefined).
// The frame is part of the code of the page's own flow (BuySignInFrame and SellSignInFrame above), which
// WalletBuyPreload requests as soon as /wallet/buy or /wallet/sell is the page, so it is there before a state shows as
// a rule. Until it is, the page shows nothing in the frame's place (the fitted page keeps its size by itself,
// main.passkey-fit-main of wallet-transfer.css): a state never shows without its frame first, and nothing moves when
// the frame arrives.
export function walletTradeFrame(page: WalletTradeKind | 'referral', frame: WalletTradeFrame): JSX.Element | undefined {
  if (!walletTradeFits(page)) return undefined;
  const SignInFrame = page === 'sell' ? SellSignInFrame : BuySignInFrame;
  return (
    <Suspense fallback={null}>
      <SignInFrame {...frame} />
    </Suspense>
  );
}

export function WalletTrade({
  kind,
  blockchain,
  onDone,
  onBusy,
  onHolding,
}: {
  kind: WalletTradeKind;
  // The DFX chain name the wallet names for its network.
  blockchain: string;
  onDone: () => void;
  onBusy: (busy: boolean) => void;
  // The wallet's own bank purchase holds a transfer (WalletTradeActions of passkey-desk.tsx).
  onHolding: (holding: boolean) => void;
}): JSX.Element {
  const wallet: WalletTradeMode = { blockchain: blockchain as Blockchain, onDone, onBusy };
  return (
    <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
      {kind === 'sell' ? (
        walletSellFlowOn() ? (
          <WalletSellFlow blockchain={wallet.blockchain} onDone={onDone} onBusy={onBusy} />
        ) : (
          <SellScreen wallet={wallet} />
        )
      ) : walletBuyFlowOn() ? (
        <WalletBuyFlow blockchain={wallet.blockchain} onDone={onDone} onBusy={onBusy} onHolding={onHolding} />
      ) : (
        <BuyScreen wallet={wallet} />
      )}
    </Suspense>
  );
}
