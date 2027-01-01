import BigNumber from 'bignumber.js';
import { useMemo, useRef, type JSX } from 'react';
import type { WalletSwapActions } from '../wallet/passkey-desk';
import { getOpenPasskey, keptSwapPayment } from '../wallet/passkey-session';
import { usePasskeySpark } from '../wallet/passkey-spark';
import { loadPasskeySpendable } from '../wallet/passkey-spendable';
import { bitcoinSwapStatus, payBitcoinSwap, resubmitBitcoinSwap } from './wallet-swap-bitcoin';
import WalletSwapFlow from './wallet-swap-flow';
import { useSparkSwapPayment } from './wallet-swap-spark.hook';
import type { KeptSwap, SwapClient } from './wallet-swap-types';

// The frame of the page's DFX sign-in states comes with this code (walletTradeFrame of wallet-trade.tsx).
export { TradeSignInFrame } from '../wallet-trade-kit/sign-in-frame';

const btc = (sats: number): number => new BigNumber(sats).shiftedBy(-8).toNumber();

// /wallet/swap with what it runs on: the order over the wallet's DFX sign-in (handed in by the desk), balances,
// payments and their state from wallet-api, the signature on this device.
export default function WalletSwapPage({ pairs, order, onDone, onBusy, onVerify }: WalletSwapActions): JSX.Element {
  const spark = usePasskeySpark();
  const payment = useSparkSwapPayment(spark);
  // The client keeps its identity (the page asks for a new order when it changes) and reads the newest functions.
  const latest = useRef({ order, payment });
  latest.current = { order, payment };

  const client = useMemo<SwapClient>(
    () => ({
      balance: async () => {
        const spendable = await loadPasskeySpendable();
        return spendable && btc(spendable.sats);
      },
      order: ({ source, target, amount, login }) =>
        latest.current.order({ sourceAssetId: source.dfxAssetId, targetAssetId: target.dfxAssetId, amount, login }),
      pay: (pair, swapOrder) =>
        pair.payment === 'bitcoin' ? payBitcoinSwap(pair, swapOrder) : latest.current.payment.pay(pair, swapOrder),
      kept: () => keptSwapPayment(getOpenPasskey()) as KeptSwap | undefined,
      resubmit: resubmitBitcoinSwap,
      // A Lightning or Spark payment may still be on its way when the wallet's send ends (`pending`), and wallet-api can
      // refuse it later: the Spark session reads its sends again and from then on holds wallet-api's request for this
      // send open, which answers as soon as its status changes (wallet-api sends no live event for a Spark send). What
      // either says also reaches the page by itself, with the render it causes (`lightningStatus` below).
      paymentStatus: async (pair, paymentId) => {
        if (pair.payment === 'bitcoin') return bitcoinSwapStatus(paymentId);
        await latest.current.payment.follow(paymentId);
        return latest.current.payment.status(paymentId);
      },
    }),
    [],
  );

  const sats = spark?.status === 'open' ? spark.wallet.balance.sats : null;
  return (
    <WalletSwapFlow
      pairs={pairs}
      client={client}
      lightning={{
        value: sats === null ? undefined : btc(sats),
        loading: sats === null && spark?.status !== 'unavailable',
      }}
      confirmation={payment.confirmation}
      lightningStatus={payment.status}
      onDone={onDone}
      onBusy={onBusy}
      onVerify={onVerify}
    />
  );
}
