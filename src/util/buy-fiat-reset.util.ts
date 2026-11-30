import { CheckStatus } from '@dfx.swiss/react';
import type { TransactionInfo } from 'src/hooks/compliance.hook';

/** A failed BuyFiat the API reports as not paid out, not refunded and not complete. Fail-closed on a missing flag. */
export function hasBuyFiatReviewResetEligibleState(tx: TransactionInfo): boolean {
  return (
    tx.buyFiatId != null &&
    tx.buyCryptoId == null &&
    !tx.isCompleted &&
    tx.amlCheck === CheckStatus.FAIL &&
    tx.buyFiatReviewResetBlocked === false
  );
}
