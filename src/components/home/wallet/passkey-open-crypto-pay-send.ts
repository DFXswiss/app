import type { WalletOpenCryptoPayPayment } from '@dfx.swiss/core';
import type { OpenCryptoPayStep } from '@dfx.swiss/wallet';
import { FeatureFlags } from '../../../config/feature-flags';
import { answeredReceiveIndex, RECEIVE_PENDING, sendAddresses } from './passkey-bitcoin';
import { holdWalletLock } from './passkey-guard';
import { PASSKEY_LOCKED, PASSKEY_PAYMENT_IN_FLIGHT } from './passkey-payment';
import { sendReview } from './passkey-send-review';
import {
  getDeskSend,
  getOpenPasskey,
  reserveSellPayment,
  sameSession,
  settleSellPayment,
  type OpenPasskey,
} from './passkey-session';
import { retryKeptPayment } from './passkey-submit';
import { defaultFeeChoice, type SendReview } from './passkey-transfer';
import { createWalletClient, type BitcoinSubmitFailure } from './wallet-client';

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
}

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

// The package checks the prepared transaction against the payment (its address and amount, the change to this wallet,
// the fee) and sendReview checks its outputs again for what the review shows, as for a send of the desk. The fee is the
// one the desk preselects; it is never below the provider's minimum (openCryptoPaySendApi of the package).
async function send(
  payment: WalletOpenCryptoPayPayment,
  step: OpenCryptoPayStep,
  confirm: ConfirmReview,
): Promise<void> {
  const session = openSession();
  if (getDeskSend()?.operation) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
  const { sender, params } = createWalletClient().openCryptoPaySend(session, session.keys, payment, step);
  const answer = await sender.receiveAccount();
  const receiveIndex = answeredReceiveIndex(session.keys, answer) ?? session.receiveIndex;
  if (receiveIndex === undefined) throw new Error(RECEIVE_PENDING);
  const own = sendAddresses(session.keys, answer, receiveIndex);
  const request = params({
    ...own,
    feeRate: defaultFeeChoice(FeatureFlags.walletUltraFee),
    includeUnconfirmed: true,
  });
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

async function resubmit(
  payment: WalletOpenCryptoPayPayment,
  step: OpenCryptoPayStep,
  failure: unknown,
): Promise<void> {
  const session = openSession();
  const { sender } = createWalletClient().openCryptoPaySend(session, session.keys, payment, step);
  await holdPayment(session, (reserve) => {
    reserve();
    return retryKeptPayment(sender, failure as BitcoinSubmitFailure);
  });
}

const routes = () => createWalletClient().openCryptoPay(openSession());

export const openCryptoPayClient: OpenCryptoPayClient = {
  create: async (input) => routes().create(input),
  read: async (id, waitSeconds) => routes().read(id, waitSeconds),
  renew: async (id) => routes().renew(id),
  select: async (id, methodId) => routes().select(id, methodId),
  send,
  resubmit,
};

// The payments the user confirmed in this tab, by the text they were read from: the same code read again shows the
// payment that is on its way instead of starting a second one. Only the id wallet-api gave, in this tab's memory, for
// the open session; the payment itself stays with wallet-api.
let confirmed: { session: OpenPasskey; ids: Map<string, string> } | undefined;

export function keepOpenCryptoPay(input: string, id: string): void {
  const session = getOpenPasskey();
  if (!session) return;
  if (!confirmed || !sameSession(confirmed.session, session)) confirmed = { session, ids: new Map() };
  confirmed.ids.set(input, id);
}

export function keptOpenCryptoPay(input: string): string | undefined {
  const session = getOpenPasskey();
  return session && confirmed && sameSession(confirmed.session, session) ? confirmed.ids.get(input) : undefined;
}

export function forgetOpenCryptoPay(input: string): void {
  confirmed?.ids.delete(input);
}
