import type { TransactionInfo } from 'src/hooks/compliance.hook';
import { isCryptoInputReturn, isDelivered, isReturnedToSender } from 'src/util/transaction-return.util';

const base: TransactionInfo = {
  id: 1,
  uid: 'transaction-1',
  buyCryptoId: 10,
  type: 'BuyCrypto',
  sourceType: 'BankTx',
  isCompleted: false,
  created: '2026-12-01T00:00:00.000Z',
};

describe('transaction return', () => {
  it.each<[string, Partial<TransactionInfo>, boolean, boolean, boolean]>([
    ['open BuyCrypto', {}, false, false, false],
    ['completed BuyCrypto', { isCompleted: true }, false, true, false],
    ['completed BuyFiat', { type: 'BuyFiat', buyFiatId: 20, isCompleted: true }, false, true, false],
    ['completed untyped', { type: undefined, isCompleted: true }, false, true, false],
    ['open return', { type: 'CryptoInputReturn' }, true, false, false],
    ['confirmed return', { type: 'CryptoInputReturn', isCompleted: true }, true, false, true],
    [
      'BuyFiat returned by payout order',
      { type: 'BuyFiat', buyFiatId: 20, isCompleted: true, isReturned: true },
      false,
      false,
      true,
    ],
    ['BuyFiat return not done', { type: 'BuyFiat', buyFiatId: 20, isReturned: false }, false, false, false],
    [
      'paid out repeated bank refund',
      { type: 'BankTxRepeat', isCompleted: true, isReturned: true },
      false,
      false,
      true,
    ],
    ['paid out bank return', { type: 'BankTxReturn', isCompleted: true, isReturned: true }, false, false, true],
    [
      'completed BuyFiat without the flag',
      { type: 'BuyFiat', buyFiatId: 20, isCompleted: true, isReturned: undefined },
      false,
      true,
      false,
    ],
  ])('classifies a %s', (_label, overrides, isReturn, delivered, returned) => {
    const tx = { ...base, ...overrides };

    expect(isCryptoInputReturn(tx)).toBe(isReturn);
    expect(isDelivered(tx)).toBe(delivered);
    expect(isReturnedToSender(tx)).toBe(returned);
  });
});
