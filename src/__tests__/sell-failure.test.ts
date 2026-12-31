import { saleQuoteHolds } from '../util/sell-failure';

const CONFIRMED = {
  isValid: true,
  asset: { id: 1 },
  depositAddress: 'bcrt1qdeposit',
  amount: 0.001,
  estimatedAmount: 80,
};

describe('saleQuoteHolds', () => {
  it.each([
    ['the same quote', {}, true],
    ['a higher payout', { estimatedAmount: 80.01 }, true],
    ['a lower payout', { estimatedAmount: 79.99 }, false],
    ['a quote that is not valid', { isValid: false }, false],
    ['another asset at the same address', { asset: { id: 2 } }, false],
    ['another deposit address', { depositAddress: 'bcrt1qother' }, false],
    ['no deposit address', { depositAddress: undefined }, false],
    ['a larger amount to sell', { amount: 0.0011 }, false],
    ['a smaller amount to sell for the same payout', { amount: 0.0009 }, false],
    ['a smaller amount to sell for a higher payout', { amount: 0.0009, estimatedAmount: 80.01 }, false],
    ['a smaller amount to sell for a lower payout', { amount: 0.0009, estimatedAmount: 79.99 }, false],
  ])('answers %s', (_case, change, holds) => {
    expect(saleQuoteHolds({ ...CONFIRMED, ...change }, CONFIRMED)).toBe(holds);
  });

  it('reads no clock: the same quote holds whatever time the device shows', () => {
    const now = jest.spyOn(Date, 'now');
    expect(saleQuoteHolds(CONFIRMED, CONFIRMED)).toBe(true);
    expect(now).not.toHaveBeenCalled();
    now.mockRestore();
  });
});
