import type { WalletBitcoinAccount, WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { bitcoinBlockchain, type PasskeyBitcoinBlockchain } from './passkey-bitcoin';
import { getOpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';

// What the open wallet can spend, in sats, from its account answer (BitcoinSend.receiveAccount). The send panel's
// "Available" (passkey-desk) and the balance of a DFX sell (useTxHelper) both read it here, so a change of what the
// wallet can spend reaches both.
export function spendableSats(account: Pick<WalletBitcoinAccount, 'balance'>): number {
  return account.balance.total;
}

export interface PasskeySpendable {
  blockchain: PasskeyBitcoinBlockchain;
  sats: number;
}

// What the open wallet can spend now and on which chain, from the same account answer the send panel shows.
// Undefined while no wallet is open or when wallet-api gives no answer: a form then shows no balance and checks none,
// and wallet-api still refuses a payment above the balance.
export async function loadPasskeySpendable(): Promise<PasskeySpendable | undefined> {
  try {
    return await readPasskeySpendable();
  } catch {
    return undefined;
  }
}

// The same for a screen that was told of a change and repeats a read wallet-api did not answer (the swap page's
// balance): such a read is thrown, as it says nothing about the balance. Undefined only while no wallet is open.
export async function readPasskeySpendable(): Promise<PasskeySpendable | undefined> {
  const session = getOpenPasskey();
  if (!session?.keys) return undefined;
  const account = await createWalletClient().bitcoinSend(session, session.keys).receiveAccount();
  return { blockchain: bitcoinBlockchain(session.bitcoinNetwork), sats: spendableSats(account) };
}

// wallet-api's rows of the payments the open wallet sent for a swap through DFX (`swap` on the row, which wallet-api
// names while its feature `dfxSwap` is on), from the same account answer: the unresolved payment first, then its list
// of `outgoing` in its order. Empty while no wallet is open. A read wallet-api did not answer is thrown.
export async function readPasskeySwapPayments(): Promise<WalletBitcoinOutgoing[]> {
  const session = getOpenPasskey();
  if (!session?.keys) return [];
  const account = await createWalletClient().bitcoinSend(session, session.keys).receiveAccount();
  const rows = [...(account.unresolvedPayment ? [account.unresolvedPayment] : []), ...(account.outgoing ?? [])];
  return rows.filter((row, index) => row.swap != null && rows.findIndex(({ txid }) => txid === row.txid) === index);
}

// The row of the payment `txid` in an account answer: one of `outgoing` or the unresolved payment.
export function outgoingPaymentOf(
  account: Pick<WalletBitcoinAccount, 'outgoing' | 'unresolvedPayment'>,
  txid: string,
): WalletBitcoinOutgoing | undefined {
  const rows = [...(account.outgoing ?? []), ...(account.unresolvedPayment ? [account.unresolvedPayment] : [])];
  return rows.find((row) => row.txid === txid);
}

// wallet-api's row of a payment the open wallet submitted (`txid`), from the same account answer. Undefined while no
// wallet is open or when wallet-api names no such payment: a screen then names no state. Rejects without an answer: it
// says nothing about the payment, and a caller that was told of a change repeats it (the result page of a swap).
export async function loadPasskeyPayment(txid: string): Promise<WalletBitcoinOutgoing | undefined> {
  const session = getOpenPasskey();
  if (!session?.keys) return undefined;
  return outgoingPaymentOf(await createWalletClient().bitcoinSend(session, session.keys).receiveAccount(), txid);
}
