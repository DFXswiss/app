// Every value of a sale's quote a customer confirms, each changed alone in the quote the DFX API answers at the
// confirming click. The tests of the four sale pages (/sell, /sell/info, the fiat balance, /wallet/sell) take this one
// table, so a page that forgets one of the values fails.

interface SaleFields {
  asset: object;
  amount: number;
  estimatedAmount: number;
}

// What the new quote is to a page: another amount or payout of the same sale (`changed`), another sale (`other`) or no
// valid offer (`refused`).
export type SaleChangeKind = 'changed' | 'other' | 'refused';

export const SALE_CHANGES: [name: string, kind: SaleChangeKind, change: (quote: SaleFields) => object][] = [
  ['a larger amount to sell', 'changed', ({ amount }) => ({ amount: amount * 2 })],
  ['a smaller amount to sell', 'changed', ({ amount }) => ({ amount: amount / 2 })],
  ['a lower payout', 'changed', ({ estimatedAmount }) => ({ estimatedAmount: estimatedAmount - 1 })],
  ['a higher payout', 'changed', ({ estimatedAmount }) => ({ estimatedAmount: estimatedAmount + 1 })],
  ['another asset', 'other', ({ asset }) => ({ asset: { ...asset, id: 9999 } })],
  ['another network', 'other', ({ asset }) => ({ asset: { ...asset, blockchain: 'Lightning' } })],
  ['another deposit address', 'other', () => ({ depositAddress: 'bcrt1qother' })],
  ['another payout currency', 'other', () => ({ currency: { id: 2, name: 'EUR' } })],
  ['another payout account', 'other', () => ({ beneficiary: { iban: 'DE02120300000000202051' } })],
  ['no valid offer', 'refused', () => ({ isValid: false })],
  ['no valid offer for an unknown reason', 'refused', () => ({ isValid: false, error: 'SomethingNew' })],
];
