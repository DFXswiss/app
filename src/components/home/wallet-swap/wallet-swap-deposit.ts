import BigNumber from 'bignumber.js';
import { depositMethod } from './wallet-swap-pairs';
import type { SwapDeposit, SwapOrder } from './wallet-swap-types';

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

// The payment the order asks for, or undefined when it names none the wallet can make exactly: an unknown chain, no
// destination, or an amount that is no whole number of sats (it is never rounded).
export function depositOf(
  order: Pick<SwapOrder, 'sourceAsset' | 'amount' | 'depositAddress' | 'paymentRequest'>,
): SwapDeposit | undefined {
  const method = depositMethod(order.sourceAsset);
  if (!method) return undefined;
  const destination = method === 'bitcoin' ? order.depositAddress : order.paymentRequest;
  const sats = new BigNumber(order.amount).shiftedBy(8);
  if (!destination || !sats.isInteger() || !sats.isGreaterThan(0)) return undefined;
  return { method, destination, sats: sats.toNumber() };
}

// The device check: destination and amount of the prepared payment are exactly those of the order. `prepared` is what
// the device read from the payment itself (the output of the transaction, the amount inside the invoice), never a value
// copied from the order.
export function checkPreparedDeposit(prepared: SwapDeposit, deposit: SwapDeposit): void {
  if (prepared.method !== deposit.method) throw new SwapDepositMismatchError('method');
  if (prepared.destination !== deposit.destination) throw new SwapDepositMismatchError('destination');
  if (prepared.sats !== deposit.sats) throw new SwapDepositMismatchError('amount');
}

// One payment way of the wallet: `prepare` signs nothing and names what the device read, `send` signs and submits.
export interface DepositPayer<Prepared> {
  prepare(deposit: SwapDeposit): Promise<{ payment: Prepared; read: SwapDeposit }>;
  send(payment: Prepared): Promise<string>;
}

// Pays an order. The signature is reached on one way only: the order still runs, the payment is prepared, it is exactly
// the order's, and the order still runs after that.
export async function payCheckedDeposit<Prepared>(
  order: SwapOrder,
  payer: DepositPayer<Prepared>,
  now: () => number = Date.now,
): Promise<string> {
  const deposit = depositOf(order);
  if (!deposit) throw new SwapDepositMismatchError('destination');
  if (isOrderExpired(order, now())) throw new SwapOrderExpiredError();
  const { payment, read } = await payer.prepare(deposit);
  checkPreparedDeposit(read, deposit);
  if (isOrderExpired(order, now())) throw new SwapOrderExpiredError();
  return payer.send(payment);
}
