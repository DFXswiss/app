jest.mock('@dfx.swiss/react', () => ({
  CheckStatus: { FAIL: 'Fail' },
}));

import type { TransactionInfo } from 'src/hooks/compliance.hook';
import { hasBuyFiatReviewResetEligibleState } from 'src/util/buy-fiat-reset.util';

const eligible: TransactionInfo = {
  id: 326400,
  uid: 'transaction-326400',
  buyFiatId: 90001,
  sourceType: 'CryptoInput',
  amlCheck: 'Fail',
  buyFiatReviewResetBlocked: false,
  isCompleted: false,
  created: '2026-08-01T00:00:00.000Z',
};

describe('hasBuyFiatReviewResetEligibleState', () => {
  it.each<[string, Partial<TransactionInfo>, boolean]>([
    ['eligible', {}, true],
    ['no BuyFiat', { buyFiatId: undefined }, false],
    ['also BuyCrypto', { buyCryptoId: 1 }, false],
    ['completed', { isCompleted: true }, false],
    ['Pass', { amlCheck: 'Pass' }, false],
    ['Pending', { amlCheck: 'Pending' }, false],
    ['missing AML status', { amlCheck: undefined }, false],
    ['blocked', { buyFiatReviewResetBlocked: true }, false],
    ['missing flag', { buyFiatReviewResetBlocked: undefined }, false],
  ])('checks %s', (_label, overrides, expected) => {
    expect(hasBuyFiatReviewResetEligibleState({ ...eligible, ...overrides })).toBe(expected);
  });
});
