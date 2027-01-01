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
  const session = getOpenPasskey();
  if (!session?.keys) return undefined;
  try {
    const account = await createWalletClient().bitcoinSend(session, session.keys).receiveAccount();
    return { blockchain: bitcoinBlockchain(session.bitcoinNetwork), sats: spendableSats(account) };
  } catch {
    return undefined;
  }
}

// wallet-api's row of a payment the open wallet submitted (`txid`), from the same account answer: its row of `outgoing`
// or the unresolved payment, with its status, its live version (`currentTxid`) and its cancellation. Undefined while no
// wallet is open, when wallet-api gives no answer or names no such payment: a screen then names no status.
export async function loadPasskeyPayment(txid: string): Promise<WalletBitcoinOutgoing | undefined> {
  const session = getOpenPasskey();
  if (!session?.keys) return undefined;
  try {
    const account = await createWalletClient().bitcoinSend(session, session.keys).receiveAccount();
    const rows = [...(account.outgoing ?? []), ...(account.unresolvedPayment ? [account.unresolvedPayment] : [])];
    return rows.find((row) => row.txid === txid);
  } catch {
    return undefined;
  }
}

// wallet-api's status of that row alone.
export async function loadPasskeyPaymentStatus(txid: string): Promise<WalletBitcoinOutgoingStatus | undefined> {
  return (await loadPasskeyPayment(txid))?.status;
}
