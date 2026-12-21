import { Blockchain } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { lazy, Suspense, type JSX } from 'react';
import { FeatureFlags } from '../../config/feature-flags';
import type { WalletTradeFrame } from './wallet/passkey-desk';
import { FitScreen } from './wallet-trade-kit/fit-screen';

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
const WalletBuyFlow = lazy(() => import('./wallet-buy/wallet-buy-flow'));

// The frame of the sign-in states of a trade page (waiting, failed, locked; WalletTradeFrameSlot of passkey-desk.tsx).
// The wallet's own bank purchase (switch walletBuyFlow) fills the screen and never scrolls (passkey-fit-main), so its
// sign-in states stand in the FitScreen of the buy: the content on top as before, Try again pinned as the main button
// at the bottom. Any other page, or the switch off, keeps the states as the wallet shows them (undefined).
export function walletTradeFrame(page: WalletTradeKind | 'referral', frame: WalletTradeFrame): JSX.Element | undefined {
  if (page !== 'buy' || !FeatureFlags.walletBuyFlow) return undefined;
  const { content, action, testId } = frame;
  return (
    <FitScreen
      top
      testId={testId}
      main={content}
      actions={
        action ? (
          <button type="button" className="wtk-primary" disabled={action.disabled} onClick={action.onClick}>
            {action.label}
          </button>
        ) : null
      }
    />
  );
}

export function WalletTrade({
  kind,
  blockchain,
  onDone,
  onBusy,
}: {
  kind: WalletTradeKind;
  // The DFX chain name the wallet names for its network.
  blockchain: string;
  onDone: () => void;
  onBusy: (busy: boolean) => void;
}): JSX.Element {
  const wallet: WalletTradeMode = { blockchain: blockchain as Blockchain, onDone, onBusy };
  return (
    <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
      {kind === 'sell' ? (
        <SellScreen wallet={wallet} />
      ) : FeatureFlags.walletBuyFlow ? (
        <WalletBuyFlow blockchain={wallet.blockchain} onDone={onDone} onBusy={onBusy} />
      ) : (
        <BuyScreen wallet={wallet} />
      )}
    </Suspense>
  );
}
