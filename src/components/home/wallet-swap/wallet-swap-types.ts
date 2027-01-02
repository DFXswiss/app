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
  // An answer to a submit of this payment was lost once: wallet-api may have queued it then, whatever it answers later.
  lost?: boolean;
  // The txid of the signed payment, once wallet-api takes no further submit of it after a lost answer: the payment is
  // no longer submitted but followed under this txid until wallet-api names its end (`followed` below).
  follow?: string;
  // wallet-api's id of the prepared payment, on a payment found again in wallet-api's list after a reload
  // (restoreBitcoinSwap of wallet-swap-bitcoin.ts): it has no `failure` any more, and wallet-api is asked for its
  // outcome under this id.
  prepareId?: string;
}

export type SwapPayResult =
  | { kind: 'sent'; paymentId: string }
  | { kind: 'kept'; kept: KeptSwap }
  // A signed payment whose answer was lost and which wallet-api takes no second time: it may have reached DFX. It
  // stays kept and is followed by its own txid; its order is never paid a second time while its end is not known.
  | { kind: 'followed'; kept: KeptSwap & { follow: string } }
  // The offer ran out before the signature: nothing was signed.
  | { kind: 'expired' }
  // The person closed the confirmation: nothing was signed.
  | { kind: 'cancelled' }
  // Nothing was sent; `text` is an English text of `screens/home`.
  | { kind: 'failed'; text: string };

// `notSent`: wallet-api's word that the payment ended without paying DFX (cancelled, or never received by wallet-api at all).
// `unknown`: wallet-api names a state that does not say whether DFX is paid: replaced while its cancellation still waits
// for its block, or `rejected` or `failed`, which can still be confirmed (sentNotFinal of passkey-submit.ts).
export type SwapPaymentStatus = 'sent' | 'confirmed' | 'notSent' | 'unknown';

// What the page needs from outside. The page decides nothing about keys: `pay` prepares, checks on the device
// (checkBeforeSigning of wallet-swap-deposit.ts) and signs.
export interface SwapClient {
  // What the wallet can spend of its Bitcoin, in BTC; undefined while no wallet is open. A read wallet-api did not
  // answer rejects.
  balance(): Promise<number | undefined>;
  // Every call creates an order at DFX.
  order(request: SwapRequest): Promise<SwapOrder>;
  // `pay` and `resubmit` answer every outcome they know, also a refusal; a rejection means that the outcome is unknown.
  pay(pair: SwapPair, order: SwapOrder): Promise<SwapPayResult>;
  // The kept payment of the open wallet, so that a return to the page shows it again.
  kept(): KeptSwap | undefined;
  // A payment of a swap on its way that this tab does not know (it was loaded again), found in wallet-api's list and
  // kept from then on; undefined when there is none. A read wallet-api did not answer rejects.
  restore(pairs: readonly SwapPair[]): Promise<KeptSwap | undefined>;
  resubmit(kept: KeptSwap): Promise<SwapPayResult>;
  // wallet-api's word about a kept payment that waits to be submitted again: `sent` once wallet-api has it on its way
  // or in a block, `failed` once it ended unpaid; undefined while wallet-api names no end of it (it stays kept). A read
  // wallet-api did not answer rejects.
  keptOutcome(kept: KeptSwap): Promise<SwapPayResult | undefined>;
  // wallet-api's state of the payment to DFX; undefined when it gives no answer.
  paymentStatus(pair: SwapPair, paymentId: string): Promise<SwapPaymentStatus | undefined>;
}

// A balance of the open wallet, in BTC, while it is read.
export interface SwapBalance {
  value?: number;
  loading: boolean;
}
