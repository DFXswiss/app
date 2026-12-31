import { sameIban, salePaysTo, saleQuoteHolds } from '../util/sell-failure';

const CONFIRMED = {
  isValid: true,
  asset: { id: 1, blockchain: 'Bitcoin' },
  depositAddress: 'bcrt1qdeposit',
  amount: 0.001,
  estimatedAmount: 80,
  currency: { name: 'CHF' },
  beneficiary: { iban: 'CH00 0000 1' },
};

describe('saleQuoteHolds', () => {
  it.each([
    ['the same quote', {}, true],
    ['a higher payout', { estimatedAmount: 80.01 }, true],
    ['a lower payout', { estimatedAmount: 79.99 }, false],
    ['a quote that is not valid', { isValid: false }, false],
    ['another asset at the same address', { asset: { id: 2, blockchain: 'Bitcoin' } }, false],
    ['the asset on another network', { asset: { id: 1, blockchain: 'Lightning' } }, false],
    ['another deposit address', { depositAddress: 'bcrt1qother' }, false],
    ['no deposit address', { depositAddress: undefined }, false],
    ['a larger amount to sell', { amount: 0.0011 }, false],
    ['a smaller amount to sell for the same payout', { amount: 0.0009 }, false],
    ['a smaller amount to sell for a higher payout', { amount: 0.0009, estimatedAmount: 80.01 }, false],
    ['a smaller amount to sell for a lower payout', { amount: 0.0009, estimatedAmount: 79.99 }, false],
    ['the same number in another currency', { currency: { name: 'EUR' } }, false],
    ['a higher number in another currency', { currency: { name: 'EUR' }, estimatedAmount: 500 }, false],
    ['another payout account', { beneficiary: { iban: 'DE00 0000 2' } }, false],
    ['a higher payout to another account', { beneficiary: { iban: 'DE00 0000 2' }, estimatedAmount: 500 }, false],
    ['a payout account that is no longer named', { beneficiary: undefined }, false],
    ['the same payout account in another spelling', { beneficiary: { iban: 'ch0000001' } }, true],
  ])('answers %s', (_case, change, holds) => {
    expect(saleQuoteHolds({ ...CONFIRMED, ...change }, CONFIRMED)).toBe(holds);
  });

  it('compares a sale without a payout account, and refuses one that names an account only now', () => {
    const confirmed = { ...CONFIRMED, beneficiary: undefined };
    expect(saleQuoteHolds(confirmed, confirmed)).toBe(true);
    expect(saleQuoteHolds(CONFIRMED, confirmed)).toBe(false);
  });

  it('reads no clock: the same quote holds whatever time the device shows', () => {
    const now = jest.spyOn(Date, 'now');
    expect(saleQuoteHolds(CONFIRMED, CONFIRMED)).toBe(true);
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
