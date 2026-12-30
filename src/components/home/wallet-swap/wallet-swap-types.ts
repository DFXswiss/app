import type { SwapOrder, SwapPair, SwapPayment } from '../wallet/passkey-swap';

// The swap of the passkey wallet through DFX (/wallet/swap, wallet-api feature `dfxSwap`). The page knows its data only
// through these types and the injected SwapClient: which asset pairs exist, balances and the state of the payment come
// from wallet-api, the order from the DFX API.
export type { SwapAsset, SwapOrder, SwapPair, SwapPayment } from '../wallet/passkey-swap';

export interface SwapRequest extends SwapPair {
  amount: number;
}

export interface SwapDeposit {
  method: SwapPayment;
  // The Bitcoin address, the Lightning invoice or the Spark address.
  destination: string;
  sats: number;
}

// A signed payment whose submit failed: only this payment is submitted again, never a new one for the order.
export interface KeptSwap {
  pair: SwapPair;
  order: SwapOrder;
  // Why the submit failed, an English text of `screens/home`.
  text: string;
  // The failure with the signed payment, which the resubmit needs.
  failure: unknown;
}

export type SwapPayResult =
  | { kind: 'sent'; paymentId: string }
  | { kind: 'kept'; kept: KeptSwap }
  // The offer ran out before the signature: nothing was signed.
  | { kind: 'expired' }
  // The person closed the confirmation: nothing was signed.
  | { kind: 'cancelled' }
  // Nothing was sent; `text` is an English text of `screens/home`.
  | { kind: 'failed'; text: string };

export type SwapPaymentStatus = 'sent' | 'confirmed' | 'notSent';

// What the page needs from outside. The page decides nothing about keys: `pay` prepares, checks on the device
// (checkBeforeSigning of wallet-swap-deposit.ts) and signs.
export interface SwapClient {
  // What the wallet can spend of its Bitcoin, in BTC; undefined when wallet-api gives no answer.
  balance(): Promise<number | undefined>;
  // Every call creates an order at DFX.
  order(request: SwapRequest): Promise<SwapOrder>;
  // `pay` and `resubmit` answer every outcome they know, also a refusal; a rejection means that the outcome is unknown.
  pay(pair: SwapPair, order: SwapOrder): Promise<SwapPayResult>;
  // The kept payment of the open wallet, so that a return to the page shows it again.
  kept(): KeptSwap | undefined;
  resubmit(kept: KeptSwap): Promise<SwapPayResult>;
  // wallet-api's state of the payment to DFX; undefined when it gives no answer.
  paymentStatus(pair: SwapPair, paymentId: string): Promise<SwapPaymentStatus | undefined>;
}

// The Lightning balance of the open wallet, in BTC, as the Spark session of the wallet holds it.
export interface SwapLightningBalance {
  value?: number;
  loading: boolean;
}

// A prepared Lightning or Spark payment that waits for the person's yes: its fee is known only now and binding.
export interface SwapConfirmation {
  amountSats: number;
  feeSats: number;
  totalSats: number;
  // Sentences of `screens/home` the person reads before the yes; `values` fills their placeholders.
  notes: { text: string; values?: Record<string, number> }[];
  // Runs in the click itself: it opens the passkey prompt.
  onConfirm: () => void;
  onCancel: () => void;
}
