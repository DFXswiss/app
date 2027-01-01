import type { WalletBitcoinAccount, WalletBitcoinOutgoing, WalletBitcoinOutgoingStatus } from '@dfx.swiss/core';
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

// wallet-api's row of a payment the open wallet submitted (`txid`), from the same account answer: its row of `outgoing`
// or the unresolved payment, with its status, its live version (`currentTxid`) and its cancellation. Undefined while no
// wallet is open or when wallet-api's answer names no such payment. A read wallet-api did not answer is thrown: it
// says nothing about the payment, and a caller that was told of a change repeats it (the result page of a swap).
export async function readPasskeyPayment(txid: string): Promise<WalletBitcoinOutgoing | undefined> {
  const session = getOpenPasskey();
  if (!session?.keys) return undefined;
  const account = await createWalletClient().bitcoinSend(session, session.keys).receiveAccount();
  const rows = [...(account.outgoing ?? []), ...(account.unresolvedPayment ? [account.unresolvedPayment] : [])];
  return rows.find((row) => row.txid === txid);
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

// The same for a screen that names no status without an answer: undefined also when wallet-api gives none.
export async function loadPasskeyPayment(txid: string): Promise<WalletBitcoinOutgoing | undefined> {
  try {
    return await readPasskeyPayment(txid);
  } catch {
    return undefined;
  }
}

// wallet-api's status of that row alone.
export async function loadPasskeyPaymentStatus(txid: string): Promise<WalletBitcoinOutgoingStatus | undefined> {
  return (await loadPasskeyPayment(txid))?.status;
}
