import type { TransactionInfo } from 'src/hooks/compliance.hook';

// A deposit sent back to its sender is a CryptoInputReturn that keeps its BuyCrypto/BuyFiat link.
// Its completion means the return is confirmed, not that crypto or money was delivered.
export function isCryptoInputReturn(tx: TransactionInfo): boolean {
  return tx.type === 'CryptoInputReturn';
}

export function isDelivered(tx: TransactionInfo): boolean {
  return tx.isCompleted && !isCryptoInputReturn(tx);
}

export function isReturnedToSender(tx: TransactionInfo): boolean {
  return tx.isCompleted && isCryptoInputReturn(tx);
}
