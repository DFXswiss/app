// passkey-submit reads its texts from passkey-host, which imports the wallet package; nothing here uses its keys.
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import { act, renderHook } from '@testing-library/react';
import type { FeeReview } from '../components/home/wallet/passkey-payment';
import { ENDED_FEE_TOO_LOW_NOTE, PREPARED_AGAIN } from '../components/home/wallet/passkey-submit';
import { preparedAgainText, useReviewedPayment } from '../hooks/reviewed-payment.hook';

const translate = (_namespace: string, key: string, values: Record<string, string | number> = {}) =>
  Object.entries(values).reduce((text, [name, value]) => text.replace(`{{${name}}}`, String(value)), key);

const ORDER = {
  isValid: true,
  asset: { id: 1, blockchain: 'Bitcoin' },
  depositAddress: 'bcrt1qd',
  amount: 0.001,
  estimatedAmount: 80,
  currency: { name: 'CHF' },
  beneficiary: { iban: 'CH01' },
};

// A payment that was prepared again: it signs only after a yes.
function asking(signed: jest.Mock, decided = jest.fn()) {
  return jest.fn(async (review: FeeReview) => {
    const yes = await review.confirm({ fee: '400' });
    decided(yes);
    if (!yes) throw new Error('declined');
    signed();
    return 'txid';
  });
}

describe('the text of a payment that was prepared again', () => {
  it('names why and both fees when the fee changed', () => {
    expect(preparedAgainText(translate, { fee: '400', before: '282', note: ENDED_FEE_TOO_LOW_NOTE })).toBe(
      `${PREPARED_AGAIN} ${ENDED_FEE_TOO_LOW_NOTE} The network fee changed from 282 sats to 400 sats.`,
    );
  });

  it.each([{ fee: '400' }, { fee: '400', before: '400' }])('names the fee of %p', (again) => {
    expect(preparedAgainText(translate, again)).toBe(`${PREPARED_AGAIN} Network fee: 400 sats`);
  });
});

describe('useReviewedPayment', () => {
  it('confirms exactly the shown payment with the next pay of the same sale, also under a new order id', async () => {
    const signed = jest.fn();
    const send = asking(signed);
    const { result } = renderHook(() => useReviewedPayment());
    await act(async () => expect(await result.current.pay(ORDER, send)).toBeUndefined());
    expect(result.current.again).toEqual({ fee: '400' });
    expect(signed).not.toHaveBeenCalled();

    const other = jest.fn();
    const newest = { ...ORDER, id: 2, beneficiary: { iban: 'ch 01' } };
    await act(async () => expect(await result.current.pay(newest, other)).toBe('txid'));
    expect(other).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(signed).toHaveBeenCalledTimes(1);
    expect(result.current.again).toBeUndefined();
  });

  it.each([
    ['amount', { amount: 0.002 }],
    ['payout', { estimatedAmount: 79 }],
    ['deposit address', { depositAddress: 'bcrt1qother' }],
    ['payout account', { beneficiary: { iban: 'DE02' } }],
    ['payout currency', { currency: { name: 'EUR' } }],
    ['asset', { asset: { id: 2, blockchain: 'Bitcoin' } }],
  ])('never signs the shown payment for a sale with another %s', async (_name, change) => {
    const signed = jest.fn();
    const decided = jest.fn();
    const { result } = renderHook(() => useReviewedPayment());
    await act(async () => void (await result.current.pay(ORDER, asking(signed, decided))));
    await act(async () => expect(await result.current.pay({ ...ORDER, ...change }, async () => 'other')).toBe('other'));
    expect(decided).toHaveBeenCalledWith(false);
    expect(signed).not.toHaveBeenCalled();
  });

  it('hands on the failure of a payment that ended after its new confirmation', async () => {
    const ended = Object.assign(new Error('ended'), { code: 'PrepareExpired' });
    const { result } = renderHook(() => useReviewedPayment());
    await act(
      async () =>
        void (await result.current.pay(ORDER, async (review) => {
          await review.confirm({ fee: '400' });
          throw ended;
        })),
    );
    await act(async () => expect(result.current.pay(ORDER, async () => 'x')).rejects.toBe(ended));
  });

  it('signs nothing once the page is gone, also when the review comes later', async () => {
    const signed = jest.fn();
    const decided = jest.fn();
    const shown = renderHook(() => useReviewedPayment());
    await act(async () => void (await shown.result.current.pay(ORDER, asking(signed, decided))));
    shown.unmount();
    await act(async () => undefined);
    expect(decided).toHaveBeenCalledWith(false);

    const late = renderHook(() => useReviewedPayment());
    let prepared: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => (prepared = resolve));
    const paying = late.result.current.pay(ORDER, async (review) => {
      await ready;
      if (!(await review.confirm({ fee: '400' }))) throw new Error('declined');
      signed();
      return 'txid';
    });
    late.unmount();
    prepared();
    await expect(paying).rejects.toThrow('declined');
    expect(signed).not.toHaveBeenCalled();
  });
});
