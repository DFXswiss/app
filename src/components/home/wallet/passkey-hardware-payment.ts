import { DEVICE_ERROR_TEXT, DeviceTransportError, deviceError } from '../../../hardware/device-transport';
import { errorCode, type HardwareWalletEntry } from './passkey-hardware-api';
import { withPrepareFiat } from './passkey-fiat-value';
import { PAYMENT_RECORD_GONE, PAYMENT_RECORD_UNAVAILABLE } from './passkey-hardware-kept';
import { sendAmount } from './passkey-payment';
import { sendReview } from './passkey-send-review';
import { keptOutcome, openOutcome, prepareEnded, retryKeptPayment, type KeptSubmitFailure } from './passkey-submit';
import type { SendInput, SendResult, SendReview } from './passkey-transfer';
import type { DeviceSend, PreparedBitcoinAccountSend } from './wallet-client';

// One payment of a device account (one BitBox02), on the send wallet-client.ts builds for it: prepare, check, review,
// confirmation of the payment, signature on the device and submit all run in the package's BitcoinSend.

/** The payment is signed, and its confirmation has to be given once more. `reason` is the wallet's sentence for it. */
export type ConfirmAgain = (reason: unknown) => Promise<boolean>;

interface SignedPayment {
  prepared: PreparedBitcoinAccountSend;
  signed: Parameters<DeviceSend['sender']['confirmAndSubmit']>[1];
  cause: unknown;
}

type KeptPaymentFailure = KeptSubmitFailure<PreparedBitcoinAccountSend, SignedPayment['signed']>;

function coded(code: string): Error {
  return Object.assign(new Error(code), { code });
}

// The answer of the visitor, or the end of the send while it waits for one: with the signed payment in this tab only, a
// lock drops it at once.
function whileOpen<T>(send: DeviceSend, answer: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const refuse = () => reject(coded('sign-check-refused'));
    if (send.ended.aborted) return refuse();
    send.ended.addEventListener('abort', refuse, { once: true });
    answer.then(resolve, reject).finally(() => send.ended.removeEventListener('abort', refuse));
  });
}

// An error of the device, or of its connection that is gone, reads as the device errors of the page do; every other
// error keeps its code.
function paymentError(error: unknown): unknown {
  return error instanceof DeviceTransportError || errorCode(error)?.startsWith('hardware-')
    ? new Error(DEVICE_ERROR_TEXT[deviceError(error).code])
    : error;
}

/**
 * Sends `input` from the coins of `wallet`, which must come from a fresh wallet list: the package takes the change only
 * at an address that list names as unused. A confirmation that is declined or fails after the device has signed releases
 * nothing: `confirmAgain` decides whether it is asked again, else the payment is released. A payment that wallet-api
 * ended (`prepareEnded`) is over: no confirmation can send it any more, so none is asked, the send ends with that reason
 * and the send panel prepares the payment again.
 */
export async function sendFromDevice(
  send: DeviceSend,
  wallet: HardwareWalletEntry,
  input: SendInput,
  confirm: (review: SendReview) => Promise<boolean>,
  confirmAgain: ConfirmAgain,
  fiat: boolean,
): Promise<SendResult> {
  const { sender } = send;
  const params = {
    wallet,
    destination: input.destination,
    amount: sendAmount(input.amount),
    // As every send of the wallet: the balance shown counts unconfirmed outputs, so they are spendable too.
    includeUnconfirmed: true,
    ...(typeof input.feeRate !== 'object'
      ? { feeRate: input.feeRate }
      : { feeRateSatPerVb: 'custom' in input.feeRate ? input.feeRate.custom : input.feeRate.ultra }),
  };
  try {
    return await sender.send(params, (prepared: PreparedBitcoinAccountSend) => {
      // The package accepts change only at an unused change address of the account; the review names it by that mark.
      const change = prepared.summary.outputs.find((output) => output.change)?.address ?? '';
      const review = sendReview(prepared, { ...input, changeAddress: change });
      return confirm(fiat ? withPrepareFiat(review, prepared.prepare) : review);
    });
  } catch (error) {
    let failure: unknown = error;
    while (errorCode(failure) === 'confirmation-failed') {
      const { prepared, signed, cause } = failure as SignedPayment;
      if (prepareEnded(cause)) throw cause;
      if (!(await whileOpen(send, confirmAgain(cause)))) {
        // Released at once where wallet-api answers, else with the next prepare of the account.
        await sender.cancel(prepared.prepare.prepareId).catch(() => undefined);
        throw coded('send-cancelled');
      }
      try {
        return await sender.confirmAndSubmit(prepared, signed);
      } catch (next) {
        failure = next;
      }
    }
    throw openOutcome(paymentError(failure));
  }
}

/**
 * Try again of a payment whose submit failed: the same signed payment on the same send, never a new one. As in
 * `sendFromDevice`, a refusal of the network leaves the outcome open (`openOutcome`). A payment that may have been sent is
 * submitted only while the device keeps it (`claimPayment`). Once its record is gone, another tab saw its end or may have
 * sent the next payment: wallet-api is asked for its outcome then, which also ends one that was never sent. While the
 * device cannot tell, nothing is submitted and the payment stays as it was.
 */
export async function resubmitFromDevice(send: DeviceSend, failure: unknown): Promise<SendResult> {
  const kept = failure as KeptPaymentFailure;
  try {
    return await retryKeptPayment(send.sender, kept).catch((error: unknown) => {
      if (errorCode(error) === PAYMENT_RECORD_GONE) return keptOutcome(send.sender, kept);
      throw errorCode(error) === PAYMENT_RECORD_UNAVAILABLE ? failure : error;
    });
  } catch (error) {
    throw openOutcome(error);
  }
}

/**
 * The outcome of a signed payment that may have been sent (`failure`), without a submit and without the device. wallet-api
 * ends a payment it never received. An outcome it does not say, or that a block can still turn, rejects as unknown.
 */
export async function outcomeFromDevice(send: DeviceSend, failure: unknown): Promise<SendResult> {
  try {
    return await keptOutcome(send.sender, failure as KeptPaymentFailure);
  } catch (error) {
    throw openOutcome(error);
  }
}
