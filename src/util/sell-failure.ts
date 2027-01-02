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

// Beside a payment of a sale that may have been sent and was found again after a reload, while the wallet is closed: only
// the open wallet can ask what became of it.
export const OPEN_SALE_WALLET_HINT =
  'Please do not pay again. Open your DFX Web Wallet to see whether this payment was sent, then come back to this page.';

// Shown with the new quote of a sale whose newest quote is not what the customer was shown (compareSale).
export const SALE_QUOTE_CHANGED = 'The offer for this sale changed. Nothing was sent. Check it and confirm again.';

// The sentence of an answer that is no valid offer and whose reason the page has no sentence for (INVALID_OFFER of the
// wallet's bank purchase).
export const SELL_OFFER_INVALID = 'This offer is not available. Please try again.';

// What the check of a sale's quote compares; the DFX API's quote of a sale and of a sale into a fiat balance have it.
export interface SaleQuote {
  isValid: boolean;
  error?: string;
  asset: { id: number; blockchain?: string };
  depositAddress?: string;
  amount: number;
  estimatedAmount: number;
  // The payout: the currency of estimatedAmount, and the account the DFX API pays it out to, where it names one (a sale
  // into a fiat balance has none).
  currency: { name: string };
  beneficiary?: { iban?: string };
}

// The side of a sale its quote was asked by: the amount to sell, or the payout to receive.
export type SaleAsked = { amount: number } | { targetAmount: number };

// Two spellings of one IBAN: spaces and case do not count.
export function sameIban(a: string, b: string): boolean {
  const plain = (iban: string) => iban.replace(/\s+/g, '').toUpperCase();
  return plain(a) === plain(b);
}

// Whether a quote pays out what was chosen: in this currency, and to this account where the quote names one.
export function salePaysTo(
  quote: Pick<SaleQuote, 'currency' | 'beneficiary'>,
  currency: string | undefined,
  iban: string | undefined,
): boolean {
  const payout = quote.beneficiary?.iban;
  return quote.currency.name === currency && (payout === undefined || (iban !== undefined && sameIban(payout, iban)));
}

// What a sale page shows from elsewhere than its quote: its own fields and choices.
export interface SalePage {
  // The payout account the page shows; undefined for a sale into a balance, which names none.
  account: string | undefined;
  asset?: { id: number; blockchain?: string };
  currency?: string;
  // The amounts of its fields, where it has any.
  amount?: number;
  payout?: number;
}

// What the customer was shown at the confirming click.
export interface ShownSale extends SalePage {
  depositAddress?: string;
  // The payout account the shown quote names, where it names one.
  beneficiary?: string;
}

// What the customer is shown of a sale: the values of the quote on the page, and in their place those the page shows from
// its own fields and choices. Every sale page (/sell, /sell/info, the fiat balance, /wallet/sell) describes itself with
// it at the confirming click, and compareSale compares the DFX API's newest answer with exactly that.
export function shownSale(quote: SaleQuote, page: SalePage): ShownSale {
  return {
    asset: quote.asset,
    currency: quote.currency.name,
    amount: quote.amount,
    payout: quote.estimatedAmount,
    depositAddress: quote.depositAddress,
    beneficiary: quote.beneficiary?.iban,
    ...page,
  };
}

// The newest quote of a sale beside what the customer was shown:
// - `same`: everything the customer confirmed is the same; only this one is paid.
// - `changed`: another amount to sell or another payout. Every sale page shows both, so it shows this quote for a new
//   confirmation.
// - `other`: another asset, network, deposit address, payout currency or payout account. No page takes it over in place
//   of the shown one, as not every page shows each of these: it goes back to the entry of the sale.
// - `refused`: no valid offer; the page says why and offers no payment.
export type SaleAnswer = 'same' | 'changed' | 'other' | 'refused';

function sameBeneficiary(newest: string | undefined, shown: ShownSale): boolean {
  if (newest === undefined || shown.beneficiary === undefined) return newest === shown.beneficiary;
  return sameIban(newest, shown.beneficiary) && shown.account !== undefined && sameIban(newest, shown.account);
}

// A quote ends on the DFX API, never by this device's clock, and no route answers whether an older quote is still open:
// the API is asked for the quote again at the confirmation. It settles a payment by the newest quote of that amount, so
// the payment goes ahead only when the newest quote is exactly what was shown, without a tolerance in either direction.
// The address alone does not tell the asset: one address can take several assets of a network. The API must be asked by
// the same side with the same number as for the shown quote (SaleAsked): it rounds the amount to sell down to five
// significant digits, so the quote of a payout asked again by its amount pays out less at the same price, and the
// customer would be asked again although nothing changed.
export function compareSale(newest: SaleQuote, shown: ShownSale): SaleAnswer {
  if (!newest.isValid || newest.error) return 'refused';
  if (
    newest.asset.id !== shown.asset?.id ||
    newest.asset.blockchain !== shown.asset?.blockchain ||
    newest.depositAddress !== shown.depositAddress ||
    newest.currency.name !== shown.currency ||
    !sameBeneficiary(newest.beneficiary?.iban, shown)
  )
    return 'other';
  return newest.amount === shown.amount && newest.estimatedAmount === shown.payout ? 'same' : 'changed';
}
