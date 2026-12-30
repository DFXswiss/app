import { TransactionError } from '@dfx.swiss/react';
import { SWAP_ADDRESS_TAKEN } from '../wallet/passkey-swap-support';
import { depositOf, isOrderExpired } from './wallet-swap-deposit';
import type { SwapOrder, SwapPair, SwapRequest } from './wallet-swap-types';

// What stands before the swap and the wallet's own verification page (/wallet/kyc) can lift.
export type SwapVerification = 'kyc' | 'userData' | 'video' | 'recommendation' | 'taxResidence' | 'email';

// Why there is no order, where trying again helps (`fault`).
export type SwapFault = 'unreachable' | 'paused' | 'invalid' | 'mismatch';

export type SwapQuoteState =
  // No amount to quote yet, or one above the balance.
  | { kind: 'idle' }
  | { kind: 'loading' }
  // An order that passed every check: only this one can be reviewed and paid.
  | { kind: 'quote'; order: SwapOrder }
  // The amount is outside the limits the order names.
  | { kind: 'amount'; bound: 'low' | 'high'; limit: number }
  | { kind: 'verification'; needs: SwapVerification }
  // The trading limit of the account.
  | { kind: 'limit' }
  // A restriction nothing on this page lifts.
  | { kind: 'restricted' }
  // The wallet's Spark address belongs to another DFX account, so DFX cannot pay out to it for this one.
  | { kind: 'otherAccount' }
  // The DFX login was refused: the wallet signs in again.
  | { kind: 'signedOut' }
  | { kind: 'fault'; fault: SwapFault };

// The codes of the DFX API, by the code alone (CONTRIBUTING.md, "The app holds no authority"). Those the SDK's
// TransactionError does not know stand as text. A code in neither list is an offer that is not available, never shown.
const VERIFICATIONS: Readonly<Record<string, SwapVerification>> = {
  [TransactionError.KYC_REQUIRED]: 'kyc',
  [TransactionError.TRADING_NOT_ALLOWED]: 'kyc',
  [TransactionError.KYC_DATA_REQUIRED]: 'userData',
  [TransactionError.NAME_REQUIRED]: 'userData',
  [TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING]: 'video',
  [TransactionError.VIDEO_IDENT_REQUIRED]: 'video',
  [TransactionError.RECOMMENDATION_REQUIRED]: 'recommendation',
  [TransactionError.TAX_RESIDENCE_REQUIRED]: 'taxResidence',
  [TransactionError.EMAIL_REQUIRED]: 'email',
  PrimaryEmailRequired: 'email',
  PrimaryEmailNotConfirmed: 'email',
};
const RESTRICTIONS: readonly string[] = [
  TransactionError.NATIONALITY_NOT_ALLOWED,
  TransactionError.PAYMENT_METHOD_NOT_ALLOWED,
  'CountryNotAllowed',
];

// The order is for exactly these two assets.
export function isOrderOf(order: SwapOrder, { source, target }: SwapPair): boolean {
  return order.sourceAsset?.id === source.dfxAssetId && order.targetAsset?.id === target.dfxAssetId;
}

// What the DFX API's answer means for exactly this request. The reasons of the API come first, then the wallet's own
// checks: an answer that fails one of them is never offered.
export function judgeSwapOrder(order: SwapOrder, request: SwapRequest, now: number): SwapQuoteState {
  const { error } = order;
  if (error === TransactionError.AMOUNT_TOO_LOW) return { kind: 'amount', bound: 'low', limit: order.minVolume };
  if (error === TransactionError.AMOUNT_TOO_HIGH) return { kind: 'amount', bound: 'high', limit: order.maxVolume };
  if (error === TransactionError.LIMIT_EXCEEDED) return { kind: 'limit' };
  if (error && Object.prototype.hasOwnProperty.call(VERIFICATIONS, error)) {
    return { kind: 'verification', needs: VERIFICATIONS[error] };
  }
  if (error && RESTRICTIONS.includes(error)) return { kind: 'restricted' };
  if (error || !order.isValid) return { kind: 'fault', fault: 'invalid' };

  if (order.amount !== request.amount || !isOrderOf(order, request)) return { kind: 'fault', fault: 'mismatch' };
  if (order.amount < order.minVolume) return { kind: 'amount', bound: 'low', limit: order.minVolume };
  if (order.amount > order.maxVolume) return { kind: 'amount', bound: 'high', limit: order.maxVolume };
  const complete =
    order.estimatedAmount > 0 && order.exchangeRate > 0 && depositOf(order, request.payment) !== undefined;
  if (!complete || isOrderExpired(order, now)) return { kind: 'fault', fault: 'invalid' };
  return { kind: 'quote', order };
}

const PAUSED = 'TRANSACTIONS_PAUSED';

// What a refused order request means, by status and code: 401 the login, 403 an account that may not trade, 503 with its
// code a paused swap. No status (0 in the SDK) is a network without an answer. Every other refusal is an offer that is
// not available: the API's sentence is not shown, it speaks to integrators.
export function swapRequestFailure(error: { statusCode?: number; code?: string }): SwapQuoteState {
  const { statusCode, code } = error;
  if (statusCode === 401) return { kind: 'signedOut' };
  if (statusCode === 403) return { kind: 'restricted' };
  if (code === SWAP_ADDRESS_TAKEN) return { kind: 'otherAccount' };
  if (code === PAUSED) return { kind: 'fault', fault: 'paused' };
  if (!statusCode || statusCode >= 500) return { kind: 'fault', fault: 'unreachable' };
  return { kind: 'fault', fault: 'invalid' };
}
