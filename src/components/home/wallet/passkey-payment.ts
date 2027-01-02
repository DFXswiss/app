import type { WalletPaymentSwap } from '@dfx.swiss/core';
import {
  answeredReceiveIndex,
  bitcoinBlockchain,
  RECEIVE_PENDING,
  satsFromBtc,
  sendAddresses,
  type PasskeyBitcoinBlockchain,
} from './passkey-bitcoin';
import { holdWalletLock } from './passkey-guard';
import type { PasskeySale } from './passkey-sale';
import { checkPaymentFee } from './passkey-send-review';
import { getDeskSend, getOpenPasskey, reserveSellPayment, settleSellPayment } from './passkey-session';
import { loadPasskeyPayment } from './passkey-spendable';
import {
  checkedSubmit,
  endedNote,
  prepareEnded,
  preparedOutcome,
  type PreparedOutcome,
  retryKeptPayment,
  submitFailureCode,
} from './passkey-submit';
import type { SendFees, SendInput, SendReview } from './passkey-transfer';
import {
  createWalletClient,
  type BitcoinSendParams,
  type BitcoinSignCheck,
  type BitcoinSubmitFailure,
  type PreparedBitcoinSend,
} from './wallet-client';

export const PASSKEY_LOCKED = 'Open your DFX Web Wallet first.';
// While this tab's own payment request is in flight, a bank sale is refused with the sentence wallet-api answers for
// its 409 PaymentUnresolved: the same situation, in the same words.
export const PASSKEY_PAYMENT_IN_FLIGHT =
  'Another payment from your account is still being sent. Please wait until it is sent or has failed.';
// Submits the kept signed transaction of a failed payment again under its prepareId, as BitcoinSend documents
// for both codes; it never prepares a new payment. A new BitcoinSend does not know that an earlier attempt had an
// unknown outcome, so that is passed on (`outcomeUnknown`), as the contract asks when another instance resumes. The
// passkey confirmation of the payment (wallet-api transactionPasskeyConfirmation) goes with it as it was: the same
// signed payment needs no second ceremony, and wallet-api answers a payment it queued already without one.
export async function passkeyResubmit(failure: unknown): Promise<{ txid: string; alreadySubmitted?: boolean }> {
  const code = submitFailureCode(failure);
  const kept = failure as Partial<BitcoinSubmitFailure>;
  if (!code || !kept.prepared || !kept.signed) throw failure;
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  // Like a send, a resubmit runs to its end before a lock ends the session (passkey-guard.ts).
  const release = holdWalletLock();
  try {
    // After a refused confirmation that followed a lost answer, wallet-api is asked for the outcome first
    // (retryKeptPayment): the lost attempt may have been queued.
    // A refusal by the network is checked against the payment's row (checkedSubmit): it can still be confirmed.
    return await checkedSubmit(
      retryKeptPayment(createWalletClient().bitcoinSend(session, session.keys), failure as BitcoinSubmitFailure),
      loadPasskeyPayment,
    );
  } finally {
    release();
  }
}

// Try again after a sell payment failed with its signed transaction kept (a BitcoinSubmitError): the same signed
// transaction goes to wallet-api again (passkeyResubmit), never a new payment, while this resubmission holds the
// payment slot like sendPasskeyPayment, so no desk send or second payment runs beside it.
export async function resubmitSellPayment(failure: unknown): Promise<string> {
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  let held = false;
  // The work starts only after the reservation below decided; without the slot nothing is submitted.
  const operation = Promise.resolve().then(() => {
    if (!held) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
    return passkeyResubmit(failure);
  });
  held = reserveSellPayment(session, operation);
  try {
    const result = await operation;
    return result.txid;
  } finally {
    if (held) settleSellPayment(session, operation);
  }
}

export type LoadBitcoinFees = (blockchain: PasskeyBitcoinBlockchain) => Promise<SendFees>;

// A sell sends the quoted amount to the DFX deposit address from the passkey wallet.
// wallet-api prepares the payment; before confirm() runs, the SDK checks that the PSBT pays exactly
// the requested amount to the deposit address and the rest to the own change address. That check
// does not bound the fee (inputs minus outputs), and the sell screen shows none. So confirm()
// computes the same review as the desk send and refuses it unless the PSBT's own fee, divided by the
// vsize of the signed transaction with 72-byte signatures (its P2WPKH inputs and the scripts its
// outputs pay to), is not above wallet-api's current `fast` rate, and the fee stays within
// MAX_FEE_SHARE of the amount. The payment is prepared at `normal`, which wallet-api prices on that
// same vsize, so its fee passes even when `normal` equals `fast`. Shorter signatures make the rate
// actually paid slightly higher (see checkPaymentFee). The rate wallet-api reports in its prepare
// response is not trusted for this. The same review also refuses a PSBT whose outputs pay another
// destination, another amount or an extra output next to the own change (see sendReview).
// `sale`: the DFX sale the payment pays (passkey-sale.ts, saleRequest). wallet-api keeps it with the payment, so the
// wallet shows it as a sale from the first second on every screen and device, never as a payment to the deposit
// address. Without one (a quote without currency or proceeds) the payment is made as before.
// `check`: a further check of the caller, given what the device read from the PSBT itself (destination, amount and
// fee) and wallet-api's prepared payment (its ids), before the payment slot is taken and anything is signed; it throws
// to sign nothing. The deposit of a swap through DFX compares it with its order there (wallet-swap-bitcoin.ts).
// `swap`: the order of a swap the payment pays (paymentSwap of wallet-swap-deposit.ts); wallet-api keeps it like a sale.
// `beforeSign`: a check of the caller after the confirmation (the passkey prompt or the password sheet, which can stay
// open for any time) and directly before the signature; anything but `true` signs nothing and releases the prepared
// payment (`sign-check-refused` of BitcoinSend). `check` runs before the confirmation and cannot know how long it takes.
// `options`: what a sale page adds (SalePaymentOptions). With its `review`, a payment that ended before it was sent
// (prepareEnded) is prepared again once by itself, and neither that one nor any later one is signed before the customer
// saw its fee and confirmed it; when the confirmed one ends too, the failure is thrown and the person decides.
export async function sendPasskeyPayment(
  depositAddress: string,
  amountBtc: number | string,
  loadFees: LoadBitcoinFees,
  sale?: PasskeySale,
  check?: (read: SendReview, prepared: PreparedBitcoinSend) => void,
  swap?: WalletPaymentSwap,
  beforeSign?: BitcoinSignCheck,
  options: SalePaymentOptions = {},
): Promise<string> {
  const { review, onSigning } = options;
  const send = (confirm: SaleConfirm) =>
    sendPreparedPayment(depositAddress, amountBtc, loadFees, sale, check, swap, beforeSign, confirm, onSigning);
  if (!review) return send(async () => true);

  const { memory } = review;
  const amount = satsFromBtc(amountBtc);
  for (let preparesAgain = memory.ended === undefined; ; preparesAgain = false) {
    const { ended } = memory;
    let fee: string | undefined;
    try {
      const txid = await send(async (read) => {
        fee = read.fee;
        if (!ended) return true;
        // The fee before is compared only for the same amount: another amount has another fee anyway.
        return review.confirm({
          fee: read.fee,
          before: ended.amount === amount ? ended.fee : undefined,
          note: ended.note,
        });
      });
      memory.ended = undefined;
      return txid;
    } catch (error) {
      if (!prepareEnded(error)) throw error;
      memory.ended = { amount, fee, note: endedNote(error) };
      if (!preparesAgain) throw error;
    }
  }
}

// Whether the prepared payment may be signed, given what the device read from its PSBT; false signs nothing.
type SaleConfirm = (read: SendReview) => Promise<boolean>;

// A payment that was prepared again, for the customer's new confirmation: its fee in sats, the one of the payment before
// where it is known for the same amount, and the sentence on what ended that one (endedNote).
export interface PreparedAgain {
  fee: string;
  before?: string;
  note?: string;
}

// The last payment of a sale that ended before it was sent.
export interface EndedPayment {
  amount?: string;
  fee?: string;
  note?: string;
}

// The review of a payment that was prepared again. `memory` outlives the single payment: the page keeps it, so the next
// click after an ended payment is reviewed as well, until one went through.
export interface FeeReview {
  memory: { ended?: EndedPayment };
  confirm: (again: PreparedAgain) => Promise<boolean>;
}

export interface SalePaymentOptions {
  review?: FeeReview;
  // Told the ids of the payment once it is confirmed and before it is signed: from here on it may go out.
  onSigning?: (ids: { prepareId: string; txid: string }) => void;
}

// wallet-api's word on a payment of which only the id of its prepare is known, after the page that made it was loaded
// again: its transaction once it was sent, `unsent` when it ended without (asking ends a payment wallet-api never
// received, so it cannot go out later), and neither while that is not known. Not asked while a payment of this tab runs:
// it may be this very one.
export async function passkeyPaymentOutcome(prepareId: string): Promise<PreparedOutcome> {
  const session = getOpenPasskey();
  if (!session?.keys || getDeskSend()?.operation) return {};
  return preparedOutcome(createWalletClient().bitcoinSend(session, session.keys), prepareId);
}

async function sendPreparedPayment(
  depositAddress: string,
  amountBtc: number | string,
  loadFees: LoadBitcoinFees,
  sale: PasskeySale | undefined,
  check: ((read: SendReview, prepared: PreparedBitcoinSend) => void) | undefined,
  swap: WalletPaymentSwap | undefined,
  beforeSign: BitcoinSignCheck | undefined,
  confirm: SaleConfirm,
  onSigning: SalePaymentOptions['onSigning'],
): Promise<string> {
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  if (getDeskSend()?.operation) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
  const fees = await loadFees(bitcoinBlockchain(session.bitcoinNetwork));
  const input: SendInput = { destination: depositAddress, amount: satsFromBtc(amountBtc), feeRate: 'normal' };
  let held = false;
  const slot: { operation?: Promise<{ txid: string; alreadySubmitted?: boolean }> } = {};
  const operation = passkeySend(
    { ...input, ...(sale && { sale }), swap },
    async (prepared, changeAddress) => {
      const read = checkPaymentFee(prepared, { ...input, changeAddress }, fees);
      check?.(read, prepared);
      if (!(await confirm(read))) return false;
      // Let this function store the promise before the confirmation reserves it. No signing or
      // submission follows when another payment or a revoke took the slot in the meantime.
      await Promise.resolve();
      const reserved = slot.operation as Promise<{ txid: string; alreadySubmitted?: boolean }>;
      if (!reserveSellPayment(session, reserved)) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
      held = true;
      onSigning?.({ prepareId: prepared.prepare.prepareId, txid: prepared.prepare.txid });
      return true;
    },
    beforeSign,
  );
  slot.operation = operation;
  try {
    const result = await operation;
    return result.txid;
  } finally {
    if (held) settleSellPayment(session, operation);
  }
}

// confirm() of passkeySend: the prepared payment and the own change address the request named, so the
// review can tell the change outputs from the payment (see sendReview).
export type PasskeySendConfirm = (prepared: PreparedBitcoinSend, changeAddress: string) => Promise<boolean>;

// The app carries amounts as a decimal string of sats (or 'max'); BitcoinSend takes sats as
// bigint so no precision is lost. Anything other than plain digits is rejected, because BigInt()
// would also accept '', whitespace or hex literals.
export function sendAmount(amount: string): bigint | 'max' {
  if (amount === 'max') return 'max';
  if (!/^\d+$/.test(amount)) throw new Error(`Invalid amount in sats: ${amount}`);
  return BigInt(amount);
}

// One send path for the desk and for a DFX sell. The request names the own addresses wallet-api may
// spend and the change address; prepare, verification, signing and submit run in BitcoinSend. The
// addresses are the ones wallet-api watches now (its receive scan); the change goes to the receive
// address at the index it answered, which this device derives and checks.
// A custom fee rate (switch walletCustomFee) goes to wallet-api as `feeRateSatPerVb`, unchecked here: wallet-api
// decides its bounds. The Ultra rate (switch walletUltraFee) is wallet-api's own next-block rate and goes the same way.
// A sell always sends `normal`.
export async function passkeySend(
  input: Pick<SendInput, 'destination' | 'amount' | 'feeRate'> & { sale?: PasskeySale; swap?: WalletPaymentSwap },
  confirm: PasskeySendConfirm,
  beforeSign?: BitcoinSignCheck,
): Promise<{ txid: string; alreadySubmitted?: boolean }> {
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  const keys = session.keys;
  // The caller's check before the signature goes to the send only when there is one (sendPasskeyPayment).
  const client = createWalletClient();
  const sender = beforeSign ? client.bitcoinSend(session, keys, beforeSign) : client.bitcoinSend(session, keys);
  const answer = await sender.receiveAccount();
  const receiveIndex = answeredReceiveIndex(keys, answer) ?? session.receiveIndex;
  if (receiveIndex === undefined) throw new Error(RECEIVE_PENDING);
  const own = sendAddresses(keys, answer, receiveIndex);
  // No blockchain in the request: BitcoinSend takes it from the ring's Bitcoin network.
  const params: BitcoinSendParams = {
    ...own,
    destination: input.destination,
    amount: sendAmount(input.amount),
    // The balance shown counts unconfirmed outputs (an incoming payment, the change or the refund of a cancelled
    // payment), so they are spendable too: wallet-api spends confirmed ones first and, for unconfirmed ones, adds what
    // their unconfirmed parents lack for the fee rate (`packageFee`, child pays for parent).
    includeUnconfirmed: true,
    // A type-only import of passkey-transfer keeps the send panel out of this module (a sell loads it).
    ...(typeof input.feeRate !== 'object'
      ? { feeRate: input.feeRate }
      : { feeRateSatPerVb: 'custom' in input.feeRate ? input.feeRate.custom : input.feeRate.ultra }),
    // A sale or a swap names itself to wallet-api (sendPasskeyPayment); a send of the desk names none.
    ...(input.sale && { sale: input.sale }),
    ...(input.swap && { swap: input.swap }),
  };
  // From the confirmed review to the end of the payment no lock wipes the key ring (passkey-guard.ts).
  let release: (() => void) | undefined;
  try {
    const sending = sender.send(params, async (prepared) => {
      const confirmed = await confirm(prepared, own.changeAddress);
      if (confirmed) release = holdWalletLock();
      return confirmed;
    });
    return await checkedSubmit(sending, loadPasskeyPayment);
  } finally {
    release?.();
  }
}
