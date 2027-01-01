import BigNumber from 'bignumber.js';
import { useMemo, useRef, type JSX } from 'react';
import type { WalletSwapActions } from '../wallet/passkey-desk';
import { readPasskeySpendable } from '../wallet/passkey-spendable';
import {
  bitcoinKeptOutcome,
  bitcoinSwapStatus,
  payBitcoinSwap,
  restoreBitcoinSwap,
  resubmitBitcoinSwap,
} from './wallet-swap-bitcoin';
import WalletSwapFlow from './wallet-swap-flow';
import { heldSwapPayment } from './wallet-swap-guard';
import type { SwapClient } from './wallet-swap-types';

// The frame of the page's DFX sign-in states comes with this code (walletTradeFrame of wallet-trade.tsx).
export { TradeSignInFrame } from '../wallet-trade-kit/sign-in-frame';

const btc = (sats: number): number => new BigNumber(sats).shiftedBy(-8).toNumber();

// /wallet/swap with what it runs on: the order over the wallet's DFX sign-in (handed in by the desk), the balance, the
// payment and its state from wallet-api, the signature on this device. Every pair is paid from the wallet's Bitcoin
// (swapPairs of passkey-swap.ts).
export default function WalletSwapPage({ pairs, order, onDone, onBusy, onVerify }: WalletSwapActions): JSX.Element {
  // The client keeps its identity (the page asks for a new order when it changes) and reads the newest function.
  const latest = useRef(order);
  latest.current = order;

  const client = useMemo<SwapClient>(
    () => ({
      // A read wallet-api did not answer rejects, and the page repeats it (useWalletSwapQuote).
      balance: async () => {
        const spendable = await readPasskeySpendable();
        return spendable && btc(spendable.sats);
      },
      order: ({ source, target, amount, login }) =>
        latest.current({ sourceAssetId: source.dfxAssetId, targetAssetId: target.dfxAssetId, amount, login }),
      pay: payBitcoinSwap,
      kept: () => heldSwapPayment(),
      restore: restoreBitcoinSwap,
      resubmit: resubmitBitcoinSwap,
      keptOutcome: bitcoinKeptOutcome,
      paymentStatus: (_pair, paymentId) => bitcoinSwapStatus(paymentId),
    }),
    [],
  );

  return <WalletSwapFlow pairs={pairs} client={client} onDone={onDone} onBusy={onBusy} onVerify={onVerify} />;
}
