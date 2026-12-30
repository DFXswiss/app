import { PASSKEY_ERROR_NOT_SENT, PASSKEY_ERROR_PAYMENT_MISMATCH, passkeyErrorCode } from '../wallet/passkey-error-text';
import { passkeyDismissed } from '../wallet/passkey-host';
import { resubmitSellPayment, sendPasskeyPayment } from '../wallet/passkey-payment';
import { dropKeptSwapPayment, getOpenPasskey, keepSwapPayment, type OpenPasskey } from '../wallet/passkey-session';
import { loadPasskeyPaymentStatus } from '../wallet/passkey-spendable';
import { paymentCause, paymentFailure, submitFailureCode } from '../wallet/passkey-submit';
import { swapMark } from '../wallet/passkey-swap-support';
import { createWalletApi } from '../wallet/wallet-client';
import { checkBeforeSigning, depositOf, isOrderExpired, SwapOrderExpiredError } from './wallet-swap-deposit';
import type { KeptSwap, SwapOrder, SwapPair, SwapPaymentStatus, SwapPayResult } from './wallet-swap-types';

// The payment of a swap from the wallet's Bitcoin, on the payment way of the wallet's sale (passkey-payment.ts):
// wallet-api prepares and submits, the device checks and signs. The deposit is a payment like any other for wallet-api;
// the swap's entry of the history comes from wallet-api's merged history.

const MISMATCH: SwapPayResult = { kind: 'failed', text: PASSKEY_ERROR_PAYMENT_MISMATCH };

// The person closed the passkey prompt or the password sheet: nothing was signed.
const DECLINED_CODES: readonly string[] = ['confirmation-cancelled', 'passkey-declined'];
function declined(error: unknown): boolean {
  return passkeyDismissed(error) || DECLINED_CODES.includes(passkeyErrorCode(error) ?? '');
}

// A signed payment whose submit failed: kept while wallet-api allows it again (or its outcome is not known), else over.
function submitFailed(session: OpenPasskey | undefined, swap: Omit<KeptSwap, 'text' | 'failure'>, error: unknown) {
  const { text, retry } = paymentFailure(error);
  if (retry && session) {
    const kept: KeptSwap = { ...swap, text, failure: error };
    keepSwapPayment(session, kept);
    return { kind: 'kept', kept } as const;
  }
  dropKeptSwapPayment(session);
  return { kind: 'failed', text } as const;
}

export async function payBitcoinSwap(pair: SwapPair, order: SwapOrder): Promise<SwapPayResult> {
  const deposit = depositOf(order, 'bitcoin');
  if (!deposit) return MISMATCH;
  if (isOrderExpired(order, Date.now())) return { kind: 'expired' };
  const session = getOpenPasskey();
  // The device's own refusal, kept beside the error of the payment, which may reach this page wrapped by the package.
  let refusal: SwapPayResult | undefined;
  try {
    const paymentId = await sendPasskeyPayment(
      deposit.destination,
      order.amount,
      (blockchain) => createWalletApi().bitcoinFees(blockchain, session?.token),
      undefined,
      (read) => {
        try {
          checkBeforeSigning(order, {
            method: 'bitcoin',
            destination: read.destination,
            sats: Number(read.amount),
          });
        } catch (error) {
          refusal = error instanceof SwapOrderExpiredError ? { kind: 'expired' } : MISMATCH;
          throw error;
        }
      },
      swapMark(pair, order),
    );
    return { kind: 'sent', paymentId };
  } catch (error) {
    if (refusal) return refusal;
    if (submitFailureCode(error)) return submitFailed(session, { pair, order }, error);
    if (declined(error)) return { kind: 'cancelled' };
    // Every other failure happened before the signature: nothing was sent (BitcoinSend's contract).
    return { kind: 'failed', text: paymentCause(error) ?? PASSKEY_ERROR_NOT_SENT };
  }
}

// Submits exactly the kept signed payment again, never a new one. Without an answer about it (another payment holds the
// wallet, the wallet closed) it stays kept.
export async function resubmitBitcoinSwap(kept: KeptSwap): Promise<SwapPayResult> {
  const session = getOpenPasskey();
  try {
    const paymentId = await resubmitSellPayment(kept.failure);
    dropKeptSwapPayment(session);
    return { kind: 'sent', paymentId };
  } catch (error) {
    if (!submitFailureCode(error)) return { kind: 'kept', kept };
    return submitFailed(session, { pair: kept.pair, order: kept.order }, error);
  }
}

// wallet-api's state of the payment to DFX, for the result page.
export async function bitcoinSwapStatus(paymentId: string): Promise<SwapPaymentStatus | undefined> {
  const status = await loadPasskeyPaymentStatus(paymentId);
  if (status === undefined) return undefined;
  if (status === 'confirmed') return 'confirmed';
  // Refused by the network, not sent, or cancelled.
  return status === 'rejected' || status === 'failed' || status === 'replaced' ? 'notSent' : 'sent';
}
