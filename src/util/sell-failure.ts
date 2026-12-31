// The texts of a failed wallet payment of a sale, shared by /sell and /sell-info (namespace screens/sell).

// The text of a failed payment on the wallet's sell page. It offers no manual transfer: the wallet never shows a
// deposit address.
export const WALLET_SELL_FAILED = 'The payment from your wallet failed. Please try again.';

// The text of a failed payment from a browser wallet: Retry loads the order again, with its deposit address for a manual
// transfer.
export const SELL_FAILED_MANUAL = 'Transaction failed. Click Retry to see the deposit address for manual transfer.';

// The prepared payment of a passkey wallet's sale can no longer be sent (prepareEnded of passkey-submit.ts). A sale shows
// no figure of the prepared payment, so the order stays on the page and the next confirmation prepares it again.
export const SALE_PREPARE_ENDED =
  'The payment for this sale had to be stopped. Nothing was sent. Check the sale and confirm it again.';

// That sentence, with the one on what ended the payment when wallet-api names it (`why`, endedNote of passkey-submit.ts).
export function salePrepareEnded(
  translate: (namespace: string, key: string) => string,
  why: string | undefined,
): string {
  const text = translate('screens/sell', SALE_PREPARE_ENDED);
  return why ? `${text} ${translate('screens/home', why)}` : text;
}

// Shown with the new quote of a sale whose confirmed quote no longer holds (saleQuoteHolds).
export const SALE_QUOTE_CHANGED = 'The offer for this sale changed. Nothing was sent. Check it and confirm again.';

// What the check of a sale's quote compares; the DFX API's quote of a sale and of a sale into a fiat balance have it.
export interface SaleQuote {
  isValid: boolean;
  asset: { id: number };
  depositAddress?: string;
  amount: number;
  estimatedAmount: number;
}

// The side of a sale its quote was asked by: the amount to sell, or the payout to receive.
export type SaleAsked = { amount: number } | { targetAmount: number };

// Whether a sale the customer confirmed may be paid by the DFX API's newest answer for the same sale. A quote ends on
// the DFX API, never by this device's clock, and no route answers whether an older quote is still open: the API is asked
// for the quote again at the confirmation. It settles a payment by the newest quote of that amount, so the payment goes
// ahead only when the new quote sells the same amount of the same asset to the same address and pays out no less than the
// confirmed one. The address alone does not tell the asset: one address can take several assets of a network.
// The confirmed amount is exactly the signed one: another amount, also a smaller one, needs a new confirmation, and so
// does a lower payout, without a tolerance. A higher payout for the same amount needs none. The API must be asked by the
// same side with the same number as for the confirmed quote (SaleAsked): it rounds the amount to sell down to five
// significant digits, so the quote of a payout asked again by its amount pays out less at the same price, and the
// customer would be asked again although nothing changed.
export function saleQuoteHolds(newest: SaleQuote, confirmed: SaleQuote): boolean {
  return (
    newest.isValid &&
    newest.asset.id === confirmed.asset.id &&
    newest.depositAddress === confirmed.depositAddress &&
    newest.amount === confirmed.amount &&
    newest.estimatedAmount >= confirmed.estimatedAmount
  );
}
