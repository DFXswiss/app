import type { ClientPayment } from '@dfx.swiss/react';
import { InvalidPaymentIdError, loadPayments, PaymentsPaginationError, TooManyPaymentsError } from '../payments-loader';

function payment(id: number, date = new Date('2026-12-01T00:00:00.000Z')): ClientPayment {
  return { id, date } as unknown as ClientPayment;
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
