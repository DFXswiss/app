import type { WalletUltraAccount } from '@dfx.swiss/core';
import BigNumber from 'bignumber.js';
import { PASSKEY_ERROR_PAYMENT_NOT_ENTERED } from './passkey-error-text';
import { OUTGOING_TITLES } from './passkey-outgoing';
import { sendAmount } from './passkey-payment';
import type { OpenPasskey } from './passkey-session';
import { PAYMENT_NOT_FINAL_STATUS, prepareEnded, sentNotFinal, submitFailureCode } from './passkey-submit';
import type { SendInput, SendResult, SendReview } from './passkey-transfer';
import { createWalletClient, type MultisigPayment, type WalletMultisigSend } from './wallet-client';
import { DEVICE_ERROR_TEXT, deviceError } from '../../../hardware/device-transport';
import { coded, errorCode, type KeySet } from './passkey-hardware-multisig-api';

// One payment of a 2-of-3 wallet of own keys, on the send wallet-client.ts builds for it: prepare, check, review,
// confirmation of the payment, two signatures and submit all run in the package's MultisigSend.

export type KeySetSend = MultisigPayment;
type SendCall = Parameters<WalletMultisigSend['send']>;
export type PreparedKeySetPayment = Parameters<SendCall[1]>[0];
export type KeySetSigners = SendCall[2];
type SignedPayment = Parameters<WalletMultisigSend['confirmAndSubmit']>[1];

/** The payment is signed, and its confirmation has to be given once more. `reason` is the wallet's sentence for it. */
export type ConfirmAgain = (reason: unknown) => Promise<boolean>;

// The answer of the visitor, or the end of the send while it waits for one: with the signed payment in this tab only, a
// lock drops it at once.
function whileOpen<T>(send: { ended: AbortSignal }, answer: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const refuse = () => reject(coded('sign-check-refused'));
    if (send.ended.aborted) refuse();
    else send.ended.addEventListener('abort', refuse, { once: true });
    answer.then(resolve, reject).finally(() => send.ended.removeEventListener('abort', refuse));
  });
}

/** Releases a prepared payment at wallet-api; one that is over already holds no coins and needs no release. */
export async function discardPrepared(session: OpenPasskey, preparedId: string): Promise<void> {
  try {
    await createWalletClient().ultraDiscard(session, preparedId);
  } catch (error) {
    if (!['PrepareNotFound', 'PrepareExpired'].includes(errorCode(error) ?? '')) throw error;
  }
}

/** The fee the visitor chose, as a send of the package takes it. */
function requestedRate({ feeRate }: SendInput) {
  return typeof feeRate !== 'object'
    ? { feeRate }
    : { feeRateSatPerVb: 'custom' in feeRate ? feeRate.custom : feeRate.ultra };
}

/**
 * A payment that is signed when its confirmation fails. A confirmation that is declined or fails releases nothing:
 * `confirmAgain` decides whether it is asked again, else the payment is released. A payment wallet-api answers it can no
 * longer be sent (prepareEnded) is over: no confirmation can send it any more, so none is asked and the send ends with
 * that reason, which the send panel answers with the same payment prepared again.
 */
async function confirmUntilSent(
  send: KeySetSend,
  confirmAgain: ConfirmAgain,
  start: () => Promise<SendResult>,
): Promise<SendResult> {
  let next = start;
  for (;;) {
    try {
      return await next();
    } catch (failure) {
      if (errorCode(failure) !== 'confirmation-failed') throw failure;
      const { prepared, signed, cause } = failure as KeySetSubmitFailure & { cause: unknown };
      if (prepareEnded(failure)) throw cause;
      if (!(await whileOpen(send, confirmAgain(cause)))) {
        // Released where wallet-api answers, else the overview offers it with Discard.
        await send.sender.cancel(prepared.prepare.preparedId).catch(() => undefined);
        throw coded('send-cancelled');
      }
      // `end()` reaches only what runs at that moment: a payment that ended with the answer starts no new confirmation.
      if (send.ended.aborted) throw coded('sign-check-refused');
      next = () => send.sender.confirmAndSubmit(prepared, signed);
    }
  }
}

// The payment as the package read it from the PSBT on this device and found equal to wallet-api's answer. The rate is the
// PSBT's fee over the size of the signed transaction, as on every review of the wallet.
export function keySetReview({ prepare, summary, vsize }: PreparedKeySetPayment): SendReview {
  const fee = new BigNumber(summary.fee.toString());
  return {
    destination: prepare.destination,
    amount: String(prepare.amount),
    fee: fee.toString(),
    feeRate: fee.div(vsize.max).decimalPlaces(1, BigNumber.ROUND_HALF_UP).toString(),
    change: String(prepare.change),
  };
}

// The sentences the wallet's table cannot give by the code alone.
function paymentError(error: unknown): unknown {
  const code = errorCode(error);
  if (code === 'prepare-mismatch') return new Error(PASSKEY_ERROR_PAYMENT_NOT_ENTERED);
  if (code === 'hardware-account-mismatch') return coded('multisig-signer-unknown');
  return code?.startsWith('hardware-') ? new Error(DEVICE_ERROR_TEXT[deviceError(error).code]) : error;
}

/** Sends `input` from `wallet`, which must come from a fresh account view: the change takes an address it lists as unused. */
export async function sendFromKeySet(
  send: KeySetSend,
  wallet: KeySet,
  input: SendInput,
  confirm: (prepared: PreparedKeySetPayment) => Promise<boolean>,
  signers: KeySetSigners,
  confirmAgain: ConfirmAgain,
): Promise<SendResult> {
  const params = { wallet, destination: input.destination, amount: sendAmount(input.amount), ...requestedRate(input) };
  try {
    return await confirmUntilSent(send, confirmAgain, () => send.sender.send(params, confirm, signers));
  } catch (error) {
    throw paymentError(error);
  }
}

/** What a failed submit of a key set keeps of its payment. */
export interface KeySetSubmitFailure {
  prepared: PreparedKeySetPayment;
  signed: SignedPayment;
  refusal?: { code?: unknown };
  confirmation?: NonNullable<Parameters<WalletMultisigSend['submit']>[2]>['confirmation'];
}

// An outgoing payment with one of these states did not reach the chain.
const NOT_SENT: readonly KeySet['outgoing'][number]['status'][] = ['rejected', 'failed', 'replaced'];

// Of these, a payment the network refused and one wallet-api gave up have not ended: wallet-api turns both back when a
// block or another node shows the transaction. Only a replaced one is over, because the chain holds what replaced it.
const STILL_OPEN: readonly KeySet['outgoing'][number]['status'][] = ['rejected', 'failed'];

/**
 * The payments of this wallet that did not reach the chain and can still confirm, as the account view lists them. While
 * there is one, the wallet starts no other payment: it would spend other coins, and the recipient could be paid twice.
 */
export function openPayments({ outgoing }: KeySet): KeySet['outgoing'] {
  return outgoing.filter(({ status }) => STILL_OPEN.includes(status));
}

/** Whether the account view lists the payment `txid` of this wallet as sent: on its way, or in the history. */
export function listsPayment({ outgoing, history }: KeySet, txid: string): boolean {
  const sent = outgoing.filter(({ status }) => !NOT_SENT.includes(status));
  return [...sent, ...history].some((row) => row.txid === txid);
}

/**
 * What the outcome of the submitted payment `txid` says of it, as the newest answer lists it. Until wallet-api lists it,
 * it waits for its confirmation: its submit was accepted. One the network refused, or wallet-api gave up, has an open
 * outcome, as on the send of the wallet. Nothing in this app replaces a payment of a key set, so a replaced one did not
 * reach its recipient.
 */
export function sentStatusOf({ outgoing, history }: KeySet, txid: string): string {
  if (history.some((row) => row.txid === txid && row.confirmed)) return OUTGOING_TITLES.confirmed;
  const row = outgoing.find((sent) => sent.txid === txid);
  if (sentNotFinal(row)) return PAYMENT_NOT_FINAL_STATUS;
  return row?.status === 'confirmed' || row?.status === 'replaced'
    ? OUTGOING_TITLES[row.status]
    : 'Waiting for confirmation';
}

/**
 * What the next step of a retry needs: `repeat` the submit of a payment that may have arrived already, `authorize` the
 * payment anew, with a new confirmation or after a submit that was refused.
 */
export type RetryStep = 'repeat' | 'authorize';

/**
 * Try again of a payment whose submit failed: the same signed payment on the same send, never a new one. A lost submit may
 * have used its confirmation up, and wallet-api then refuses the confirmation and not the payment. The account view says
 * what became of it: a payment it lists as sent was sent, and one it still lists as prepared was not, so its confirmation
 * is asked once more, and only where that same answer still lets this account send from the wallet `walletId` the
 * payment was prepared from: own-key wallets are offered, and that wallet is listed, bound and holds the prepared payment
 * itself. The answer is judged here, before anything is asked, and not by what the page has drawn of it. Else the outcome
 * stays unknown. `mayGoOn` is asked right before each step, as the end of a send reaches only the steps that run already;
 * where it says no, the failure stays as it was.
 */
export async function resubmitKeySet(
  { sender }: KeySetSend,
  walletId: string,
  failure: KeySetSubmitFailure,
  load: () => Promise<WalletUltraAccount>,
  mayGoOn: (step: RetryStep) => boolean,
): Promise<SendResult> {
  const { prepared, signed, refusal, confirmation } = failure;
  const outcomeUnknown = submitFailureCode(failure) === 'submit-unknown';
  if (outcomeUnknown && String(refusal?.code).startsWith('TransactionConfirmation')) {
    const account = await load().catch(() => undefined);
    const wallets: KeySet[] = account?.wallets ?? [];
    const { txid, preparedId } = prepared.prepare;
    if (wallets.some((wallet) => listsPayment(wallet, txid))) return { txid, alreadySubmitted: true };
    const own = account?.ownKeys === true ? wallets.find(({ id }) => id === walletId) : undefined;
    if (own?.bound !== true || own.prepared?.some((row) => row.preparedId === preparedId) !== true) throw failure;
    if (!mayGoOn('authorize')) throw failure;
    return sender.confirmAndSubmit(prepared, signed);
  }
  if (!mayGoOn(outcomeUnknown ? 'repeat' : 'authorize')) throw failure;
  return sender.submit(prepared, signed, { outcomeUnknown, confirmation });
}
