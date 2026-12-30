import type { WalletBitcoinAccount, WalletBitcoinOutgoingStatus } from '@dfx.swiss/core';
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
  const session = getOpenPasskey();
  if (!session?.keys) return undefined;
  try {
    const account = await createWalletClient().bitcoinSend(session, session.keys).receiveAccount();
    return { blockchain: bitcoinBlockchain(session.bitcoinNetwork), sats: spendableSats(account) };
  } catch {
    return undefined;
  }
}

// wallet-api's status of the payment `txid` in an account answer: its row of `outgoing` or the unresolved payment.
export function paymentStatusOf(
  account: Pick<WalletBitcoinAccount, 'outgoing' | 'unresolvedPayment'>,
  txid: string,
): WalletBitcoinOutgoingStatus | undefined {
  const rows = [...(account.outgoing ?? []), ...(account.unresolvedPayment ? [account.unresolvedPayment] : [])];
  return rows.find((row) => row.txid === txid)?.status;
}

// wallet-api's status of a payment the open wallet submitted (`txid`), from the same account answer. Undefined while no
// wallet is open, when wallet-api gives no answer or names no such payment: a screen then names no status.
export async function loadPasskeyPaymentStatus(txid: string): Promise<WalletBitcoinOutgoingStatus | undefined> {
  const session = getOpenPasskey();
  if (!session?.keys) return undefined;
  try {
    return paymentStatusOf(await createWalletClient().bitcoinSend(session, session.keys).receiveAccount(), txid);
  } catch {
    return undefined;
  }
}
