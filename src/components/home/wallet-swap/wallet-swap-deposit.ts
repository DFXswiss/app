import type { WalletPaymentSwap } from '@dfx.swiss/core';
import BigNumber from 'bignumber.js';
import type { SwapAsset, SwapDeposit, SwapOrder, SwapPair, SwapPayment } from './wallet-swap-types';

// The prepared payment is not the payment of the order: nothing was signed.
export class SwapDepositMismatchError extends Error {
  constructor(readonly field: 'method' | 'destination' | 'amount') {
    super(`The prepared payment differs from the order in its ${field}.`);
    this.name = 'SwapDepositMismatchError';
  }
}

// The order ran out before the signature: nothing was signed.
export class SwapOrderExpiredError extends Error {
  constructor() {
    super('The offer has expired.');
    this.name = 'SwapOrderExpiredError';
  }
}

// When the order runs out (Unix milliseconds), or undefined when it names no readable time.
export function orderExpiresAt({ expiryDate }: Pick<SwapOrder, 'expiryDate'>): number | undefined {
  if (expiryDate === undefined || expiryDate === null) return undefined;
  const time = new Date(expiryDate).getTime();
  return Number.isNaN(time) ? undefined : time;
}

// An order without a readable time counts as expired: it is never paid.
export function isOrderExpired(order: Pick<SwapOrder, 'expiryDate'>, now: number): boolean {
  const expiresAt = orderExpiresAt(order);
  return expiresAt === undefined || expiresAt <= now;
}

// An invoice or a Spark address is the same text in any letter case, with or without the scheme of a link; the device
// names it in small letters. A Bitcoin address is taken as it is.
export function depositDestination(method: SwapPayment, text: string): string {
  if (method === 'bitcoin') return text;
  return text
    .trim()
    .toLowerCase()
    .replace(/^lightning:/, '');
}

// The payment the order asks for, or undefined when it names none the wallet can make exactly: no destination, or an
// amount that is no whole number of sats (it is never rounded).
export function depositOf(
  order: Pick<SwapOrder, 'amount' | 'depositAddress' | 'paymentRequest'>,
  method: SwapPayment,
): SwapDeposit | undefined {
  const destination = method === 'lightning' ? order.paymentRequest : order.depositAddress;
  const sats = new BigNumber(order.amount).shiftedBy(8);
  if (!destination || !sats.isInteger() || !sats.isGreaterThan(0)) return undefined;
  return { method, destination: depositDestination(method, destination), sats: sats.toNumber() };
}

// wallet-api's id of an asset of the page, whose own id names the network too (swapPairs of passkey-swap.ts).
export const assetIdOf = ({ id }: SwapAsset): string => id.slice(0, id.lastIndexOf('@'));

// What the payment to DFX names of its order (`swap` of wallet-api's Bitcoin prepare and Spark send): with it the payment
// and what DFX pays out are one entry of the history. Undefined for an order without a public id: its payment is then one
// like any other.
export function paymentSwap({ target }: Pick<SwapPair, 'target'>, order: SwapOrder): WalletPaymentSwap | undefined {
  if (!order.uid) return undefined;
  return {
    orderUid: order.uid,
    targetAssetId: assetIdOf(target),
    targetAmount: new BigNumber(order.estimatedAmount).toFixed(),
  };
}

// The device check, called right before the signature: destination and amount of the prepared payment are exactly those
// of the order, and the order still runs. `prepared` is what the device read from the payment itself (the output of the
// transaction, the prepared Lightning payment), never a value copied from the order.
export function checkBeforeSigning(order: SwapOrder, prepared: SwapDeposit, now: number = Date.now()): void {
  const deposit = depositOf(order, prepared.method);
  if (!deposit) throw new SwapDepositMismatchError('method');
  if (prepared.destination !== deposit.destination) throw new SwapDepositMismatchError('destination');
  if (prepared.sats !== deposit.sats) throw new SwapDepositMismatchError('amount');
  if (isOrderExpired(order, now)) throw new SwapOrderExpiredError();
}
