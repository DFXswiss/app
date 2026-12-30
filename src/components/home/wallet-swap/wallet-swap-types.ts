import type { Fees } from '@dfx.swiss/react';

// The swap of the passkey wallet through DFX (/wallet/swap, wallet-api feature `dfxSwap`). The page knows its data only
// through these types and the injected SwapClient: which asset pairs exist, balances and the state of the payment come
// from wallet-api, the order from the DFX API.

// How the DFX API names an asset in an order: its blockchain, and the token's contract where it is no native coin.
export interface SwapAssetReference {
  blockchain: string;
  chainId?: string | null;
}

export interface SwapAsset {
  // `<network id>:<symbol>` of wallet-api's asset registry, as in the wallet's history.
  id: string;
  symbol: string;
  // The network a person reads ("Bitcoin", "Lightning"): two assets of a pair can have the same symbol.
  network: string;
  decimals: number;
  dfx: SwapAssetReference;
}

export interface SwapPair {
  source: SwapAsset;
  target: SwapAsset;
}

// What an order is asked for: always the exact amount given, never the amount received.
export interface SwapRequest {
  source: SwapAsset;
  target: SwapAsset;
  amount: number;
}

// The part of the DFX API's swap answer the wallet uses. `error` is a text: the API names more codes than the SDK's
// TransactionError.
export interface SwapOrder {
  id: number;
  sourceAsset: SwapAssetReference;
  targetAsset: SwapAssetReference;
  amount: number;
  estimatedAmount: number;
  // The base rate: source per unit of the target, without fees.
  exchangeRate: number;
  // In the source asset, as `amount`, `minVolume` and `maxVolume`.
  fees: Fees;
  minVolume: number;
  maxVolume: number;
  isValid: boolean;
  error?: string;
  depositAddress?: string;
  // The invoice of exactly `amount` for a Lightning source.
  paymentRequest?: string;
  expiryDate?: string | Date;
}

// Where the wallet pays an order, on the wallet's own payment ways.
export type SwapDepositMethod = 'bitcoin' | 'lightning';

export interface SwapDeposit {
  method: SwapDepositMethod;
  // The Bitcoin address or the Lightning invoice.
  destination: string;
  sats: number;
}

// A signed payment whose submit failed: only this payment is submitted again, never a new one for the order.
export interface KeptSwap {
  pair: SwapPair;
  order: SwapOrder;
  // Why the submit failed, an English text of `screens/home`.
  text: string;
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
// (payCheckedDeposit of wallet-swap-deposit.ts) and signs.
export interface SwapClient {
  // What the wallet can spend of the asset, in its unit; undefined when wallet-api gives no answer.
  balance(asset: SwapAsset): Promise<number | undefined>;
  // Every call creates an order at DFX.
  order(request: SwapRequest): Promise<SwapOrder>;
  // `pay` and `resubmit` answer every outcome they know, also a refusal; a rejection means that the outcome is unknown.
  pay(pair: SwapPair, order: SwapOrder): Promise<SwapPayResult>;
  // The kept payment of the open wallet, so that a return to the page shows it again.
  kept(): KeptSwap | undefined;
  resubmit(kept: KeptSwap): Promise<SwapPayResult>;
  // wallet-api's state of the payment to DFX; undefined when it gives no answer.
  paymentStatus(paymentId: string): Promise<SwapPaymentStatus | undefined>;
}
