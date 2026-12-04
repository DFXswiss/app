import type { ClientPayment } from '@dfx.swiss/react';
import {
  InvalidPaymentAmountError,
  InvalidPaymentIdError,
  loadPayments,
  PaymentAmountLimitError,
  PaymentsPaginationError,
  TooManyPaymentsError,
} from '../payments-loader';

function payment(id: number, date = new Date('2026-12-01T00:00:00.000Z')): ClientPayment {
  return { id, date } as unknown as ClientPayment;
}

function completedPayment(id: number, type: 'Buy' | 'Sell', amount: unknown, includeAmount = true): ClientPayment {
  const amountField = type === 'Buy' ? { inputAmount: amount } : { outputAmount: amount };
  return {
    ...payment(id),
    type,
    state: 'Completed',
    ...(includeAmount ? amountField : {}),
  } as ClientPayment;
}

describe('loadPayments', () => {
  const from = new Date('2026-11-01T00:00:00.000Z');
  const to = new Date('2026-12-01T12:00:00.000Z');

  it('loads one short page with the inclusive range and limit', async () => {
    const getPage = jest.fn().mockResolvedValue([payment(2), payment(1)]);
    await expect(loadPayments(getPage, from, to, new AbortController().signal)).resolves.toEqual([
      payment(2),
      payment(1),
    ]);
    expect(getPage).toHaveBeenCalledWith({ from, to, limit: 1000 });
  });

  it('loads pages sequentially, advances by the oldest date and removes boundary duplicates', async () => {
    const newest = new Date('2026-11-20T00:00:00.000Z').getTime();
    const first = Array.from({ length: 1000 }, (_, id) => payment(id, new Date(newest - id * 1000)));
    const oldest = first[first.length - 1].date;
    const second = [payment(999, oldest), ...Array.from({ length: 999 }, (_, index) => payment(index + 1000))];
    const third = [payment(1998), payment(1999)];
    const pages = [first, second, third];
    let active = 0;
    let maximumActive = 0;
    const getPage = jest.fn(async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      const page = pages.shift() ?? [];
      await Promise.resolve();
      active -= 1;
      return page;
    });

    const result = await loadPayments(getPage, from, to, new AbortController().signal);
    expect(result).toHaveLength(2000);
    expect(new Set(result.map(({ id }) => id)).size).toBe(2000);
    expect(getPage).toHaveBeenCalledTimes(3);
    expect(getPage.mock.calls[1][0].to).toEqual(oldest);
    expect(maximumActive).toBe(1);
  });

  it('fails closed when a payment has no numeric id', async () => {
    const missingId = { date: new Date('2026-11-20T00:00:00.000Z') } as unknown as ClientPayment;
    const getPage = jest.fn().mockResolvedValue([missingId]);
    await expect(loadPayments(getPage, from, to, new AbortController().signal)).rejects.toBeInstanceOf(
      InvalidPaymentIdError,
    );
    expect(getPage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Buy', 'missing', undefined, false],
    ['Buy', 'null', null, true],
    ['Buy', 'NaN', NaN, true],
    ['Buy', 'negative', -1, true],
    ['Sell', 'missing', undefined, false],
    ['Sell', 'null', null, true],
    ['Sell', 'NaN', NaN, true],
    ['Sell', 'negative', -1, true],
  ] as const)(
    'rejects a completed %s with a %s fiat amount',
    async (type: 'Buy' | 'Sell', _case: string, amount: unknown, includeAmount: boolean) => {
      const getPage = jest.fn().mockResolvedValue([completedPayment(1, type, amount, includeAmount)]);
      await expect(loadPayments(getPage, from, to, new AbortController().signal)).rejects.toBeInstanceOf(
        InvalidPaymentAmountError,
      );
    },
  );

  it('accepts pending payments and completed swaps without an amount', async () => {
    const pending = { ...payment(1), type: 'Buy', state: 'Processing' } as ClientPayment;
    const swap = { ...payment(2), type: 'Swap', state: 'Completed' } as ClientPayment;
    const getPage = jest.fn().mockResolvedValue([pending, swap]);
    await expect(loadPayments(getPage, from, to, new AbortController().signal)).resolves.toEqual([pending, swap]);
  });

  it('accepts the safe fiat bound and rejects a sum just above it', async () => {
    const bound = Number.MAX_SAFE_INTEGER / 100;
    const atBound = jest
      .fn()
      .mockResolvedValue([completedPayment(1, 'Buy', bound / 2), completedPayment(2, 'Sell', bound / 2)]);
    await expect(loadPayments(atBound, from, to, new AbortController().signal)).resolves.toHaveLength(2);

    const aboveBound = jest
      .fn()
      .mockResolvedValue([completedPayment(1, 'Buy', bound), completedPayment(2, 'Sell', 0.02)]);
    await expect(loadPayments(aboveBound, from, to, new AbortController().signal)).rejects.toBeInstanceOf(
      PaymentAmountLimitError,
    );
  });

  it('rejects a completed buy with an exponent-notation amount above the safe fiat bound', async () => {
    const getPage = jest.fn().mockResolvedValue([completedPayment(1, 'Buy', 1e21)]);
    await expect(loadPayments(getPage, from, to, new AbortController().signal)).rejects.toBeInstanceOf(
      PaymentAmountLimitError,
    );
  });

  it.each([NaN, Infinity])('fails closed when a payment id is not finite (%s)', async (id: number) => {
    const getPage = jest.fn().mockResolvedValue([payment(id)]);
    await expect(loadPayments(getPage, from, to, new AbortController().signal)).rejects.toBeInstanceOf(
      InvalidPaymentIdError,
    );
    expect(getPage).toHaveBeenCalledTimes(1);
  });

  it('fails closed when a full page cannot add an id', async () => {
    const page = Array.from({ length: 1000 }, (_, id) => payment(id));
    const getPage = jest.fn().mockResolvedValue(page);
    await expect(loadPayments(getPage, from, to, new AbortController().signal)).rejects.toBeInstanceOf(
      PaymentsPaginationError,
    );
    expect(getPage).toHaveBeenCalledTimes(2);
  });

  it('stops after thirty full advancing pages', async () => {
    let pageNumber = 0;
    const getPage = jest.fn(async () => {
      const page = pageNumber;
      pageNumber += 1;
      return Array.from({ length: 1000 }, (_, index) => payment(page * 1000 + index));
    });
    await expect(loadPayments(getPage, from, to, new AbortController().signal)).rejects.toBeInstanceOf(
      TooManyPaymentsError,
    );
    expect(getPage).toHaveBeenCalledTimes(30);
  });

  it('uses the usual AbortError before the first and every later request', async () => {
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    const untouched = jest.fn();
    await expect(loadPayments(untouched, from, to, alreadyAborted.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(untouched).not.toHaveBeenCalled();

    const betweenPages = new AbortController();
    const fullPage = Array.from({ length: 1000 }, (_, id) => payment(id));
    const getPage = jest.fn(async () => {
      betweenPages.abort();
      return fullPage;
    });
    await expect(loadPayments(getPage, from, to, betweenPages.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(getPage).toHaveBeenCalledTimes(1);
  });
});
