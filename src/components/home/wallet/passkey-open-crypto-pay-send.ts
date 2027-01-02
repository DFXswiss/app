import type { WalletOpenCryptoPayPayment } from '@dfx.swiss/core';
import type { PreparedBitcoinCancel } from '@dfx.swiss/wallet';
import { FeatureFlags } from '../../../config/feature-flags';
import { answeredReceiveIndex, RECEIVE_PENDING, sendAddresses } from './passkey-bitcoin';
import { holdWalletLock } from './passkey-guard';
import { PASSKEY_LOCKED, PASSKEY_PAYMENT_IN_FLIGHT } from './passkey-payment';
import { checkCancelFee, sendReview } from './passkey-send-review';
import {
  getDeskSend,
  getOpenPasskey,
  reserveSellPayment,
  sameSession,
  settleSellPayment,
  type OpenPasskey,
} from './passkey-session';
import { confirmationRefused, retryKeptPayment } from './passkey-submit';
import { defaultFeeChoice, type SendReview } from './passkey-transfer';
import { createWalletClient, type BitcoinSubmitFailure, type WalletBitcoinSend } from './wallet-client';

/** `pay`: the payment itself. `recover`: its coins back to this wallet, once its outcome stays unknown. */
export type OpenCryptoPayStep = 'pay' | 'recover';

// What the view of an OpenCryptoPay payment (passkey-open-crypto-pay.tsx) asks for: wallet-api's routes of the payment
// and, for Bitcoin on-chain, the send of the wallet package. This device asks no other service for it: wallet-api reads
// the link, takes the quote and hands the signed transaction to the provider, which broadcasts it.
export interface OpenCryptoPayClient {
  create: (input: string) => Promise<WalletOpenCryptoPayPayment>;
  read: (id: string, waitSeconds: number) => Promise<WalletOpenCryptoPayPayment>;
  renew: (id: string) => Promise<WalletOpenCryptoPayPayment>;
  select: (id: string, methodId: string) => Promise<WalletOpenCryptoPayPayment>;
  /** Prepares, checks, asks `confirm`, signs and hands in; `recover` takes the coins of the payment back. */
  send: (payment: WalletOpenCryptoPayPayment, step: OpenCryptoPayStep, confirm: ConfirmReview) => Promise<void>;
  /** Hands the same signed transaction in again after a failed submit; it never prepares a new one. */
  resubmit: (payment: WalletOpenCryptoPayPayment, step: OpenCryptoPayStep, failure: unknown) => Promise<void>;
  /** What wallet-api says of a transaction that takes the coins of the payment back; rejects when it cannot be read. */
  recovering: (id: string) => Promise<OpenCryptoPayRecovery>;
}

/**
 * `returning`: it is on its way or in a block. `none`: wallet-api lists the payment without one. `unlisted`: its answer
 * does not list the payment, so whether there is one stays unknown.
 */
export type OpenCryptoPayRecovery = 'returning' | 'none' | 'unlisted';

export type ConfirmReview = (review: SendReview) => Promise<boolean>;

type UnlockedPasskey = OpenPasskey & { keys: NonNullable<OpenPasskey['keys']> };

function openSession(): UnlockedPasskey {
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  return session as UnlockedPasskey;
}

// Runs a payment that takes the tab's one payment slot with `reserve`, as a DFX sell does (passkey-payment.ts): from
// then to its end no other payment starts and no lock wipes the key ring.
async function holdPayment(session: OpenPasskey, run: (reserve: () => boolean) => Promise<unknown>): Promise<void> {
  let release: (() => void) | undefined;
  const operation: Promise<unknown> = Promise.resolve().then(() =>
    run(() => {
      if (!reserveSellPayment(session, operation)) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
      release = holdWalletLock();
      return true;
    }),
  );
  try {
    await operation;
  } finally {
    release?.();
    settleSellPayment(session, operation);
  }
}

// The fee the desk preselects; for a payment it is never below the provider's minimum (openCryptoPaySendApi of the
// package), and for a recovery wallet-api prices it as a cancellation.
const feeRate = () => defaultFeeChoice(FeatureFlags.walletUltraFee);

// The addresses of this wallet the payment spends from and the one its change, or the recovered coins, go to.
async function ownAddresses(session: UnlockedPasskey, sender: WalletBitcoinSend) {
  const answer = await sender.receiveAccount();
  const receiveIndex = answeredReceiveIndex(session.keys, answer) ?? session.receiveIndex;
  if (receiveIndex === undefined) throw new Error(RECEIVE_PENDING);
  return sendAddresses(session.keys, answer, receiveIndex);
}

// The package checks the prepared transaction against the payment (its address and amount, the change to this wallet,
// the fee) and sendReview checks its outputs again for what the review shows, as for a send of the desk.
async function pay(payment: WalletOpenCryptoPayPayment, confirm: ConfirmReview): Promise<void> {
  const session = openSession();
  if (getDeskSend()?.operation) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
  const { sender, params } = createWalletClient().openCryptoPaySend(session, session.keys, payment);
  const own = await ownAddresses(session, sender);
  const request = params({ ...own, feeRate: feeRate(), includeUnconfirmed: true });
  await holdPayment(session, (reserve) =>
    sender.send(request, async (prepared) => {
      const review = sendReview(prepared, {
        destination: request.destination,
        amount: String(request.amount),
        changeAddress: own.changeAddress,
      });
      return (await confirm(review)) && reserve();
    }),
  );
}

// A recovery spends the coins of the payment, so only one of the two can ever be in a block; to this device it is a
// cancellation: the package checks that every coin goes back to `changeAddress` of this wallet, and checkCancelFee limits
// its fee as the one of Cancel payment. The review shows what the checked transaction pays.
async function recover(payment: WalletOpenCryptoPayPayment, confirm: ConfirmReview): Promise<void> {
  const session = openSession();
  if (getDeskSend()?.operation) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
  const client = createWalletClient();
  const { changeAddress } = await ownAddresses(session, client.bitcoinSend(session, session.keys));
  const options = { changeAddress, feeRate: feeRate() };
  // Refuses a payment that was not submitted, so its txid is there.
  const sender = client.openCryptoPayRecovery(session, session.keys, payment, options);
  await holdPayment(session, (reserve) =>
    sender.cancelPayment(payment.bitcoin?.txid as string, async (prepared) => {
      checkCancelFee(prepared, await sender.fees());
      const { summary, prepare } = prepared;
      const review: SendReview = {
        destination: changeAddress,
        amount: summary.outputs[0].amount.toString(),
        fee: summary.fee.toString(),
        feeRate: prepare.feeRate,
        change: '0',
      };
      return (await confirm(review)) && reserve();
    }),
  );
}

const send: OpenCryptoPayClient['send'] = (payment, step, confirm) =>
  step === 'recover' ? recover(payment, confirm) : pay(payment, confirm);

// A payment of a link has no outcome request of its own (`outcome()` of the package's adapter is always refused): after a
// refused confirmation the failure stays as it is, and the view reads the payment and its recovery instead.
async function resubmit(payment: WalletOpenCryptoPayPayment, step: OpenCryptoPayStep, failure: unknown): Promise<void> {
  if (confirmationRefused(failure)) throw failure;
  const session = openSession();
  const client = createWalletClient();
  // The kept recovery names the own address it pays.
  const refund = () => (failure as { prepared: PreparedBitcoinCancel }).prepared.prepare.refundAddress;
  const sender =
    step === 'recover'
      ? client.openCryptoPayRecovery(session, session.keys, payment, { changeAddress: refund() })
      : client.openCryptoPaySend(session, session.keys, payment).sender;
  await holdPayment(session, (reserve) => {
    reserve();
    return retryKeptPayment(sender, failure as BitcoinSubmitFailure);
  });
}

// The payment itself does not say that its coins are being taken back; the account answer names it on the payment's
// transaction, or lists the transaction that takes them back (`replacesTxid`). It holds only the newest transactions,
// so one it does not list says nothing. A failed read rejects.
async function recovering(id: string): Promise<OpenCryptoPayRecovery> {
  const session = openSession();
  const account = await createWalletClient().bitcoinSend(session, session.keys).receiveAccount();
  const rows = [account.unresolvedPayment, ...(account.outgoing ?? [])].filter((row) => row?.openCryptoPayId === id);
  const returning = rows.some((row) =>
    row?.replacesTxid
      ? ['queued', 'broadcast', 'confirmed'].includes(row.status)
      : row?.cancellation?.state === 'pending' || row?.cancellation?.state === 'cancelled',
  );
  if (returning) return 'returning';
  return rows.some((row) => !row?.replacesTxid && row?.cancellation !== undefined) ? 'none' : 'unlisted';
}

const routes = () => createWalletClient().openCryptoPay(openSession());

export const openCryptoPayClient: OpenCryptoPayClient = {
  create: async (input) => routes().create(input),
  read: async (id, waitSeconds) => routes().read(id, waitSeconds),
  renew: async (id) => routes().renew(id),
  select: async (id, methodId) => routes().select(id, methodId),
  send,
  resubmit,
  recovering,
};

// The payments the user confirmed in this tab, by the text they were read from: the same code read again shows the
// payment that is on its way instead of starting a second one. Only the id wallet-api gave, in this tab's memory, for
// the open session; the payment itself stays with wallet-api.
// `out`: the sentence of each payment whose transaction is or may be out although its submit or prepare was refused
// (paymentAlreadyOut), by its id.
let confirmed: { session: OpenPasskey; ids: Map<string, string>; out: Map<string, string> } | undefined;

export function keepOpenCryptoPay(input: string, id: string): void {
  const session = getOpenPasskey();
  if (!session) return;
  if (!confirmed || !sameSession(confirmed.session, session)) confirmed = { session, ids: new Map(), out: new Map() };
  confirmed.ids.set(input, id);
}

/** Keeps the payment `id` of `input` as one that is or may be out, with the sentence that says so. */
export function keepOpenCryptoPayOut(input: string, id: string, text: string): void {
  keepOpenCryptoPay(input, id);
  if (keptOpenCryptoPay(input) === id) confirmed?.out.set(id, text);
}

/** The sentence of a payment that is or may be out; undefined for every other one. */
export function openCryptoPayOut(id: string): string | undefined {
  const session = getOpenPasskey();
  return session && confirmed && sameSession(confirmed.session, session) ? confirmed.out.get(id) : undefined;
}

export function keptOpenCryptoPay(input: string): string | undefined {
  const session = getOpenPasskey();
  return session && confirmed && sameSession(confirmed.session, session) ? confirmed.ids.get(input) : undefined;
}

export function forgetOpenCryptoPay(input: string): void {
  confirmed?.ids.delete(input);
}
