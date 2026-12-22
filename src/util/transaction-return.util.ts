import type { TransactionInfo } from 'src/hooks/compliance.hook';

// A deposit sent back to its sender is a CryptoInputReturn that keeps its BuyCrypto/BuyFiat link.
// Its completion means the return is confirmed, not that crypto or money was delivered.
export function isCryptoInputReturn(tx: TransactionInfo): boolean {
  return tx.type === 'CryptoInputReturn';
}

// Other returns keep their type: a failed sale sent back by a payout order (BuyFiat) and the bank refunds
// (BankTxRepeat, BankTxReturn). The API marks every completed return with isReturned.
function isReturn(tx: TransactionInfo): boolean {
  return isCryptoInputReturn(tx) || !!tx.isReturned;
}

export function isDelivered(tx: TransactionInfo): boolean {
  return tx.isCompleted && !isReturn(tx);
}

export function isReturnedToSender(tx: TransactionInfo): boolean {
  return tx.isCompleted && isReturn(tx);
}
