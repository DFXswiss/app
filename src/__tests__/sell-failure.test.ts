import { SALE_CHANGES } from '../__fixtures__/sale-changes';
import { compareSale, sameIban, salePaysTo, shownSale } from '../util/sell-failure';

const IBAN = 'CH00 0000 1';
const CONFIRMED = {
  isValid: true,
  asset: { id: 1, blockchain: 'Bitcoin' },
  depositAddress: 'bcrt1qdeposit',
  amount: 0.001,
  estimatedAmount: 80,
  currency: { name: 'CHF' },
  beneficiary: { iban: IBAN },
};
const SHOWN = shownSale(CONFIRMED, { account: IBAN });

describe('shownSale', () => {
  it('takes the values of the quote, and in their place those the page shows itself', () => {
    expect(SHOWN).toEqual({
      asset: CONFIRMED.asset,
      currency: 'CHF',
      amount: 0.001,
      payout: 80,
      depositAddress: 'bcrt1qdeposit',
      beneficiary: IBAN,
      account: IBAN,
    });
    const page = { account: 'DE02', asset: { id: 2 }, currency: 'EUR', amount: 0.002, payout: 90 };
    expect(shownSale(CONFIRMED, page)).toEqual({ ...page, depositAddress: 'bcrt1qdeposit', beneficiary: IBAN });
  });

  it('keeps a value the page shows none of as missing, so that no quote is the same', () => {
    for (const missing of ['asset', 'currency']) {
      expect(compareSale(CONFIRMED, shownSale(CONFIRMED, { account: IBAN, [missing]: undefined }))).toBe('other');
    }
  });
});

describe('compareSale', () => {
  it.each(SALE_CHANGES)('answers a quote with %s as %s', (_name, kind, change) => {
    expect(compareSale({ ...CONFIRMED, ...change(CONFIRMED) }, SHOWN)).toBe(kind);
  });

  it.each([
    ['the same quote', {}, 'same'],
    ['the same payout account in another spelling', { beneficiary: { iban: 'ch0000001' } }, 'same'],
    ['no deposit address', { depositAddress: undefined }, 'other'],
    ['a payout account that is no longer named', { beneficiary: undefined }, 'other'],
    ['a higher number in another currency', { currency: { name: 'EUR' }, estimatedAmount: 500 }, 'other'],
    ['another payout to another account', { beneficiary: { iban: 'DE02' }, estimatedAmount: 500 }, 'other'],
    ['a named error', { error: 'KycRequired' }, 'refused'],
  ])('answers %s', (_name, change, answer) => {
    expect(compareSale({ ...CONFIRMED, ...change }, SHOWN)).toBe(answer);
  });

  it('compares with the values of the page, not with those of its quote', () => {
    expect(compareSale(CONFIRMED, shownSale(CONFIRMED, { account: IBAN, amount: 0.002 }))).toBe('changed');
    expect(compareSale(CONFIRMED, shownSale(CONFIRMED, { account: 'DE02' }))).toBe('other');
  });

  it('pays a sale into a balance only while no quote names a payout account', () => {
    const balance = { ...CONFIRMED, beneficiary: undefined };
    expect(compareSale(balance, shownSale(balance, { account: undefined }))).toBe('same');
    expect(compareSale(CONFIRMED, shownSale(balance, { account: undefined }))).toBe('other');
    // Also when the first quote named it already: the page shows no account.
    expect(compareSale(CONFIRMED, shownSale(CONFIRMED, { account: undefined }))).toBe('other');
  });

  it('reads no clock: the same quote is the same whatever time the device shows', () => {
    const now = jest.spyOn(Date, 'now');
    expect(compareSale(CONFIRMED, SHOWN)).toBe('same');
    expect(now).not.toHaveBeenCalled();
    now.mockRestore();
  });
});

describe('salePaysTo', () => {
  it.each([
    ['the chosen currency and account', CONFIRMED, 'CHF', 'CH0000001', true],
    ['another currency', CONFIRMED, 'EUR', 'CH0000001', false],
    ['another account', CONFIRMED, 'CHF', 'DE0000002', false],
    ['an account while none is chosen', CONFIRMED, 'CHF', undefined, false],
    ['no named account', { currency: { name: 'CHF' } }, 'CHF', 'CH0000001', true],
    ['no chosen currency', CONFIRMED, undefined, 'CH0000001', false],
  ])('answers %s', (_case, quote, currency, iban, pays) => {
    expect(salePaysTo(quote, currency, iban)).toBe(pays);
  });
});

describe('sameIban', () => {
  it('ignores spaces and case', () => {
    expect(sameIban('ch00 0000 0000 0000 0000 1', 'CH0000000000000000001')).toBe(true);
    expect(sameIban('CH0000000000000000001', 'DE00000000000000000002')).toBe(false);
  });
});
