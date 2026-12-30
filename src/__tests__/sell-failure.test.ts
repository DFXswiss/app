import { saleQuoteHolds } from '../util/sell-failure';

const CONFIRMED = { isValid: true, depositAddress: 'bcrt1qdeposit', amount: 0.001, estimatedAmount: 80 };

describe('saleQuoteHolds', () => {
  it.each([
    ['the same quote', {}, true],
    ['a higher payout', { estimatedAmount: 80.01 }, true],
    ['a lower payout', { estimatedAmount: 79.99 }, false],
    ['a quote that is not valid', { isValid: false }, false],
    ['another deposit address', { depositAddress: 'bcrt1qother' }, false],
    ['no deposit address', { depositAddress: undefined }, false],
    ['another amount', { amount: 0.0011 }, false],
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
